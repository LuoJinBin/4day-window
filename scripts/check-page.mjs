import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const fail = [];

const plannerHtml = read('public/index.html');
const scripts = ['app-core.js', 'planner.js', 'planner-calendar.js', 'planner-data.js', 'planner-model.js',
  'planner-map.js', 'guangzhou-districts.js'];
for (const extra of ['planner-presentation.js', 'planner-now.js', 'planner-hour-chart.js']) {
  if (fs.existsSync(path.join(root, 'public/assets', extra))) scripts.push(extra);
}
for (const f of scripts) {
  const chk = spawnSync(process.execPath, ['--check', path.join(root, 'public/assets', f)], { encoding: 'utf8' });
  if (chk.status !== 0) fail.push('public/assets/' + f + ' 语法错误: ' + chk.stderr.split('\n')[0]);
}

for (const id of ['cityInput', 'cityResults', 'plannerForm', 'tripDays', 'startDate', 'endDate',
  'tripPeriod', 'startTime', 'endTime', 'weekend', 'queryWeather', 'plannerResult', 'hourDetails', 'resultDays', 'weatherRange', 'weatherWindowLabel']) {
  if (!plannerHtml.includes('id="' + id + '"')) fail.push('规划首页缺少 ' + id);
}
if (!/type="module" src="\.\/assets\/planner\.js(?:\?[^"]*)?"/.test(plannerHtml)) fail.push('缺少出行规划模块');
if (/查看数据依据|plannerEvidence|planner-evidence/.test(plannerHtml)) {
  fail.push('规划首页不应重复显示「查看数据依据」区块');
}
if (!plannerHtml.includes('https://open-meteo.com/')) fail.push('规划首页缺少预报来源');
if (!plannerHtml.includes('role="status"') || !plannerHtml.includes('id="weatherMap"')) {
  fail.push('规划首页缺少状态提示或广州选区地图');
}
if (!read('public/assets/planner-window.css').includes('@media')) fail.push('规划首页缺少响应式样式');
if (fs.existsSync(path.join(root, 'public/guangzhou.html')) ||
    /guangzhou\.html|legacyGuangzhouLink/.test(plannerHtml + read('public/assets/planner.js'))) {
  fail.push('已退役的广州旧页或其入口仍然存在');
}

if (fail.length) {
  console.error('check:page FAILED');
  for (const f of fail) console.error(' - ' + f);
  process.exit(1);
}
console.log('check:page OK · 晴窗首页、广州选区和前端资源');