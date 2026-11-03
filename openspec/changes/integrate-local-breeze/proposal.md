## Why

本机已独立验证 Breeze 4bit，但设置仍禁用，无法用于整页朗读。用户明确要求接入，并优先低内存、接受等待。

## What Changes

- 启用本地 Breeze 选项、资源目录及就绪检查，保留已有 302 模型、音色及加密密钥。
- 单一受控 Python 子进程离线加载 4bit，正文经 stdin 传入，逐块写临时 WAV，完成后发布；串行生成、缓存复用、取消和空闲自动退出。
- 将本地音频接入现有播放、暂停继续、停止、语速与滚动缓存；提供有界分段及明确加载状态。
- 安装包仅包含桥接脚本，权重和隔离环境留在本地资源目录。

## Capabilities

### New Capabilities
- `local-breeze-speech`: 本地模型配置、低内存生命周期、音频与错误处理，以及引擎隔离。

### Modified Capabilities
无；已有未归档变更中“Breeze 待接入”为历史验证状态，文档更新为本轮结果。

## Impact

影响语音设置、SpeechSession、AudioCache、受限宿主及 probe，新增 Node/Python 桥接及测试；复用已安装的 MLX/Python/4bit 资源，不自动下载或新增常驻服务。
