# 浏览器验收

先运行 `npm test`、`npm run check:page` 和 `npm run pages:build`。
用 `PORT=19893 npm start` 启动服务，然后运行：

- `node qa/planner-browser.cjs`：固定数据回归。
- `node qa/planner-browser.cjs --live`：实际 API 与数据源。
- 静态验收：把 `dist-pages` 挂载在 `/4day-window/`，设置 `QINGCHUANG_URL` 为带末尾斜杠的本地静态链接，运行 `node qa/planner-browser.cjs --pages`。

需要 Playwright 和 Chromium。可用 `PLAYWRIGHT_MODULE`、`CHROMIUM_BIN` 指定位置，`QINGCHUANG_SCREENSHOTS` 指定已存在的截图目录。验收不会部署。

首屏的广州塔与珠江是矢量示意，不是实时影像。切换非广州城市时，不再显示广州天际线。天气数据仍须由真实接口提供；固定夹具只用于回归。

日期、气温等交互不必须依赖当前天气，以明确标注的夹具检查。真实接口验收另记录城市与预报更新时间。

## 单图与热筛选

仅在本机/隔离预览临时把 `qa/perf-browser.html` 与 `qa/no-window-browser.html` 复制到 `public/`。打开同一预览地址下的 `perf-browser.html?isolated=1` 或 `no-window-browser.html?isolated=1`，点击运行。前者检查 20 次独立筛选的网络与节点身份、30 次事件到绘制和刷新/切城正对照；后者检查上午找不到行程仍可按日打开逐小时。完成后删除 `public/` 中的临时副本，请勿把验收页发布到线上。

## 地图选区

打开目的地 → 地图选区。默认广州综合使用荔湾、越秀、天河、海珠；确认番禺区或从化区时，应按该区固定、位于区内的代表地点请求天气。验证取消不会改变城市，按钮、键盘和图形选择结果一致；重新选择“原四区综合”恢复原预报。未覆盖区界的城市继续使用区县名搜索，不能退回任意坐标。测试可浏览真实 15 天预报及真实区界，不将代表点称作全区平均。

区界为 geoBoundaries gbOpen/OSM 提供的参考界线，许可与来源见 `public/assets/guangzhou-districts.LICENSE.txt`。不需加载在线底图。
