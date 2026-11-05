## ADDED Requirements

### Requirement: Read ahead without moving playback
系统 SHALL 将后台页读取与当前播放位置分离，预取只覆盖当前账号可阅读的同一本书内容。

#### Scenario: Preview reaches access boundary
- **WHEN** 后台读取遇到无权限章节、登录失效或验证页面
- **THEN** 系统停止预取并提示，当前已缓存可读音频按用户操作播放，不自动购买或绕过权限。

### Requirement: Audio drain determines progress
系统 MUST 在当前页音频实际播放完后才推进播放页，下一页尚未准备好时展示缓冲状态。

#### Scenario: Synthesis slower than playback
- **WHEN** 当前页播放完而后续音频仍在生成
- **THEN** 系统停留于明确的缓冲状态，不跳读、不假报完成，也不将合成结束事件误认为音频已播完。

### Requirement: Refill continues from known position
系统 SHALL 从已知末页继续下一批读取，复用同一会话的后台阅读位置，前台自动翻页的程序滚动不能取消预取。

#### Scenario: Page four extends target
- **WHEN** 播放进入第4页而后台已读至第6页
- **THEN** 系统从第6页继续读第7–10页；真实用户跳转、缩放或停止后取消旧窗口。

### Requirement: Formatting failure preserves ordered text
系统 SHALL 在单页 Agent 网络或计划校验失败时保留原始顺序做本地排版并标记，不自动重试请求。

#### Scenario: Invalid model paragraph plan
- **WHEN** 阅读中的模型计划没有通过完整性检查
- **THEN** 系统不采用该计划的改写内容，使用本地有序正文继续准备；取消不得触发降级，独立设置测试仍报告严格错误。
