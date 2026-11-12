## Context

在 `0.0.15` 中，我们新增了持久化书本预缓存模块 `desktop/book-cache.cjs` 与 `PRECACHE` 下载器窗口。但初版 `BookCacheManager.#pump` 采用了串行两阶段循环：先 `for await` 把所有目标页抓完、排版完放进数组 `collected`，再进入第二个 `for` 循环逐段合成音频。这导致：
1. 若某章有 15 页，文字提取（含 Vision OCR 与可选的正文 Agent）耗时较长期间，TTS 完全空闲；等开始合成语音时，文字提取与 Agent 又完全空闲。
2. 前台 `SpeechSession` 与后台 `BookCacheManager` 虽然底层共用 `BreezeSpeech` 串行队列，但云端 `302` / `Breeze API` 没有共享全局单实例优先级队列；播放时开启缓存可能产生并发云端请求或让前台跳播排在长串预缓存段后面。

项目硬约束：低内存优先（绝不同时加载两个本地模型）、不自动重试计费接口、遇到付费/登录/验证码立即停下、凭据与书页正文不进日志或 Git。

## Goals / Non-Goals

**Goals:**
- 实现单任务内的生产者-消费者异步流水线：生产者（后台书页抓取 + OCR + 排版落盘）与消费者（分段语音合成 + 原子落盘）并行工作。
- 实现跨前台朗读（`SpeechSession`）与后台预缓存（`BookCacheManager`）的全局 `SynthesisScheduler`：严格保持并发度为 `1`，支持优先级（`high` 供前台朗读与试听，`low` 供后台书本预缓存）及按 `cacheKey` 单飞复用（in-flight coalescing）。
- 支持在朗读锁定状态下无感开启、恢复、暂停、取消后台预缓存任务，且界面清晰展示「文字整理页数」与「语音合成段数」两条实时进度。

**Non-Goals:**
- 不增加本地模型并发数（不在内存里常驻多份 Breeze 权重）。
- 不强行中断正在生成到一半的单个云端计费 HTTP 请求（避免已计费请求白白作废）；抢占发生在当前单段（通常几秒）完成后的下一个调度点，本地未计费或任务本身被用户取消时除外。
- 不绕过微信读书任何章节权限或并发抓取多本不同的书（后台预缓存池仍保持单窗口顺序翻页）。

## Decisions

### 1. 生产者-消费者异步双轨流水线（`BookCacheManager`）
- **方案**：在 `#pump` 执行单个预缓存任务时，维护一个有界内存缓冲队列 `segmentQueue` 及 `crawlDone` 标志、`wakeConsumer` 信号：
  - **文字轨（Producer）**：通过 `crawlPages` 逐页获取原始文本 -> 查 `PersistentAudioStore.findPage` -> 未命中则调用 `formatPage`（正文 Agent 或本地排版） -> 立即 `store.savePage` 落盘 -> `splitAudioText` 切分为段落身份推进 `segmentQueue`，实时累加 `pagesFormatted` 与 `segmentsTotal` 并唤醒语音轨。
  - **语音轨（Consumer）**：与文字轨 `Promise.all([producer(), consumer()])` 并发执行。只要 `segmentQueue` 非空就取出下一段，若未落盘则提交给低优先级合成器，完成后 `store.writeAudio` 落盘并更新 `segmentsDone`、速率 `bps` 与预计剩余时间；若队列暂时排空但 `!crawlDone`，挂起等待生产者推入新页。
- **备选对比**：曾考虑按整章多线程并发开多个隐藏阅读窗口同时翻页，但这会使 Chromium 渲染进程内存翻倍且容易触发站点异常风控，故保持单隐藏窗口流水线即可让 I/O（翻页/OCR/LLM）与计算（TTS）完全重叠。

### 2. 全局单实例优先级合成调度器（`SynthesisScheduler`）
- **方案**：在 `desktop/book-cache.cjs`（或独立调度类）提供 `SynthesisScheduler({ concurrency: 1, synthesize, store })`：
  - 内部维护 `inFlightByKey`（Map: `cacheKey -> { promise, consumers }`）实现跨模块单飞共享：若后台预缓存正在合成某段，恰好前台播放读到同一段，前台直接挂载同一个 Promise 等待结果，不发起第二次请求，且所有订阅者都未取消时不会中断底层请求。
  - 队列按优先级排序：`priority: 'high'`（前台当前页播放、点击歌词跳播、试听）始终排在 `priority: 'low'`（后台书本预缓存）前面；同优先级按入队顺序（跳播可通过提升顺序插到同级最前）。
  - 任何时刻 `activeCount <= 1`，既保证本地 Breeze 不会双开进程，也保证 302 云端最多一个请求在途。

### 3. 播放期间开启与界面状态呈现
- **方案**：
  - 阅读页顶栏「缓存书本」按钮与底部播放台「缓存本章」按钮在 `context.locked === true`（正在听书）时保持可用，不被 `lockControls()` 禁用；点击「缓存本章」不会打开遮挡视线的大弹窗或打断播放，而是直接静默入队并在状态栏/角标反馈（再次点击或点顶栏按钮可打开 `PRECACHE` 窗口查看详情）。
  - 任务状态新增 `pagesFormatted`、`crawling` 字段，`PRECACHE` 列表项副标题实时显示：`文字已整理 X 页 · 语音 Y/Z 段`，让用户直观看到双轨同时推进。

## Risks / Trade-offs

- **[Risk] 文字轨抓取远快于语音轨导致内存堆积** → **Mitigation**：正文落盘在 `PersistentAudioStore`，内存队列仅保存轻量的段落身份对象（每页仅数个短字符串），且单任务最多几十页（上限 180 页），内存占用在数 MB 以内；也可对未合成页设置软背压（如领先超过 30 页时暂停翻页，待语音消化后再继续）。
- **[Risk] 生产者报错或消费者报错时另一轨悬挂** → **Mitigation**：共享同一个任务的 `AbortController`；任一轨抛出非取消异常时立即 `controller.abort()` 唤醒并终止另一轨，统一落入失败或暂停态，已原子写入磁盘的单页正文与单段音频保留，未完成临时文件清理。
- **[Risk] 前台播放与后台预缓存同时请求 Layout Agent** → **Mitigation**：`LayoutAgent` 已有 `this.tail` 串行与同页去重缓存；可为 `LayoutAgent.format` 增加可选 `priority` 队列，使前台翻页排版同样优先于后台预缓存排版。
