import test from 'node:test';
import assert from 'node:assert/strict';
import { cityMatches, searchCityIndex } from '../public/assets/planner-data.js';
import { createPlannerService } from '../server/planner-service.js';

const fj = { id: 1790645, name: '厦门市', admin1: '福建省', country_code: 'CN',
  latitude: 24.47979, longitude: 118.08187, timezone: 'Asia/Shanghai' };
function harness(fetchByName) {
  const calls = [];
  const service = createPlannerService({ cacheTtlMs: 300_000, requestTimeoutMs: 500 }, {
    fetchImpl: async url => {
      const term = new URL(url).searchParams.get('name');
      calls.push(term);
      return fetchByName(term);
    }
  });
  return { calls, search: q => service.search(new URLSearchParams({ q })) };
}

test('厦门简繁、带市/省及同时输入的请求只取一次上游；拼音同名独立保留', async () => {
  const sx = { ...fj, id: 1790643, name: 'Xiamen', admin1: '山西' };
  const { search, calls } = harness(term => Response.json({ results: term === 'Xiamen' ? [fj, sx] : [fj] }));
  const all = await Promise.all(['厦门', '廈門', '厦門市', '厦门市', '福建厦门', '福建省 廈門市'].map(search));
  assert.ok(all.every(r => r.cities.length === 1 && r.cities[0].id === '1790645'));
  assert.deepEqual(calls, ['厦门市']);
  const english = await search('Xiamen');
  assert.deepEqual(english.cities.map(c => [c.id, c.region]), [['1790645', '福建省'], ['1790643', '山西']]);
  assert.deepEqual(calls, ['厦门市', 'Xiamen']);
});

test('明确指定福建厦门时，上游改索引仍补查；仅同名、无 ID 或坏时区均不冒充福建市区', async () => {
  const { search, calls } = harness(term => Response.json(term === '厦门市' ? {} : {
    results: [null, { ...fj, id: null }, { ...fj, id: 120, timezone: 'x/bad' }, { ...fj, id: 1790643, admin1: '山西' }, fj]
  }));
  assert.deepEqual((await search('福建厦门')).cities.map(c => c.id), ['1790645']);
  assert.deepEqual((await search('厦门')).cities.map(c => c.id), ['1790643', '1790645']);
  assert.deepEqual(calls, ['厦门市', '厦门']);
  const noFujian = harness(() => Response.json({results: [{ ...fj, id: 1790643, admin1: '山西' }]}));
  assert.deepEqual((await noFujian.search('福建厦门')).cities, []);
});

test('后端按同一关键词确认无结果后，前端不再重复请求；旧端点和不同关键词标记保留补查', async () => {
  const { search, calls } = harness(() => Response.json({}));
  let roundTrips = 0;
  const result = await cityMatches(' 无此城市 ', q => { roundTrips++; return search(q); });
  assert.deepEqual(result, { cities: [], stale: false });
  assert.deepEqual(calls, ['无此城市', '无此城']);
  assert.equal(roundTrips, 1);
  for (const base of [{ cities: [] }, { cities: [], checkedQuery: '另一个词' }]) {
    let n = 0;
    const { cities } = await cityMatches('杭州', async () => ++n === 1 ? base : { cities: [{ ...fj, id: '1' }] });
    assert.equal(n, 2);
    assert.equal(cities.length, 1);
  }
});

test('限流或者畸形上游响应不被解释为无结果，既不拓宽查询也不伪造城市', async () => {
  for (const [response, status] of [
    [() => new Response('', {status:429, headers:{'retry-after':'60'}}),429],
    [() => Response.json({results:{bogus:true}}),502],
    [() => Response.json({error:true, reason:'unavailable'}),502]
  ]) {
    const { search, calls } = harness(response);
    await assert.rejects(cityMatches('厦门', search), e => e.status === status);
    assert.deepEqual(calls, ['厦门市']);
  }
});

test('静态前端未同步更新地名 API 时，福建厦门直接使用已验证别名且只请求旧后端一次', async () => {
  const seen = [];
  const result = await searchCityIndex('福建省 廈門', async term => {
    seen.push(term);
    return { cities: term === '厦门市' ? [{ ...fj, id: String(fj.id) }] : [] };
  });
  assert.deepEqual(seen, ['厦门市']);
  assert.deepEqual(result.cities.map(c => c.id), ['1790645']);
});

test('无市后缀的普宁补查广东普宁市，保留广西同名，兼容旧服务且不双重补查', async () => {
  const gx = {...fj,id:9901471,name:'普宁',admin1:'广西'};
  const gd = {...fj,id:1802940,name:'普宁市',admin1:'广东'};
  const fixture = term => Response.json({results:term==='普宁'?[gx]:[gd]});
  const service = harness(fixture);
  const calls = [];
  const result = await searchCityIndex('普宁', q => {calls.push(q);return service.search(q)});
  assert.deepEqual(result.cities.map(c=>[c.id,c.region]),[['1802940','广东'],['9901471','广西']]);
  assert.deepEqual(calls, ['普宁']);
  assert.deepEqual(service.calls, ['普宁','普宁市']);
  const old = await searchCityIndex('普宁', q => fixture(q).json().then(b=>({cities:b.results.map(c=>({
    ...c,id:String(c.id),region:c.admin1,countryCode:'CN'
  }))})));
  assert.deepEqual(old.cities.map(c=>c.id),['1802940','9901471']);
  const offline = await searchCityIndex('普宁', async q => {
    if(q!=='普宁') throw new Error('network');
    return {cities:[{...gx,id:String(gx.id),region:gx.admin1,countryCode:'CN'}]};
  });
  assert.deepEqual(offline.cities.map(c=>c.id),['9901471']);
});
