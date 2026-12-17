import assert from 'node:assert/strict';
import test from 'node:test';
import { GUANGZHOU, HOUR_MS, addDays } from '../public/assets/planner-calendar.js';
import { cityMatches, nextLocalDay, requestJson, validatedForecast } from '../public/assets/planner-data.js';
import { assessDay, dryDay, evaluatePlan, makeWindow, rankWindows, sunnyDay } from '../public/assets/planner-model.js';
import { createPlannerService } from '../server/planner-service.js';
import { MDL, metrics, rankTripWindows } from '../src/core/logic.js';

const start = '2026-12-14';
const now = Date.parse(start + 'T02:00Z');
const day = (offset, modal = '晴') => ({
  date: addDays(start, offset), n: 5, nOrg: 4, modal, conf: 3, score: 90,
  ok: true, loose: true, trend: true, hi: 23, lo: 17
});
const plan = (rows, opts = {}) => evaluatePlan({
  start, end: rows.at(-1).date, mode: 'auto', length: 4, preference: 'any',
  days: new Map(rows.map(row => [row.date, row])), ...opts
}, { rankTripWindows });

test('连续晴天独立于原晴好档，四天晴优先于分更高的多云窗口', () => {
  const onlyCloud = plan(Array.from({ length: 4 }, (_, i) => day(i, '多云')));
  assert.equal(onlyCloud.current.tier, 'strict');
  assert.equal(onlyCloud.current.allSunny, false);
  assert.equal(onlyCloud.sunnyCount, 0);
  const rows = [day(0, '多云'), day(1), day(2), day(3), { ...day(4), score: 60 }];
  for (const preference of ['workdays', 'avoid', 'any']) {
    const result = plan(rows, { preference });
    assert.equal(result.current.start, '2026-12-15');
    assert.equal(result.current.sunnyDays, 4);
    assert.equal(result.sunnyCount, 1);
    assert.equal(result.alternatives[0].sunnyDays, 3);
    assert.ok(result.alternatives[0].score > result.current.score);
  }
  const splitVote = { ...day(0), orgs: [{ w: 1, cat: '晴' }, { w: 1, cat: '阴' }] };
  assert.equal(sunnyDay(splitVote), false);
  assert.equal(sunnyDay({ ...day(0), ok: false, conf: 1 }), false);
});

test('阴天不冒充晴，阴天放宽入口仍可用；危险天气和缺测不能进入严格档', () => {
  const overcast = [day(0), day(1, '阴'), day(2), day(3)];
  assert.equal(plan(overcast).current.tier, 'loose');
  assert.equal(plan(overcast).current.allSunny, false);
  const thunder = assessDay({ ...day(1), severeCode: 95 });
  assert.equal(thunder.severe, '雷雨');
  assert.equal(plan([day(0), thunder, day(2), day(3)]).current.tier, 'unsuitable');
  assert.equal(assessDay({ ...day(0), n: 0 }).modal, '暂无预报');
  assert.ok(!assessDay({ ...day(0), lo: null }).reasons.includes('偏冷'));
  const gap = plan([day(0), day(2), day(3), day(4), { ...day(5), n: 0 }]);
  assert.equal(gap.completeCount, 0);
  assert.equal(gap.lastValidDate, '2026-12-18');
  assert.equal(gap.current.tier, 'unavailable');
  assert.equal(gap.sunnyCount, 0);
});

test('无合格工作日和未知气温分别反馈；不把周末排成空推荐', () => {
  const rows = Array.from({ length: 7 }, (_, i) => day(i));
  const weekend = makeWindow(start, 7, new Map(rows.map(row => [row.date, row])));
  assert.deepEqual(rankWindows([weekend], 'workdays', { rankTripWindows }), []);
  assert.equal(plan(rows, { length: 7, preference: 'workdays' }).weekendExcluded, true);
  assert.equal(plan(rows.map(r => ({ ...r, lo: null })), { minTemp: 12 }).temperatureMissing, true);
  assert.equal(plan(rows, { minTemp: 30 }).temperatureMissing, false);
  assert.equal(plan(rows, { minTemp: 30 }).temperatureExcluded, true);
});

test('可查询截止日不是可判断连晴的截止日，覆盖统计不改变工作日排序或温度条件', () => {
  // 12/12 广州的机构覆盖形状；天气固定为多云，不作为真实预报成绩。
  const rows = [5, 5, 5, 5, 4, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1].map((nOrg, lead) => ({
    ...day(lead - 2, '多云'), lead, nOrg, ok: nOrg >= 3, loose: nOrg >= 3
  }));
  const opts = { preference: 'workdays', start: rows[0].date };
  const filtered = plan(rows, opts);
  assert.equal(filtered.lastValidDate, '2026-12-26');
  assert.equal(filtered.completeCount, 4);
  assert.equal(filtered.confirmation.count, 1);
  assert.equal(filtered.confirmation.first.start, start);
  assert.equal(filtered.confirmation.first.end, '2026-12-17');
  assert.equal(filtered.current.start, start);
  assert.equal(filtered.sunnyCount, 0);
  assert.equal(plan(rows, { ...opts, preference: 'any' }).confirmation.count, 3);
  const cold = rows.map(r => r.date === start ? { ...r, lo: 7 } : r);
  const warm = plan(cold, { ...opts, minTemp: 12 });
  assert.equal(warm.confirmation.count, 0);
  assert.equal(warm.confirmation.total, 3);
  assert.equal(warm.confirmation.lastEnd, null);
  assert.equal(warm.temperatureExcluded, false);
  const chosen = plan(rows, { ...opts, mode: 'manual', start: '2026-12-22', end: '2026-12-25',
    coverageStart: rows[0].date, coverageEnd: rows.at(-1).date });
  assert.equal(chosen.confirmation.count, 0);
  assert.equal(chosen.confirmation.tooFew, true);
  assert.equal(chosen.confirmation.tooFar, true);
  assert.equal(chosen.current.tier, 'trend');
});

test('覆盖只看机构数和提前量，不把真实分歧、阴雨或有数据的低置信度当成缺测', () => {
  const recs = ['ecmwf_ifs025', 'ecmwf_aifs025_single', 'ukmo_seamless', 'icon_seamless']
    .map(p => ({ p, name: p, cond: '晴', hi: 24, lo: 17, mm: 0, pop: 0, wind: 9 }));
  const rows = (records, lead) => Array.from({ length: 4 }, (_, i) => ({
    ...day(i), ...metrics(records, null, lead + i)
  }));
  const d4 = plan(rows(recs, 4));
  assert.equal(d4.confirmation.count, 1);
  assert.equal(d4.sunnyCount, 1);
  const d5 = plan(rows(recs, 5));
  assert.equal(d5.confirmation.count, 0);
  assert.equal(d5.confirmation.tooFar, true);
  assert.equal(d5.sunnyCount, 0);
  const two = plan(rows(recs.slice(0, 3), 1));
  assert.equal(two.confirmation.count, 0);
  assert.equal(two.confirmation.tooFew, true);
  assert.equal(two.completeCount, 1);
  const disagreement = plan(rows(recs.map((r, i) => i ? r : { ...r, hi: 32 }), 4));
  assert.equal(disagreement.current.days[0].conf, 1);
  assert.equal(disagreement.confirmation.count, 1);
  assert.equal(disagreement.sunnyCount, 0);
  const wet = plan(rows(recs.map(r => ({ ...r, cond: '雨', mm: 10 })), 1));
  assert.equal(wet.confirmation.count, 1);
  assert.equal(wet.current.tier, 'unsuitable');
  const gap = rows(recs, 1);
  gap[1].n = 0;
  assert.equal(plan(gap).confirmation.count, 0);
});

test('切除预报尾部空行，保留中间缺口，忽略范围外日期和错误来源', () => {
  const request = { ...GUANGZHOU, start, kind: 'daily' };
  const source = { ...request, end: addDays(start, 4), updatedAt: new Date(now).toISOString(),
    data: [day(-1), day(0), { ...day(1), n: 0 }, day(2), day(3), { ...day(4), n: 0 }, day(5)] };
  const result = validatedForecast(source, request, now);
  assert.equal(result.start, start);
  assert.equal(result.end, addDays(start, 3));
  assert.deepEqual(result.data.map(row => row.n), [5, 0, 5, 5]);
  assert.equal(plan(result.data).current.tier, 'unavailable');
  assert.equal(source.data.length, 7);
  assert.equal(validatedForecast(source, request, now + 6 * HOUR_MS).stale, true);
  assert.throws(() => validatedForecast(source, request, now + 48 * HOUR_MS), /过期/);
  assert.throws(() => validatedForecast(source, request, now - HOUR_MS), /过期/);
  assert.throws(() => validatedForecast({ ...source, timezone: 'Asia/Tokyo' }, request, now), /不一致/);
  assert.throws(() => validatedForecast({ ...source, updatedAt: 'invalid' }, request, now), /过期/);
  assert.throws(() => validatedForecast({ ...source, data: [{ ...day(0), n: 0 }] }, request, now), /没有可用/);
});

test('不同目的地、夏令时换日和跨年都按当地午夜到期', () => {
  const sunday = Date.parse('2026-03-08T05:00:00Z');
  assert.equal(nextLocalDay(sunday, 'America/New_York') - sunday, 23 * HOUR_MS);
  const fall = Date.parse('2026-11-01T04:00Z');
  assert.equal(nextLocalDay(fall, 'America/New_York') - fall, 25 * HOUR_MS);
  const instant = Date.parse('2026-12-31T14:59:59.909Z');
  assert.equal(nextLocalDay(instant, 'Asia/Tokyo'), Date.parse('2026-12-31T15:00Z'));
  assert.equal(nextLocalDay(instant, 'Asia/Shanghai'), Date.parse('2026-12-31T16:00Z'));
  assert.equal(nextLocalDay(instant, 'Asia/Kathmandu'), Date.parse('2026-12-31T18:15Z'));
});

test('简体东京兼容异体地名，保留同名地区，已匹配时无需二次请求', async () => {
  const places = {
    东京: [{ id: 8268763, name: '东京', admin1: '江苏', country: '中国',
      latitude: 32.20514, longitude: 119.28653, timezone: 'Asia/Shanghai' }],
    東京: [{ id: 1850147, name: '東京', admin1: '东京都', country: '日本',
      latitude: 35.6895, longitude: 139.69171, timezone: 'Asia/Tokyo' }]
  };
  const calls = [];
  const service = createPlannerService({ requestTimeoutMs: 100, cacheTtlMs: 300_000 }, {
    fetchImpl: async url => {
      const term = new URL(url).searchParams.get('name');
      calls.push(term);
      return Response.json({ results: places[term] });
    }
  });
  const search = () => service.search(new URLSearchParams({ q: '东京' }));
  const initial = await search();
  assert.deepEqual(initial.cities.map(c => [c.name, c.region, c.timezone]), [
    ['东京', '东京都', 'Asia/Tokyo'], ['东京', '江苏', 'Asia/Shanghai']
  ]);
  await search();
  assert.deepEqual(calls, ['东京', '東京']);
  let attempts = 0;
  const client = await cityMatches('东京', async () => { attempts++; return initial; });
  assert.deepEqual(client, initial);
  assert.equal(attempts, 1);
});

test('四个点位中少数雷雨信号与降雪不会被平均成晴天', async () => {
  const config = { requestTimeoutMs: 300, cacheTtlMs: 300_000, forecastDays: 16,
    forecastBase: 'https://example.invalid/', points: Array.from({ length: 4 }, (_, i) => ({ lat: 23 + i / 100, lon: 113 })) };
  const service = createPlannerService(config, { now: () => now, fetchImpl: async () =>
    Response.json(config.points.map((_, i) => {
      const daily = { time: [start, addDays(start, 1)] };
      for (const [j, model] of Object.keys(MDL).entries()) {
        daily['weather_code_' + model] = i === 1 && j === 1 ? [95, 75] : i === 1 && j === 2 ? [2, 82] : [0, 0];
        daily['temperature_2m_max_' + model] = [23, 23];
        daily['temperature_2m_min_' + model] = [18, 18];
      }
      return { daily };
    })) });
  const result = await service.forecast(new URLSearchParams({ ...GUANGZHOU, start, end: addDays(start, 1) }));
  assert.deepEqual(result.data.map(assessDay).map(d => [d.severe, d.ok]), [['雷雨', false], ['雪', false]]);
});

test('网络超时和用户切换城市的中断可区分，避免无限加载或误报', async t => {
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  await assert.rejects(requestJson('/slow', new AbortController().signal, 10), /超时/);
  const ctl = new AbortController();
  const query = requestJson('/cancel', ctl.signal);
  ctl.abort();
  await assert.rejects(query, { name: 'AbortError' });
});

test('补查得到旧地名时不修改原始缓存，重名结果按城市 ID 去重', async () => {
  const first = Object.freeze({ cities: [GUANGZHOU], stale: false });
  const tokyo = { id: '1850147', name: '東京', latitude: 35.6895, longitude: 139.69171, timezone: 'Asia/Tokyo' };
  const result = await cityMatches('东京', async term =>
    term === '东京' ? first : { cities: [tokyo, GUANGZHOU], stale: true });
  assert.equal(result.stale, true);
  assert.equal(result.cities.length, 2);
  assert.equal(first.stale, false);
  assert.equal(tokyo.name, '東京');
});

test('无雨规则允许阴天，但不是轻雨、强降雨风险或缺测', () => {
  const raw = {...day(0, '阴'), nOrg:3, lead:1, mmMed:0, popMax:8, overcast:true, ok:false};
  assert.equal(dryDay(raw),true);
  for (const patch of [{mmMed:0.1}, {mmMed:null}, {n:0}, {popMax:30}, {mist:true}, {rainy:true}, {modal:'小雨'}, {severe:'雷雨'}]) {
    assert.equal(dryDay({...raw,...patch}),false,JSON.stringify(patch));
  }
});

test('无雨模式先选有足够数据的阴天窗口，单机构的无雨只能作趋势', () => {
  const rows=Array.from({length:8},(_,i)=>({...day(i,i<4?'阴':'多云'),
    mmMed:0,popMax:10,lead:i,nOrg:i<4?3:1,overcast:i<4,ok:i>=4,score:i<4?55:92}));
  const dry=plan(rows,{goal:'dry'});
  assert.equal(dry.current.start,start);
  assert.equal(dry.current.dryConfidence,2);
  assert.equal(dry.current.allSunny,false);
  assert.equal(dry.confirmation.count,1);
  const weak=plan(rows.map(x=>({...x,nOrg:1})),{goal:'dry'});
  assert.equal(weak.current.dryConfidence,1);
  assert.equal(weak.confirmation.count,0);
  assert.equal(plan(rows).current.allSunny,false);
});

test('未知雨概率不能把无雨趋势升级为确定推荐', () => {
  const rows=Array.from({length:4},(_,i)=>({...day(i,'阴'),lead:i,mmMed:0,popMax:null}));
  assert.equal(plan(rows,{goal:'dry'}).current.dryConfidence,1);
});

test('中文城市只有另一种市后缀写法时补查，精确匹配时不补查', async () => {
  for (const [query, alternate] of [['厦门','厦门市'], ['厦門','厦门市'], ['廈門','厦门市'], ['杭州市','杭州']]) {
    const seen = [];
    const match = { ...GUANGZHOU, name: alternate };
    const { cities } = await cityMatches(query, async term => {
      seen.push(term);
      return { cities: term === alternate ? [match] : [] };
    });
    assert.deepEqual(seen, [query, alternate]);
    assert.deepEqual(cities, [match]);
    const exact = await cityMatches(query, async term => {
      assert.equal(term, query);
      return { cities: [match] };
    });
    assert.deepEqual(exact.cities, [match]);
  }
});

test('城市切换中断后不发起拓宽查询；后端故障不冒充查无此地', async () => {
  const controller = new AbortController();
  controller.abort();
  let seen = 0;
  await cityMatches('厦门', async () => { seen++; return { cities: [] }; }, controller.signal);
  assert.equal(seen, 1);
  await assert.rejects(cityMatches('厦门', async term => {
    if (term === '厦门') return { cities: [] };
    throw new Error('网络故障');
  }), /网络故障/);
});
