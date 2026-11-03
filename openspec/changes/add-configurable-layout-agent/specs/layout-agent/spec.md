## ADDED Requirements
### Requirement: Automatic reading preparation
桌面应用 SHALL 在点击朗读后自动识别和整理，不依赖人工确认。
#### Scenario: Start from an unprepared page
- **WHEN** 当前官方书页可读取且用户点击朗读
- **THEN** 应用依次识别、整理和播放，预览为可选操作。
#### Scenario: Invalid or stale input
- **WHEN** 整理失败、页面变化或用户停止
- **THEN** 应用停止准备及播放，不接受旧作业的延迟结果。
### Requirement: Configurable independent agent
正文 agent SHALL 使用用户保存的 OpenAI 兼容 Base URL、模型及独立加密密钥。
#### Scenario: Configure endpoint
- **WHEN** 用户保存 HTTPS 服务或本机 HTTP 回环服务
- **THEN** 系统请求对应 chat/completions 地址，不自动转发 302 语音密钥，不跟随重定向。
#### Scenario: Change credential destination
- **WHEN** 已保存 agent 密钥且服务地址发生变化
- **THEN** 用户必须重新提供密钥或先清除旧密钥，旧密钥不会自动发送到新地址。
### Requirement: Source preserving reconstruction
系统 SHALL 从原识别行重建排版，不使用模型自由生成的正文。
#### Scenario: Valid plan
- **WHEN** 模型返回完整、有序、无重复的行号分组和空白连接符
- **THEN** 系统拼接段落，所有正文字符来自原输入；只允许省略明确标记的导航或页眉。
#### Scenario: Invalid plan
- **WHEN** 模型遗漏正文、重复、乱序、增写、截断或返回非法 JSON
- **THEN** 不播放该结果，显示可重试错误且不自动重复计费请求。
### Requirement: Consistent foreground and background
系统 SHALL 用原始文字匹配页面，用整理文字生成音频。
#### Scenario: Prefetch with agent enabled
- **WHEN** 后台获取稳定的新页
- **THEN** 与前台使用同一整理器及有界缓存，相同输入和配置复用整理结果。
#### Scenario: Free positioning check
- **WHEN** 用户点击检查预取
- **THEN** 不调用正文 agent 或语音合成接口。
