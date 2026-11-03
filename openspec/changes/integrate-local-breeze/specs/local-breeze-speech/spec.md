## ADDED Requirements

### Requirement: Local engine selection and isolation
系统 SHALL 提供本地 Breeze 引擎并保留云端配置；仅可信设置能配置本地资源。
#### Scenario: Select local speech
- **WHEN** 用户选择已有就绪资源并保存 Breeze
- **THEN** 无需 API Key 即可试听及整页朗读，302 模型、音色和加密密钥保留，本地路径不传给官方网页。
#### Scenario: Runtime unavailable
- **WHEN** 资源缺失、不支持平台或流式模块不匹配
- **THEN** 显示明确错误，不自动下载、切换云端或运行任意页面指定的命令。

### Requirement: Bounded offline generation
系统 SHALL 串行离线生成不超过 120 字符的语音段，完整 WAV 才进入磁盘缓存，正文只通过 stdin 进入模型。
#### Scenario: Read a page
- **WHEN** 当前页开始朗读
- **THEN** 前台与宿主使用同一分段和引擎隔离缓存，按真实播放结束推进，暂停继续与语速继续工作。
#### Scenario: Failed generation
- **WHEN** 模型超时、达到 token 上限、异常退出或音频无效
- **THEN** 拒绝音频并清理临时文件，不发布截断内容或泄漏正文和底层日志。

### Requirement: Reclaim model process
系统 SHALL 在完成、取消、切换及退出后结束模型进程，且同时最多一个模型进程。
#### Scenario: Cancel during synthesis
- **WHEN** 用户停止或页面变化
- **THEN** 终止生成，迟到结果不可播放；新作业等待旧进程结束，临时文件清理。
#### Scenario: Playback uses cached audio
- **WHEN** 音频已生成且没有下一生成任务
- **THEN** 仅播放磁盘音频，不保留模型进程。
