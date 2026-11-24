## Context

通过检视真实用户运行数据（`WereadReaderPreview/book-precache/`）与实际 Electron 公开书页追踪 telemetry，确认当前版本在以下四处存在真实断裂：
1. **实时站点 DOM/URL 抖动触发 `probe.js` 误停**：在《长安的荔枝》等公开阅读页实测显示，`did-finish-load` 后数秒内站点会异步执行 `history.replaceState` 并更新 `.preRenderContent`、`.renderTargetPageInfo` 与 `.ps__rail-*`，且隐藏视图后未加二次像素指纹核验即凭 `old.key === now.key` 断开；点击已缓存内容即时开播时几乎必现“正文或访问状态发生变化，请重新检查”。
2. **前后台缓存存储分离**：`SpeechSession` 只读写临时 `cacheDir`，`PersistentAudioStore` 未收到前台产出的正文页和音频段。
3. **`BookCacheManager` 重启丢进度且无断点**：`tasks.json` 只在开始与结束时写盘，恢复即把 `pagesDone/segmentsDone` 归零。
4. **`SynthesisScheduler` 无法打断单段耗时 ~50–90 秒的本地 Breeze 后台任务**：单并发调度虽能排队插队，却不得不死等已在途的低优先级本地子进程结束后才开始前台朗读。

## Goals / Non-Goals

**Goals:**
- 播放已缓存内容时，非正文容器及站点规范化 URL 变化不再误断朗读，真正翻页/遮挡/断权/画布丢失仍严格秒停。
- 前台听书产出实时安全沉淀进持久存储，后台任务实时保存检查点并支持断点恢复。
- 前台高优播放到达时，在严格维持 `concurrency = 1`（最多一个本地 Breeze 进程）前提下立即中断低优本地后台合成并在退出后让位执行前台任务。
- 提供与 OpenSpec 条目一一对应的专项端到端 E2E 测试，覆盖全链路离线/模拟/真实公开页面行为。

**Non-Goals:**
- 不绕过单模型进程上限（不常驻多个 Breeze 权重进程以换取速度）。
- 不强行中断已在途的云端计费 HTTP 请求，也不对失败计费请求自动重试。
- 不抓取未授权或付费章节，不将正文内容、截图、Cookie 或密钥写入日志/Git。

## Decisions

1. **OCR 画面变化二次像素核验 (`extension/probe.js`)**
   - 当 `page.source === 'ocr'` 且在 `'speaking' | 'paused' | 'buffering'` 阶段触发 `MutationObserver`（或跨段进入 `speak`）发现 `!matches(page, current)`：
     - 若 `current.status === 'blocked'`、`current.status === 'obscured'`、跨书（`bookIdentity` 不等）或主视口已不存在有效 `<canvas>`，**立即同期中止**（保证既有权限与画布消失单测语义）。
     - 若同书且主视口仍有有效 `<canvas>` 且 `current.status === 'unsupported'`，调用 `captureNative(page, token, true)` 对比像素 `hash`：一致则刷新 `page.url` / `page.key` 并继续播放；不一致或失败则立即中止并提示重新检查。
   - 同时将 `.preRenderContent`、`.renderTargetPageInfo`、`.ps__rail-x`、`.ps__rail-y` 纳入非正文 chrome 过滤。

2. **统一持久回写旁路 (`desktop/speech-host.cjs` + `desktop/speech-session.cjs`)**
   - 在 `speech-host.cjs` 中由可信主进程侧在 `formatForReading`（前台/预取排版成功）与前台 `synthesize`（非 `'sample'` 的合法书页音频生成成功）完成后，异步写入 `persistentStore.savePage` / `persistentStore.writeAudio`（受 `!disposed && !scopeClearing` 保护，上限异常仅安全降级为仅保留本次临时播放缓存，不破坏前台收听），并在新条目写入后防抖通知壳层刷新「已缓存」书架；对于已有但缺 `book`/`chapters` 的旧记录通过 `tagAudio` 补全归属。

3. **断点检查点与安全抢占 (`desktop/book-cache.cjs`)**
   - `BookCacheManager` 在每页/每段完成时节流保存 `tasks.json`，并以仅保留于本地 `0o600` 任务文件的内部断点游标（`resumeUrl`、`resumeAnchorText`、`checkpointPagesDone`、`checkpointSegmentsDone`、`checkpointAudioBytes`、`checkpointSkipAnchor` — 严禁进入 `public()` 或 IPC 广播）记录最后完整完成页；恢复时回退至最后完整完成页精确续接，页内已落盘音频段直接命中跳过，进度百分比不被重置为 0。
   - 将生产者内存队列上限由 `25` 提升至 `60`（轻量元信息 < 200KB），单章（<= 60 页）与页数模式均能快速完成扫描并计算准确百分比与 ETA。
   - `SynthesisScheduler` 支持 `preemptActiveLow`（主进程开启，保持默认兼容原有只排队的单测）：当高优 `high` 请求入队且唯一在途的是 `low` 优先级**本地未计费**任务时（请求携带 `preemptable: true`，由 `breeze` 引擎使用），触发在途低优任务专属 `attemptController.abort()`（注意不中止消费方任务本身），待 `active` 归零确认子进程退出后优先执行 `high`，被让路的 `low` 作业重新回到 `low` 队首继续完成。

4. **专项 E2E 验证策略**
   - 单元测试（`tests/`）：快速验证中断误报防护、持久回写、断点持久化与抢占调度（微秒级无外部依赖）。
   - Electron 专项 E2E（`work/breeze-agent-e2e/run-cache-openspec-e2e.cjs`）：启动真实主进程与 Electron 窗口（独立临时 `WEREAD_DEV_PROFILE` + 本地可信测试阅读页服务/真实 IPC，外加单独步骤验证公开微信读书阅读页），逐项断言 OpenSpec 全部 Scenario（入队 -> 重启恢复复用 0 次重复合成 -> 前台抢占低优本地合成 -> 播放缓存抗非正文抖动 -> 真实换页/受限停播 -> 单章与整书清理 -> 费用/上限/只读安全边界）。
