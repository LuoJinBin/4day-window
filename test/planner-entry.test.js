import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const readPublic = (file) => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('planner page loads the complete weather scoring dependencies without the legacy runtime', () => {
  const homepage = readPublic('index.html');
  const scripts = [...homepage.matchAll(/<script([^>]*)\bsrc="\.\/([^"]+)"[^>]*>/g)];
  const ctx = vm.createContext({});
  let scoring;
  for (const [, attrs, file] of scripts) {
    if (!attrs.includes('type="module"')) {
      vm.runInContext(readPublic(file.split('?')[0]), ctx, { filename: file });
      continue;
    }
    const filename = file.split('?')[0];
    assert.equal(filename, 'assets/planner.js');
    const init = readPublic(filename).match(/^const scoring = \{[^\n]+\};$/m);
    assert.ok(init, 'connect this regression check to the real planner scoring initializer');
    scoring = vm.runInContext(init[0] + '\nscoring', ctx, { filename: file });
  }
  assert.ok(scoring, 'planner entry point is loaded');
  assert.equal(scoring.code(0)[0], '晴');
  assert.equal(Object.keys(scoring.models).length, 6);
  const result = scoring.metrics([
    { p: 'ecmwf_ifs025', name: 'ECMWF', cond: '晴', hi: 24, lo: 19, pop: 5, mm: 0, wind: 9 },
    { p: 'ukmo_seamless', name: 'UKMO', cond: '晴', hi: 24, lo: 19, pop: 5, mm: 0, wind: 9 }
  ], null, 1);
  assert.equal(result.modal, '晴');
  assert.equal(result.n, 2);
  assert.equal(result.rainy, false);
  assert.equal(scoring.rankTripWindows([]), null);
});

test('完整逐日预报、行程标记和逐小时只共用一组图表入口', () => {
  const homepage = readPublic('index.html');
  assert.match(homepage, /<h2 id="comparisonTitle">每日天气<\/h2>/);
  for (const id of ['resultDays', 'weatherWindowLabel', 'hourDetails']) {
    assert.equal(homepage.split('id="' + id + '"').length, 2);
  }
  assert.doesNotMatch(homepage, /id="(?:horizonDays|trendchart)"/);
});
