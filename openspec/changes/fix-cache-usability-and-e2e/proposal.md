## Why

用户在实际使用桌面端听书与缓存功能时反馈两个严重阻塞问题：
1. **播放缓存总是中断并报错「正文或访问状态发生变化，请重新检查。」**：缓存命中后跳过长达数十秒的排版与合成等待直接进入 `speaking` / `buffering`，此时官方阅读页仍在异步执行站内规范化 URL（`history.replaceState`）、隐藏预渲染容器（`.preRenderContent` / `.renderTargetPageInfo` / 滚动条）、或后台切换视图可见性，触发 `extension/probe.js` 严格字符串全等比对而立即误停。
2. **缓存功能整体几乎不可用**：
   - 前台听书（`SpeechSession`）整理的正文与合成的音频只写入进程退出即删的临时目录，从未回写持久化 `PersistentAudioStore`，导致“已听内容零沉淀、已缓存书架长期为空”；
   - 后台预缓存任务（`BookCacheManager`）仅在开始前与结束时保存 `tasks.json` 并在恢复时清零进度，重启或暂停即丢失已完成页数/段数记录，且受队列背压 `25` 页上限阻塞而长期显示“准备中”；
   - `SynthesisScheduler` 对正在执行的低优先级本地 Breeze（单段实测耗时约 46–97 秒）缺乏抢占让路机制，开启后台缓存后前台点击“开始朗读”会被阻塞一分多钟；
   - 「缓存任务」默认折叠“新建缓存任务”且换书/换章时链接不更新或被旧任务误判拦阻。

需要使用 OpenSpec 明确上述行为约束并生成专用的端到端（E2E）验收测试，用真实可测的行为彻底修通缓存与播放缓存闭环。

## What Changes

- **修复播放缓存误报中断（`extension/probe.js`、`extension/adapter.js`）**：扩展非正文容器过滤，对同书 OCR 画布变动采用原生画面指纹（`verify`）二次核验与同书同文兼容，避免异步水合与视图隐藏误断，同时保留画布消失、目录遮挡、真实翻页与访问受限（`blocked`）的立即停播语义。
- **打通前后台持久缓存闭环（`desktop/speech-host.cjs`、`desktop/book-cache.cjs`、`desktop/speech-session.cjs`）**：前台完成排版与生成的非试听书籍正文及音频段在容量上限内同步沉淀至 `PersistentAudioStore`（带 `book` 与 `chapter` 归属并在旧记录再次命中时补充归属），重启或切至「已缓存」即可复用；磁盘上限或清理锁冲突时不阻塞前台临时播放。
- **修复预缓存断点持久化与高优抢占（`desktop/book-cache.cjs`）**：运行中按页/按段周期落盘任务状态与内部续接锚点游标，恢复/重启从最后完整完成页断点续传而不清零计数；放宽内存身份队列背压并及时计算真实 `progressKnown`；`SynthesisScheduler` 在收到前台 `high` 优先请求时可安全中断并重排低优先级本地未计费后台作业（保持全局单模型进程与不中止在途云端计费请求）。
- **完善缓存 UI 入口与状态刷新（`desktop/precache.html`、`desktop/precache.js`、`desktop/shell.js`）**：默认展开「新建缓存任务」、随当前阅读书籍同步刷新默认链接、允许同书不同章继续入队，明确呈现进度与停止/付费/上限提示。
- **生成 OpenSpec 专项 E2E 测试（`work/breeze-agent-e2e/run-cache-openspec-e2e.cjs` 与 `tests/book-cache.test.cjs` / `tests/probe.test.cjs`）**：建立与 spec Scenarios 一一对应的自动化单测与隔离 Electron 专项 E2E + 公开书页真机缓存联调验证。

## Capabilities

### New Capabilities

- `reliable-book-cache-and-e2e`: 播放缓存抗非正文抖动、前后台持久缓存闭环、断点持久化与抢占调度、缓存入口交互，以及对应 OpenSpec 专项端到端测试约束。

### Modified Capabilities

无已归档主规格修改；在遵循 `integrate-local-breeze`（单模型进程）、`async-book-precache-pipeline`（双轨异步与单并发优先级）和 `add-simple-listening-interface`（按书按章管理、安全边界与真实进度）基础上补齐真实可用性与验证规范。

## Impact

- 涉及 `extension/probe.js`、`desktop/book-cache.cjs`、`desktop/speech-host.cjs`、`desktop/speech-session.cjs`、`desktop/precache.html`、`desktop/precache.js`、`desktop/shell.js` 及新增/扩展测试与专项 E2E 脚本。
- 严格遵守安全与隐私红线：凭据、Cookie、正文与截图不进入日志或 Git，受限内容（登录失效、验证码、付费锁定）立即停止，不自动购买或绕过权限，不额外增加第三方运行时依赖。
