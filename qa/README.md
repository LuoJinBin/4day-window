# 浏览器验收

先运行 `npm test`、`npm run check:page` 和 `npm run pages:build`。
用 `PORT=19893 npm start` 启动服务，然后运行：

- `node qa/planner-browser.cjs`：固定数据回归。
- `node qa/planner-browser.cjs --live`：实际 API 与数据源。
- 静态验收：把 `dist-pages` 挂载在 `/4day-window/`，设置 `QINGCHUANG_URL` 为带末尾斜杠的本地静态链接，运行 `node qa/planner-browser.cjs --pages`。

需要 Playwright 和 Chromium。可用 `PLAYWRIGHT_MODULE`、`CHROMIUM_BIN` 指定位置，`QINGCHUANG_SCREENSHOTS` 指定已存在的截图目录。验收不会部署。

首屏广州塔照片：[Tim Wu](https://commons.wikimedia.org/wiki/File:Canton_Tower_20241027.jpg)，
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。
使用缩小副本，页面会随屏幕尺寸裁切；不是实时影像。其他城市显示坐标及示意图，不显示广州照片。
