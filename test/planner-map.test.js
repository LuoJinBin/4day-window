import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { districtLocation, containsPoint, supportsDistrictMap, renderPath } from '../public/assets/planner-map.js';
import boundaries from '../public/assets/guangzhou-districts.js';
import { GUANGZHOU } from '../public/assets/planner-calendar.js';
import { forecastQuery } from '../server/planner-service.js';
test('真实11区边界各自包含代表点，不以点击坐标冒充区域',()=>{
 assert.equal(boundaries.features.length,11);
 assert.equal(new Set(boundaries.features.map(f=>f.properties.id)).size,11);
 for(const f of boundaries.features){
  const loc=districtLocation(f.properties.id);
  assert.ok(containsPoint(f,[loc.longitude,loc.latitude]),loc.name);
  assert.ok(supportsDistrictMap(loc));assert.ok(renderPath(f).endsWith('Z')); assert.equal(loc.point,true);
 }
 assert.equal(districtLocation('not-found'),null);
});
test('支持广州市区而非全国任意坐标，搜索其他城市不冒用广州区界',()=>{
 assert.ok(supportsDistrictMap(GUANGZHOU));assert.ok(supportsDistrictMap({longitude:113.379,latitude:22.938}));
 assert.equal(supportsDistrictMap({longitude:118.0895,latitude:24.4798}),false);
 assert.equal(supportsDistrictMap({longitude:113.08,latitude:23.02}),false);
});
test('原四区默认保留，11个代表地点单独查询，即使上游忽略 scope 也不是广州默认坐标',()=>{
 assert.strictEqual(districtLocation('default'),GUANGZHOU);
 function req(loc,scope) {const params=new URLSearchParams({latitude:loc.latitude,longitude:loc.longitude,timezone:loc.timezone});if(scope)params.set('scope','point');return forecastQuery(params,{forecastDays:16},Date.parse('2026-12-17T10:00Z')).guangzhou;}
 assert.ok(req(GUANGZHOU)); for(const f of boundaries.features){
  assert.equal(req(districtLocation(f.properties.id),true),false);
  assert.equal(req(districtLocation(f.properties.id),false),false,f.properties.name);
 }
});
test('首页提供行政区选择、原四区和区域名称搜索，不再出现自由坐标操作',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 for(const marker of ['地图选区','weatherMapChoices','原四区综合','搜索区县名'])assert.ok(html.includes(marker),marker);
 assert.ok(!html.includes('选地图中心')&&!html.includes('地图选点'));
});
