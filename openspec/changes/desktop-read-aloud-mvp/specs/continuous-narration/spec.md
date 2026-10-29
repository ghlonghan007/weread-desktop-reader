## ADDED Requirements

### Requirement: Playback controls
系统 SHALL 提供开始、暂停、继续、停止、语速和可用声音选择。

#### Scenario: Pause and resume
- **WHEN** 用户暂停后再继续
- **THEN** 系统从暂停位置继续，不翻页且不同时播放两个队列。

### Requirement: Confirmed page turn
系统 SHALL 仅在当前播放任务最后一句正常结束后触发一次翻页，并等待新页面确认。

#### Scenario: Page completes
- **WHEN** 本页最后一句正常结束
- **THEN** 系统翻页一次，确认位置和内容后继续，章节结束时进入下一可读章节。

### Requirement: Stale callbacks
系统 MUST 忽略已取消播放任务的完成事件。

#### Scenario: Manual navigation
- **WHEN** 用户手动翻页后旧音频触发完成回调
- **THEN** 系统不再自动翻页，取消旧队列并在新页等待用户继续。

### Requirement: Timeout and end
系统 SHALL 区分加载超时与整书结束，禁止无限重试。

#### Scenario: Page fails to load
- **WHEN** 翻页后在配置超时内没有确认新页面
- **THEN** 系统最多重试一次，仍失败则暂停并显示重试操作。

### Requirement: End of book
系统 SHALL 在确认最后一页朗读完成且不存在后续可读页面时结束队列。

#### Scenario: Final page completes
- **WHEN** 适配器确认到达整书末尾且最后一句已播放完
- **THEN** 系统显示听读完成并保存进度，不继续翻页。
