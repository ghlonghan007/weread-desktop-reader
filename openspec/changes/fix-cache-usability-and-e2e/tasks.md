## 1. 可行性诊断与根因确认（已完成实测验证）

- [x] 1.1 检查真实用户配置 `/Users/lh/Library/Application Support/WereadReaderPreview/book-precache/`：`tasks.json` 中运行 9 分钟的本地 Breeze 任务计数停留在 0，`audio-index.json` 单段耗时 46–97 秒且含 153 条缺 `book` 归属条目。
- [x] 1.2 在隔离 Electron 配置下实测公开书页（`https://weread.qq.com/web/reader/cc932860813ab67c2g014597` 等）：观测到 `did-finish-load` 后 `history.replaceState`、`.preRenderContent`、`.renderTargetPageInfo` 与 `.ps__rail` 异步变化及视图隐藏期间坐标系波动，触发 `extension/probe.js` 误报 `正文或访问状态发生变化，请重新检查`。

## 2. 规范对应代码修复

- [x] 2.1 修复 `extension/probe.js`：补充非正文过滤，为 OCR 画布页增加同书像素哈希二次校验（`verify`）、同书同文 DOM 容错，以及同尺寸/启动缩放稳定期 `resize` 防抖，消除播放缓存期间误报中断，保持断权/遮挡/画布消失/真实窗口调整秒停。
- [x] 2.2 打通前后台持久存储闭环（`desktop/speech-host.cjs`、`desktop/speech-session.cjs`、`desktop/audio-cache.cjs`、`desktop/book-cache.cjs`）：前台整理页面与非试听音频段安全回写 `PersistentAudioStore`，旧记录补全归属，达容量上限降级为仅保当前临时播放不中断朗读，且系统语音模式下明确拒绝入队预缓存。
- [x] 2.3 修复 `BookCacheManager` 断点持久化与进度计算，`createBookCrawler` 增加仅章名过渡页（`titleOnly`）稳定跳过与连续多章边界停止，并在 `SynthesisScheduler` 实现高优请求对低优可中断本地任务的礼让抢占（保持 `concurrency = 1`）。
- [x] 2.4 优化缓存界面入口（`desktop/precache.html`、`desktop/precache.js`、`desktop/shell.js`、`desktop/main.cjs`）：默认展开「新建缓存任务」、新增「连续 5 章」范围选项与在途总段数/Breeze 耗时反馈、自动跟随当前书刷新待填链接、支持同书新章继续入队，并为主进程默认配置加单实例锁防止并发损坏会话数据库。

## 3. 单元测试与 OpenSpec 专项 E2E 建设与验收

- [x] 3.1 新增/完善 `tests/probe.test.cjs`、`tests/book-cache.test.cjs`、`tests/speech-host.test.cjs`、`tests/light-interface.test.cjs` 单元测试覆盖本次全部核心契约。
- [x] 3.2 新增基于 OpenSpec 规格的隔离 Electron 专项端到端脚本 `work/breeze-agent-e2e/run-cache-openspec-e2e.cjs`（本地受控模拟书页 + 真实 Electron 主进程/渲染进程/预缓存窗口/Breeze 子进程替身/跨进程重启全流程）。
- [x] 3.3 在 `work/breeze-agent-e2e/run-cache-openspec-e2e.cjs`（`Phase B`）执行真实公开微信读书书页 Electron 实测验证（隔离 `WEREAD_DEV_PROFILE`，无个人 Cookie，区分受控模拟与真实站点覆盖边界）。
- [x] 3.4 运行 `openspec validate fix-cache-usability-and-e2e --strict`、`npm run check`、`npm test`、`npm run test:ocr`、`audit-layouts.cjs` 与 `npm audit --omit=dev`，并重启桌面端应用。
