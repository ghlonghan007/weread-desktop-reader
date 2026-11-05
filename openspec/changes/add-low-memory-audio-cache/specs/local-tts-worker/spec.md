## ADDED Requirements

### Requirement: One synthesis request
系统 SHALL 按用户选择以 302 固定官方接口或已配置的本地 Breeze 串行合成短段，任何时刻最多一个合成作业在途；选择 302 时不加载本地模型，选择 Breeze 时每段完成后退出模型进程。

#### Scenario: Cache window ready
- **WHEN** 当前窗口音频已完成
- **THEN** 系统停止合成请求或本地模型进程，已完成的磁盘音频仍可播放；同一听读会话最多保留一个后台阅读器位置，停止、换书、排版或配置变化及退出时关闭，单独定位检查结束即关闭。

### Requirement: Private provider credentials
系统 MUST 仅在主进程使用 API Key，加密保存或从环境变量读取，不向微信读书网页、日志或 Git 暴露凭据。

#### Scenario: Voice request fails
- **WHEN** 密钥、余额、模型权限或网络错误阻止合成
- **THEN** 系统显示可理解的错误且不自动重试计费请求，不将 HTTP 成功但非音频的响应视为可用声音。
