import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePlan } from '../public/assets/planner-model.js';

const scoring = { rankTripWindows: pool => pool[0] };
const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
const good = (date, lo, hi, score = 80) => ({ date, lo, hi, score, n: 5, ok: true });
const options = (rows, overrides = {}) => ({
  days: new Map(rows.map(day => [day.date, day])),
  start: dates[0],
  end: dates[3],
  coverageStart: dates[0],
  coverageEnd: dates[3],
  length: 1,
  mode: 'auto',
  preference: 'any',
  ...overrides
});

test('自动模式每一天的实际温度都必须在范围内，等于边界可入选', () => {
  const [mon, tue, wed, thu] = dates;
  const days = [good(mon, 9, 20, 100), good(tue, 10, 20), good(wed, 12, 25), good(thu, 13, 26, 100)];
  const plan = evaluatePlan(options(days, { length: 2, minTemp: 10, maxTemp: 25 }), scoring);
  assert.equal(plan.current.start, tue);
  assert.equal(plan.current.end, wed);
  assert.equal(plan.current.tier, 'strict');
  assert.deepEqual(plan.alternatives, []);
  assert.equal(plan.temperatureExcluded, false);
});

test('只填写一个边界时不比较另一边界，零度是有效约束', () => {
  const [mon, tue, wed] = dates;
  const days = [good(mon, -1, 12, 100), good(tue, 0, 35), good(wed, -3, 0, 90)];
  const lowOnly = evaluatePlan(options(days, { end: wed, minTemp: 0 }), scoring);
  assert.equal(lowOnly.current.start, tue);
  const highOnly = evaluatePlan(options(days, { end: wed, maxTemp: 0 }), scoring);
  assert.equal(highOnly.current.start, wed);
  const noBounds = evaluatePlan(options(days, { end: wed, minTemp: null, maxTemp: undefined }), scoring);
  assert.equal(noBounds.current.start, mon);
  assert.equal(noBounds.temperatureExcluded, false);
});

test('自动不推荐温度缺失的组合，不把没有日期候选错误归因于温度', () => {
  const [mon, tue] = dates;
  const days = [good(mon, 16, null), { date: tue, n: 0 }];
  const oneKnown = evaluatePlan(options(days, { end: tue, minTemp: 10 }), scoring);
  assert.equal(oneKnown.current.start, mon);
  assert.equal(oneKnown.temperatureExcluded, false);
  const plan = evaluatePlan(options(days, { end: tue, maxTemp: 20 }), scoring);
  assert.equal(plan.current, null);
  assert.equal(plan.temperatureExcluded, true);
  const tooShort = evaluatePlan(options(days, { end: mon, length: 2, minTemp: 0 }), scoring);
  assert.equal(tooShort.current, null);
  assert.equal(tooShort.temperatureExcluded, false);
  const weekend = '2026-12-12';
  const excludedFirst = evaluatePlan(options([good(weekend, 2, 10)], {
    start: weekend, end: weekend, preference: 'workdays', minTemp: 20
  }), scoring);
  assert.equal(excludedFirst.current, null);
  assert.equal(excludedFirst.temperatureExcluded, false);
});

test('手动模式保留日期和天气分档，返回温度不符与资料缺失', () => {
  const [mon, tue] = dates;
  const days = [good(mon, 8, 27), good(tue, null, 23)];
  const plan = evaluatePlan(options(days, {
    mode: 'manual', length: 2, minTemp: 10, maxTemp: 25
  }), scoring);
  assert.equal(plan.current.start, mon);
  assert.equal(plan.current.end, tue);
  assert.equal(plan.current.tier, 'strict');
  assert.deepEqual(plan.temperatureMismatches, [
    { date: mon, low: 8, high: 27, below: true, above: true, missing: false },
    { date: tue, low: null, high: 23, below: false, above: false, missing: true }
  ]);
  assert.deepEqual(evaluatePlan(options(days, { mode: 'manual' }), scoring).temperatureMismatches, []);
});

test('手动模式的可比较备选也必须符合温度范围', () => {
  const [mon, tue, wed, thu] = dates;
  const days = [good(mon, 12, 22, 50), good(tue, 8, 20, 95), good(wed, 11, 24, 80), good(thu, 14, 28, 90)];
  const plan = evaluatePlan(options(days, { mode: 'manual', minTemp: 10, maxTemp: 25 }), scoring);
  assert.deepEqual(plan.temperatureMismatches, []);
  assert.deepEqual(plan.alternatives.map(day => day.start), [wed]);
});
