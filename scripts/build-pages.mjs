import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const OUTPUT = path.join(ROOT, 'dist-pages');
const API_ORIGIN = 'https://guangzhou-4day-window.vercel.app';
const ASSETS = [
  'planner-window.css',
  'app-core.js',
  'planner-calendar.js',
  'planner-data.js',
  'planner-model.js',
  'planner.js',
  'planner-map.js',
  'guangzhou-districts.js', 'guangzhou-districts.LICENSE.txt'
];

function replaceExactlyOnce(source, oldText, newText, label) {
  const count = source.split(oldText).length - 1;
  if (count !== 1) throw new Error(label + ' 应恰好出现一次，当前为 ' + count);
  return source.replace(oldText, newText);
}

async function copyAssets() {
  for (const name of ASSETS) {
    const source = path.join(PUBLIC, 'assets', name);
    const target = path.join(OUTPUT, 'assets', name);
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw new Error('缺少网站资源：' + source);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  }
}

async function build() {
  const origin = new URL(API_ORIGIN);
  if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.vercel.app')) {
    throw new Error('API_ORIGIN 必须指向 HTTPS Vercel 域名');
  }

  await fs.rm(OUTPUT, { recursive: true, force: true });
  await fs.mkdir(path.join(OUTPUT, 'assets'), { recursive: true });

  let plannerHtml = await fs.readFile(path.join(PUBLIC, 'index.html'), 'utf8');
  const apiSetting = `<script>
    window.GZ_API_BASE = '/api/forecast';
    window.GZ_GEOCODING_API_BASE = '/api/geocoding';
  </script>`;
  const configuredApi = `<script>
    window.GZ_API_BASE = ${JSON.stringify(origin.origin + '/api/forecast')};
    window.GZ_GEOCODING_API_BASE = ${JSON.stringify(origin.origin + '/api/geocoding')};
  </script>`;
  plannerHtml = replaceExactlyOnce(plannerHtml, apiSetting, configuredApi, '规划页面 API 配置');
  await fs.writeFile(path.join(OUTPUT, 'index.html'), plannerHtml, 'utf8');

  await fs.writeFile(path.join(OUTPUT, '.nojekyll'), '', 'utf8');

  await copyAssets();

  const publishedHtml = await fs.readFile(path.join(OUTPUT, 'index.html'), 'utf8');
  for (const marker of [
    'id="cityInput"', 'id="weatherMap"', 'id="startDate"', 'id="endDate"', 'id="tripDays"',
    'id="tripPeriod"', 'id="minTemp"', 'id="maxTemp"', 'id="windowSwitch"', 'id="hourDetails"', 'id="resultDays"', 'id="weatherRange"', 'id="weatherWindowLabel"', 'value="workdays"', 'value="avoid"', 'value="any"',
    origin.origin + '/api/forecast', origin.origin + '/api/geocoding'
  ]) {
    if (!publishedHtml.includes(marker)) throw new Error('全球城市规划首页缺少必要内容：' + marker);
  }
  const plannerScript = await fs.readFile(path.join(OUTPUT, 'assets', 'planner.js'), 'utf8');
  const plannerModel = await fs.readFile(path.join(OUTPUT, 'assets', 'planner-model.js'), 'utf8');
  if (!plannerScript.includes('GZ_GEOCODING_API_BASE') ||
      !plannerModel.includes("preference === 'workdays'")) {
    throw new Error('全球城市搜索或周末偏好逻辑未进入发布包');
  }
  for (const name of ASSETS) await fs.access(path.join(OUTPUT, 'assets', name));

  const entries = await fs.readdir(OUTPUT);
  if (entries.some(name => ['api', 'server', 'data', 'node_modules', 'guangzhou.html'].includes(name))) {
    throw new Error('静态发布包不应包含后端目录或已退役的广州旧页');
  }
  console.log('GitHub Pages 构建完成：晴窗 · 天气出行规划');
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
