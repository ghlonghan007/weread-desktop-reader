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
