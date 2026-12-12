# 浏览器验收

先运行 `npm test`、`npm run check:page` 和 `npm run pages:build`。
用 `PORT=19893 npm start` 启动服务，然后运行：

- `node qa/planner-browser.cjs`：固定数据回归。
- `node qa/planner-browser.cjs --live`：实际 API 与数据源。
- 静态验收：把 `dist-pages` 挂载在 `/4day-window/`，设置 `QINGCHUANG_URL` 为带末尾斜杠的本地静态链接，运行 `node qa/planner-browser.cjs --pages`。

需要 Playwright 和 Chromium。可用 `PLAYWRIGHT_MODULE`、`CHROMIUM_BIN` 指定位置，`QINGCHUANG_SCREENSHOTS` 指定已存在的截图目录。验收不会部署。

首屏的广州塔与珠江是矢量示意，不是实时影像。切换非广州城市时，不再显示广州天际线。天气数据仍须由真实接口提供；固定夹具只用于回归。

日期、气温等交互不必须依赖当前天气，以明确标注的夹具检查。真实接口验收另记录城市与预报更新时间。
