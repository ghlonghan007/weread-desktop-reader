## ADDED Requirements

### Requirement: Asynchronous text-formatting and speech-synthesis pipeline
系统在执行书本预缓存任务时，SHALL 将「页面文字抓取与整理（OCR/DOM 提取 + 本地或 Agent 排版）」与「语音分段合成落盘」作为两个异步并发轨道运行；只要任意一页完成文字整理，系统 MUST 立即将其切分后的语音段推入合成队列开始生成，而无需等待整个章节或全部目标页抓取完毕。

#### Scenario: First page starts speech synthesis while subsequent pages are still formatting
- **WHEN** 用户启动包含多页的书本预缓存任务，且第 1 页已完成文字提取与排版，第 2 页仍在提取或等待正文 Agent 响应
- **THEN** 系统立即开始合成第 1 页的语音段并并行继续提取与整理第 2 页文字，界面同时反映已整理页数与已合成语音段数。

#### Scenario: Text extraction hits permission boundary after partial pages queued
- **WHEN** 预缓存任务已整理前若干页并正在合成语音，后续页遇到未登录、验证码或付费阻断
- **THEN** 系统停止后续页抓取并将任务标记为失败及说明原因，不自动购买或重试计费请求；此前已原子落盘的正文页与音频段保持有效可复用。

### Requirement: Concurrent precache during active playback with playback priority
系统 SHALL 允许用户在朗读播放进行中随时开启、恢复、暂停或取消书本预缓存任务，且 MUST 通过统一的优先级合成调度器保证前台朗读高于后台预缓存，任何时刻全局最多只有一个语音合成请求在途。

#### Scenario: User starts book precache while listening
- **WHEN** 前台正在朗读某书页（页面处于锁定听书态），用户在播放台点击「缓存本章」或在「预缓存 · 下载器」中加入/恢复任务
- **THEN** 后台预缓存使用独立的隐藏阅读器池运行，不打断当前音频播放、不解除前台锁页，也不移动前台书页位置。

#### Scenario: Playback segment preempts queued precache segments
- **WHEN** 后台预缓存队列中有多个待合成语音段，同时前台朗读会话请求合成当前页或跳播目标段
- **THEN** 调度器 MUST 将前台朗读请求排在所有未开始的后台预缓存段之前优先执行，且不会同时并发启动第二个本地 Breeze 进程或第二个云端合成请求。

#### Scenario: Single-flight deduplication across playback and precache
- **WHEN** 前台朗读与后台书本预缓存请求相同缓存键（同一书、同段文本、同引擎与音色）的语音段
- **THEN** 系统 MUST 复用同一个在途合成作业或已落盘音频，绝不重复合成或重复扣费。
