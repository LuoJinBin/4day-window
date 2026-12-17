# 晴窗 · 天气出行规划

晴窗不仅能看天气，还能按目的地、出发日期和每天的出行时段，从连续 1–7 天的候选里挑出合适的行程。支持搜索全球城市和区县，不限定广州。

**[打开晴窗](https://luojinbin.github.io/4day-window/)** · **[更新记录](./CHANGELOG.md)**

- **找一个好天气窗口**：自动找连续日期，也能手选日期核对。可选「只要不下雨」或「只找晴天」，再按周末偏好、出行时段和气温筛选。预报覆盖不足时标注，不当成符合条件。
- **每天怎么变，一张图看完**：向左右滑动看整个预报范围；点某一天看逐小时。推荐的连续日期直接标在同一张图上，不重复列一份天气。
- **广州可以进一步选区**：默认保留荔湾、越秀、天河、海珠四区综合。点顶部目的地 →「地图选区」可选广州 11 个行政区，获知区内代表地点的预报，并可切回原四区。其他地方按城市或区县名搜索；地图选区目前只覆盖广州。
- **行李清单**：根据选定日期的天气和行程天数提示携带衣物。预报不足时不编造建议。

新访客默认广州原四区、连续 4 天、只选工作日、只要不下雨；系统会在本浏览器记住最近设置。广州原始预报仍可从天气图下方打开，也可直接访问 [广州四区原始预报](https://luojinbin.github.io/4day-window/guangzhou.html)。

## 出行规划数据

- `GET /api/geocoding?q=城市名` 返回城市、行政区、国家、经纬度和 IANA 时区。搜索结果缓存 24 小时。
- `GET /api/forecast?latitude=39.9075&longitude=116.39723&timezone=Asia%2FShanghai` 返回城市逐日预报。可传 `start` 和 `end` 限定当地日期范围，也可用 `kind=hourly` 取得以 UTC 时间戳表示的逐小时数据。没有坐标参数时仍返回原广州接口格式。
- 规划功能使用原有六模式权重、降雨判定与阴天放宽门槛。默认广州按原四个城区参考点合成；点选广州单区用区内代表地点，其他地区按地理编码位置分析。逐小时预测按所选时段独立汇总，并考虑体感、强风和雷雪。返回范围随模型的真实覆盖缩短，超出覆盖的时段将显示预报不足。
- 预报缓存按数据类型、坐标、时区、目的地当天和请求范围隔离。单次刷新失败时，界面会标明同一请求旧数据的原更新时间。浏览器本地保存最近城市和出行偏好。
- 「只选工作日」排除跨周末窗口；「优先工作日」仅调整排序。手动指定日期仍保留用户选择。
- 用 `npm start` 或 Vercel 部署时，首页通过同源 API 搜索地名、查询天气。GitHub Pages 的规划首页使用 Vercel 上独立部署的地名搜索与实时预报 API。每 6 小时同步的广州静态预报快照只供 `guangzhou.html` 兼容页使用；兼容页手动重算时可以尝试直连实时接口。

## 1. 原广州四天窗口（兼容页）

原始交付物是一个**单文件 HTML**（CSS/JS 全内联、无后端）。本仓库在不改动天气评分、模型权重、降雨阈值与回测口径的前提下，做了三件事：

1. 把页面拆成 `public/guangzhou.html` + `app.css` + 四个按顺序加载的 JS 模块（core / backtest 数据 / charts / runtime，原单文件 JS 只做切分、未改逻辑）+ 内置快照数据；
2. 从同一份模块自动截取出 Node 可导入的纯逻辑模块 `src/core/logic.js`（**不是重写**，见 `scripts/sync-core.mjs`）；
3. 增加一个**可选**的 Node 服务（缓存、定时刷新、JSON API、静态托管）。没有它，页面仍可像原来一样直接访问 Open-Meteo 独立运行。

> 口径红线：天气判定、历史统计、模型权重、回测方法一律以本仓库 `src/core/logic.js` 与 `data/*.json` 为准。换手开发时不要“顺手优化”这些数值。

### 目录

```text
.
├── public/                     # 可直接静态部署的前端
│   ├── index.html              # 可搜索城市和区县的旅行天气规划首页
│   ├── guangzhou.html          # 保留的广州四区原始预报页
│   └── assets/
│       ├── planner*.js        # 首页搜索、选区、预报图与出行筛选
│       ├── planner-window.css # 首页样式
│       ├── guangzhou-districts.js  # 广州 11 区参考边界（ODbL，见同名许可文件）
│       ├── app.css             # 原广州页面样式（响应式）
│       ├── app-core.js         # 常量、评分、四天窗口、风险与三档结论
│       ├── app-backtest.js     # 回测数据常量 BT / BT_ORG / BT_LEADS（纯数据，无逻辑）
│       ├── app-charts.js       # 原生 SVG 趋势图、表格滚动、点击日期后才请求逐小时降雨详情
│       ├── app-runtime.js      # 取数、缓存、过去时段模型回算提示、boot 与事件绑定
│       └── snapshot-data.js    # 2026-11-14 内置离线快照
├── src/core/logic.js           # 自动生成（git 忽略）：页面逻辑的 Node 版本；npm install/test/start 会重建
├── server/                     # 可选后端
│   ├── index.js                # HTTP 服务：静态页 + /api/*
│   ├── config.js               # 环境变量与四点坐标
│   ├── openmeteo.js            # 预报抓取（URL 与页面完全同参）
│   ├── cache.js                # 磁盘缓存（原子写）
│   ├── forecast-service.js     # 单飞刷新、过期重抓、失败保留旧数据
│   └── scheduler.js            # 定时刷新
├── scripts/
│   ├── sync-core.mjs           # 四个前端模块 → src/core/logic.js
│   ├── export-data.mjs         # 页面常量 → data/*.json
│   └── check-page.mjs          # 静态检查（语法 + 关键结构）
├── data/                       # 已固化的数据资产（口径见 data/README.md）
│   ├── climatology.json        # ERA5 11 年逐月窗口统计
│   ├── backtest.json           # 按真实起报时间的分层回测
│   ├── weights.json            # 模型权重 / 机构映射 / 评分权重
│   ├── sources.json            # 数据源清单
│   ├── condition-matrix.json   # 天气现象评分矩阵
│   ├── snapshot-*.json         # 离线快照（npm run data:export 生成，git 忽略）
│   └── cache/                  # 运行时缓存（git 忽略）
├── test/                       # node:test 断言
├── .env.example
├── package.json
└── package-lock.json
```

---

## 2. 运行

要求 Node **>= 22**（用到内置 `fetch`、`--env-file-if-exists`、`node:test`）。

```bash
npm install           # 无第三方依赖；postinstall 会生成 src/core/logic.js
cp .env.example .env  # 可选；不配也能跑
npm start             # http://127.0.0.1:8787
```

- 仅静态托管时，`guangzhou.html` 在同源预报接口不可用时回退至 Open-Meteo，并使用 TTL 为 6 小时的浏览器缓存。
- 运行 `npm start` 后，两个页面都可请求同源预报接口。原广州页面的日期、更新时间和过去时段模型回算截止时刻使用 `Asia/Shanghai`。

测试与检查：

```bash
npm test              # 覆盖窗口判定、时区/过去时段估算、点位一致性、缓存/调度、接口与静态资源
npm run check:page    # 四个 JS 模块语法 + 首页关键结构
```

---

## 3. 数据流

```text
Open-Meteo（4 个城区点位 × 6 个数值模式，16 天）
        │  server/openmeteo.js（或浏览器 fetchLive）
        ▼
aggPoints()  四点合成一份（天气现象取众数；最低温取四点最低值；降水概率四点齐全时取中位数，否则取均值；其余数值字段取有效点均值）
        ▼
fromOpenMeteo()  按模式汇总 → 每日 recs / 中位温度 / 中位降水 / pop / 模式覆盖数 n
        ▼
buildWindows()  16 天 → 13 个连续四天窗口
        ▼
riskOf / winPen / verdictOf → 推荐出发 / 可以考虑 / 建议继续等待
        ▼
renderSimple()  首屏严格档优先，其次阴天放宽，最后才显示远期趋势；数据依据折叠区仅展示逐日预报与温度/降雨趋势
```

- 预报接口（页面与服务端同一条，参数逐字一致）：
  `https://api.open-meteo.com/v1/forecast?latitude=23.125,23.129,23.135,23.09&longitude=113.24,113.267,113.33,113.31&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=Asia%2FShanghai&forecast_days=16&models=ecmwf_ifs025,ecmwf_aifs025_single,ukmo_seamless,cma_grapes_global,icon_seamless,meteofrance_seamless`
- 过去时段估算：同接口加 `hourly=precipitation&past_days=7&forecast_days=1`，固定按广州时区 06:00 至当前已结束小时累计。Forecast API 的 `past_days` 是归档模型预报，不是气象站实测；页面只把累计值作为前序时段估算提示，全天天气和后续降雨风险仍按完整预报判断，不会把模型回算冒充实况。
- 历史再分析：`https://archive-api.open-meteo.com/v1/archive`（ERA5，UTC 日，广州 23.13N/113.26E，2015-01-01—2025-12-31）。
- 回测：`https://single-runs-api.open-meteo.com/v1/forecast`，**必须** `timezone=UTC`、`run=<YYYY-MM-DD>T00:00`；`previous-runs-api` 只有最近 8 天带真实 pop。

有效率事实（页面会如实标注，不要抹平）：ECMWF/AIFS 15 天、UKMO/ICON 7 天、CMA 5 天、Météo-FR 4 天。远期只剩 ECMWF 一家，覆盖不足即标「暂定」并降为「建议继续等待」。

---

## 4. 判定口径（不可改）

### 4.1 两套窗口

- **严格档**：晴 / 多云且无雨（`ok`）。
- **放宽档**：阴天也可接受，但不得下雨（`loose`）。
- 阴天**不扣分**。跨周末窗口只作备用，不优先。

### 4.2 判雨

```text
realRain = 天气现象属于雨类 且（日降水 mm ≥ 1.0 或 pop ≥ 60）
heavy    = 重雨权重过半
```

区分短时小雨与全天降雨：`mist` / `rainLevel==='零星'` 只轻扣，不淘汰整窗；`mmMed ≥ 10` 的四天直接判「建议继续等待」。温度舒适度（最高温偏离 23℃、最低温 < 12℃）只作辅助扣分。

### 4.3 三档结论

`winPen` 对四天累计罚分：

| 条件 | 结论 |
| --- | --- |
| 任一天 `mmMed ≥ 10` | 建议继续等待 |
| 罚分 ≤ 22，无中/高降雨风险，最低置信 ≥ 2 | 推荐出发 |
| 罚分 ≤ 72，高降雨风险 ≤ 1 天，最低置信 ≥ 1 | 可以考虑 |
| 其余 | 建议继续等待 |

天气接近的窗口：先取罚分最小档（相差 10 分以内），再按最低置信度、罚分、日期先后排序。**模型覆盖率、机构独立性、预报分歧只进置信度，不进天气评分。**

### 4.4 置信度

- 机构投票：`ORG` 把 `ecmwf_ifs025` 与 `ecmwf_aifs025_single` 合并为 ECMWF 一家（5 家机构 / 6 个模式）。
- 分层：1–3 天 / 4–7 天 / 8–10 天 / 11–15 天。
- 近 7 天的天气类别按广州时间 **07:00–17:00 逐小时 WMO 天气码**统计；日级 `weather_code` 代表当天最严重天气，不直接作为日间代表天气。小时数据不足时回退日级代码；7 天以后的远期仍以日级代码作趋势参考。
- 阴天判定使用独立机构加权多数（阴天权重占比 ≥50%）；少数机构报阴保留为分歧提示并降低可信度，不再以“至少两家报阴”直接否决整天。
- 页面只显示「高 / 中 / 低」+ 一句原因，不展示模型数量与名称。

### 4.5 模型权重（广州本地、同提前量平衡准确率重排，合计 1.0）

| 模式 | 权重 |
| --- | --- |
| `ecmwf_ifs025` | 0.18 |
| `ecmwf_aifs025_single` | 0.18 |
| `meteofrance_seamless` | 0.18 |
| `cma_grapes_global` | 0.16 |
| `ukmo_seamless` | 0.16 |
| `icon_seamless` | 0.14 |

> 美国 GFS 因降水偏湿虚报已剔除，不要再加回来。

### 4.6 ERA5 历史统计

`data/climatology.json`：2015-01-01—2025-12-31，4018 天，缺 0 天。指标是「每月至少出现一次合格四天窗口的真实年份占比」，严格档与放宽档分开。11 月：严格档 1/11（2019 年），放宽档 11/11。

### 4.7 回测（`data/backtest.json`）

- 仅用 Single Runs 按真实起报时间回算；UTC 日；6 模式（剔除 GFS）；起报 2026-07-12—2026-11-18，126 个 00Z 成功；目标日 2026-07-13—11-18。
- 样本：1 天 125、3 天 123、5 天 121、7 天 119、10 天 116；参与机构/模式 1 天 5 家/6 个、3 天 5 家/6 个、5 天 3 家/4 个、7 天与 10 天仅 ECMWF 一家 2 个产品。
- 样本期 129 天中 98 天有雨（76.0%），因此同时给「无雨日命中」与「平衡准确率」。
- 结论：**组合不总优于最佳单模型**——1 天组合 87.4%（ECMWF 87.9%）、3 天组合 86.0%（Météo-FR 83.9%）、5 天组合 88.0%（ECMWF-AI 85.8%）、7 天组合 79.1%（ECMWF-AI 80.5%）、10 天 78.2% vs 78.0%（仅同机构两产品，不算跨机构集成）。
- Brier **未计算**：Single Runs 存档 `pop` 全空；Previous Runs 有真实概率但只有最近 8 天，样本不足。雨量误差单列第三表。
- 缺失起报 2026-10-01、10-17、10-18（存档不可用）与 11-02（抓取失败）保持缺失，未补造。

---

## 5. 可选后端

### 环境变量

复制 `.env.example` 为 `.env`。全部可缺省：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址；容器/Render 等托管环境显式设置为 `0.0.0.0` |
| `CACHE_TTL_MINUTES` | `360` | 缓存有效期（与页面 6 小时一致） |
| `REFRESH_INTERVAL_MINUTES` | `360` | 定时刷新间隔，最小 5 分钟 |
| `CACHE_FILE` | `data/cache/forecast.json` | 磁盘缓存路径 |
| `OPEN_METEO_BASE` | `https://api.open-meteo.com/v1/forecast` | 可指向自建代理 |
| `FORECAST_POINTS` | 四点默认 | `lat,lon;lat,lon;...` |
| `FORECAST_DAYS` | `16` | 预报天数 |
| `REQUEST_TIMEOUT_MS` | `14000` | 单次请求超时 |
| `ALLOW_FORCE_REFRESH` | `false` | 是否允许 `?force=1` 跳过缓存 |

**当前不需要任何 API Key / Token / Cookie。** Open-Meteo 免费、免密钥；若将来接入付费源，只加到 `.env`，不要写进代码或提交。

### 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | Vercel：函数存活状态与运行区；本地 Node：缓存时间、是否过期、最近错误 |
| GET | `/api/forecast` | `{updatedAt, stale, ageMinutes, days, windows}` |
| GET | `/api/forecast/raw` | 聚合后的 `daily` 原始数组 |
| GET | `/api/config` | 点位、天数、缓存 TTL |
| GET | `/api/data/{name}` | `climatology` / `backtest` / `weights` / `sources` / `condition-matrix` / `confidence-levels`；快照导出需先 `npm run data:export` |

缓存策略：启动和定时任务均先检查 TTL；命中有效缓存不重复请求；刷新失败保留旧数据并标 `stale`；页面不会把旧数据续期，也不会将过期缓存记入准确率历史。

### 部署

- **Vercel Production**：静态页面 + `api/forecast.js`、`api/health.js` 两个 Node Functions。`vercel.json` 为预报函数设置 `hkg1` 区域与 60 秒最长运行时间；函数使用 `/tmp/gz-weather-forecast.json` 和实例内存缓存。生产域名：`https://guangzhou-4day-window.vercel.app/`。
- **部署分工**：GitHub Pages 的公开入口继续使用 `/4day-window/`；将代码推送到 `main` 后等待 Pages 工作流并验证线上。Vercel 的前端和预报 API 独立部署；Pages 发布不等同于 Vercel 更新。
- **本地/容器服务**：`npm start`；默认仅监听 `127.0.0.1:8787`，不向局域网开放。容器或 Render 部署时，在平台环境变量中显式设置 `HOST=0.0.0.0`。生产服务需要可写的 `data/cache/`；单进程即可，定时器进程内运行，无需 cron。
- **纯静态托管**：使用 `npm run pages:build`，发布 `dist-pages/`。构建会为规划首页配置可跨域访问的预报和地名搜索服务；只上传 `public/` 无法为首页提供这两个接口。

---

## 6. 原广州版本的历史交接

以下为原广州版本的历史记录，不代表当前晴窗版本的实时发布状态。当前版本见[更新记录](./CHANGELOG.md)与[浏览器验收说明](./qa/README.md)。

已验证通过：

- `npm test`：**35/35 通过**，覆盖窗口排序、工作日偏好、日间逐小时天气分类、少数机构阴天票不再直接否决、服务端预报缓存、Vercel API 方法限制/错误处理、Open-Meteo 429 限流诊断、历史统计、回测、HTTP 与页面结构。
- `npm run check:page`：通过（四个 JS 模块 + 首页结构）。
- Vercel Production 实跑：`/api/health` HTTP 200；`/api/forecast` HTTP 200，`stale:false`、16 天、13 个四天窗口、首日覆盖 5 家机构；线上首页 HTTP 200，已配置同源 `/api/forecast`。
- 本轮 Preview 实跑（2026-11-22）：今天日间分类为「多云」，阴天机构权重占比 32%（2/5 家），不再触发阴天否决；保留分歧提示，可信度从高降为中，日间仍判为可行。

尚未包含 / 需要接手注意：

1. **126 个 Single Runs 原始响应与抓取脚本未随仓库提供**（原工作区为临时目录，已清理）。回测结论以 `data/backtest.json` 固化；重跑需按第 4.7 节与 `data/README.md` 的接口参数重新抓取，缺失日期不得补造。
2. **Brier 分数为空**，原因见上；不要用模拟概率填充。
3. `#evidence` 折叠区只保留逐日预报与温度/降雨趋势；关键指标、四天窗口比较、历史天气参考、重复结论与说明文字已移除。
4. 浏览器缓存键 `gz_wx_v9` 与服务端缓存互相独立；换域名/清缓存后首屏会先显示内置快照再自动更新，属预期。
5. `src/core/logic.js` 与 `data/snapshot-*.json` 为生成物，不入库；修改前端模块后跑 `npm test` 会先自动重建，不要直接编辑生成物。
6. Vercel 提供 `/api/forecast` 等同源服务接口；GitHub Pages 上的页面通过独立部署的 API 查询。
7. Open-Meteo HTTP 429 会返回上游限流原因与 `Retry-After`，不再立即重试造成请求风暴；免费接口按出口 IP 有日额度，若更改 Vercel 函数区域，必须重新验收天气接口。

---

## 7. 数据来源

见 `data/sources.json`（中央气象台、ECMWF、和风天气、中国天气网等页面溯源清单）与 Open-Meteo（预报 / ERA5 / Single Runs）。页面内不展示这些技术细节。

## 8. 许可

内部项目，未授权不得外传。`package.json` 标记 `UNLICENSED`。
