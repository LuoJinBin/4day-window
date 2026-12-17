import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlannerService } from '../server/planner-service.js';
import { addDays, HOUR_MS, periodOf } from '../public/assets/planner-calendar.js';
import { assessPeriod, hourDetails, indexHourly } from '../public/assets/planner-model.js';
import { validatedForecast } from '../public/assets/planner-data.js';
import { CODE, MDL, metrics } from '../src/core/logic.js';

const models = Object.keys(MDL);
const scoring = { code: CODE, models: MDL, metrics };
const cfg = { forecastBase: 'https://fixtures.invalid/weather', forecastDays: 16,
  points: [], requestTimeoutMs: 500, cacheTtlMs: HOUR_MS };
const now = Date.parse('2026-10-30T12:00Z');

// The transport is synthetic, not a recorded live forecast. It returns only the
// requested UTC days and accounts precipitation at the END of an hourly interval,
// just like the planner-service contract. It cannot accidentally fill a missing hour.
function makeService({ missingStamp, rainStamp, dryMetricGap, onRequest } = {}) {
  return createPlannerService(cfg, { now: () => now, fetchImpl: async url => {
    const query = new URL(url).searchParams;
    onRequest?.(query);
    const first = Date.parse(query.get('start_date') + 'T00:00Z');
    const last = Date.parse(query.get('end_date') + 'T23:00Z');
    const stamps = [];
    for (let t = first; t <= last; t += HOUR_MS) if (t !== missingStamp) stamps.push(t);
    const hourly = { time: stamps.map(t => t / 1000) };
    for (const model of models) {
      for (const field of query.get('hourly').split(',')) {
        hourly[field + '_' + model] = stamps.map(t => {
          if (field === 'precipitation' || field === 'precipitation_probability') {
            const slot = t - HOUR_MS;
            if (slot === dryMetricGap) return null;
            return slot === rainStamp ? (field === 'precipitation' ? 6 : 90) : 0;
          }
          if (field === 'weather_code') return t === rainStamp ? 63 : 0;
          if (field === 'temperature_2m' || field === 'apparent_temperature') return 20;
          return 5;
        });
      }
    }
    return Response.json({ hourly });
  }});
}

async function pair(service, city, date, period) {
  async function get(start, end) {
    const req = { kind: 'hourly', ...city, start, end };
    const response = await service.forecast(new URLSearchParams(req));
    const read = validatedForecast(response, req, Date.parse(response.updatedAt));
    const index = indexHourly(read);
    const slots = hourDetails(date, period, city.timezone, index);
    return { slots, decision: assessPeriod(date, period, city.timezone, index, date, scoring) };
  }
  const [wide, exact] = await Promise.all([get(addDays(date, -1), addDays(date, 2)), get(date, date)]);
  return { wide, exact };
}
const kathmandu = { latitude: 27.717, longitude: 85.324, timezone: 'Asia/Kathmandu' };
const newYork = { latitude: 40.713, longitude: -74.006, timezone: 'America/New_York' };
const utc = t => new Date(t).toISOString().slice(0, 16);

test('宽范围与窄查询：加德满都跨午夜两侧的十五分钟仍保留对应 UTC 小时和雨量', async () => {
  // [23:40, 00:20) intersects two UTC hours: 17:00–18:00 and 18:00–19:00.
  const rainStamp = Date.parse('2026-11-01T18:00Z');
  const { wide, exact } = await pair(makeService({ rainStamp }), kathmandu, '2026-11-01',
    periodOf('custom', '23:40', '00:20'));
  assert.deepEqual(wide, exact);
  assert.deepEqual(wide.slots.map(x => [utc(x.stamp), utc(x.endStamp), x.values[0][3]]), [
    ['2026-11-01T17:00', '2026-11-01T18:00', 0],
    ['2026-11-01T18:00', '2026-11-01T18:35', 6]
  ]);
  assert.equal(wide.decision.rainy, true);
});

test('纽约回拨：只在第二个 01:00 下雨时，宽范围和窄查询均保留风险与独立时戳', async () => {
  const rainStamp = Date.parse('2026-11-01T06:00Z');
  const { wide, exact } = await pair(makeService({ rainStamp }), newYork, '2026-10-31',
    periodOf('custom', '23:30', '02:15'));
  assert.deepEqual(wide, exact);
  assert.deepEqual(wide.slots.filter(slot => slot.time === '01:00').map(slot =>
    [utc(slot.stamp), slot.offset, slot.values[0][3]]), [
    ['2026-11-01T05:00', -240, 0], ['2026-11-01T06:00', -300, 6]
  ]);
  assert.equal(wide.decision.rainy, true);
});

test('宽范围不能借回拨的另一个同名小时填洞，也不能把缺失降水观测当零', async t => {
  const stamp = Date.parse('2026-11-01T06:00Z');
  for (const mode of ['missingStamp', 'dryMetricGap']) await t.test(mode, async () => {
    const { wide, exact } = await pair(makeService({ [mode]: stamp }), newYork, '2026-10-31',
      periodOf('custom', '23:30', '02:15'));
    assert.deepEqual(wide, exact);
    const slot = wide.slots.find(x => x.stamp === stamp);
    if (mode === 'missingStamp') assert.deepEqual(slot.values, []);
    else assert.deepEqual(slot.values[0].slice(3, 5), [null, null]);
    assert.equal(wide.decision.n, 0);
  });
});

// Regression: the user can select any crossing-midnight period, not just early-morning endings.
// At UTC−5 this final portion of the next local EVENING falls on the second following UTC day.
test('长跨夜行程不能因查询冷热把同一晚的四个真实可获取小时变成缺测', async () => {
  const rainStamp = Date.parse('2026-11-02T02:00Z');
  const { wide, exact } = await pair(makeService({ rainStamp }), newYork, '2026-10-31',
    periodOf('custom', '23:00', '21:45'));
  const tail = exact.slots.filter(slot => slot.date === '2026-11-01' && slot.time >= '18:00');
  assert.deepEqual(tail.map(slot => [slot.time, slot.values[0]?.[3] ?? null]), [
    ['18:00', 0], ['19:00', 0], ['20:00', 0], ['21:00', 6]
  ]);
  assert.deepEqual(exact, wide);
  assert.equal(exact.decision.rainy, true);
});

test('逐小时上游日期仅在最后的 UTC 观测不足时延展，始终服从上游时限', async () => {
  async function inspect(city, date) {
    const ends = [];
    const service = makeService({ onRequest: q => ends.push(q.get('end_date')) });
    const response = await service.forecast(new URLSearchParams({ kind: 'hourly', ...city, start: date, end: date }));
    assert.equal(ends.length, 1);
    return { end: ends[0], index: indexHourly(response) };
  }
  // Kathmandu's final local hour and its delayed rain measurement both fit on Nov 2 UTC.
  assert.equal((await inspect(kathmandu, '2026-11-01')).end, '2026-11-02');
  // London is UTC in November. The 23:00–00:00 rain measurement needs next-day 00:00Z.
  const london = { latitude: 51.5, longitude: -0.12, timezone: 'Europe/London' };
  assert.equal((await inspect(london, '2026-11-01')).end, '2026-11-03');
  // On the upstream horizon, no request beyond the final day, fabricated rain, or invented slot.
  const cutoff = await inspect(newYork, '2026-11-13');
  assert.equal(cutoff.end, '2026-11-14');
  const period = periodOf('custom', '23:00', '21:45');
  const slots = hourDetails('2026-11-13', period, newYork.timezone, cutoff.index);
  assert.deepEqual(slots.find(s => s.time === '18:00').values[0].slice(3, 5), [null, null]);
  assert.deepEqual(slots.find(s => s.time === '21:00').values, []);
  assert.equal(assessPeriod('2026-11-13', period, newYork.timezone, cutoff.index, '2026-11-13', scoring).n, 0);
});
