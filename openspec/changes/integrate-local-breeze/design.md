## Context

0.0.8 已有统一磁盘缓存、AudioPlayer、原文锚点及 Agent。已有 work 资源目录包含 breeze-env、breeze-review、models/Breeze-TTS-2-mlx-4bit，独立短句 footprint 峰值约 3.85 GiB。用户本轮要求直接接入，沿用低内存、可等待和 OpenSpec 偏好。

## Goals / Non-Goals

完成设置、离线分段合成、现有整页播放链路、取消及进程释放；不引入 HTTP 服务、自动下载、音色克隆、模型权重打包，也不宣称修复真实后台页锚点。

## Decisions

- 相比常驻 HTTP 服务或保持模型热加载，选择每段一个短时子进程：加载成本较高，但完成、失败、停止及退出后模型立即释放。所有生成串行等待子进程 close，避免新旧模型同时占用内存。
- Breeze 最多 120 Unicode 字符一段，沿用句末切分与拼接；前台与宿主共用分段函数。固定 seed、instruct、4bit 和 cached depth；输出完整、有界 WAV 后才缓存，播音语速仍由播放器处理。
- Node 只运行受控资源目录内固定路径的 Python 和已核验 SHA256 的流式模块；主程序自有 Python 桥接脚本放 Resources。正文走 stdin JSON，不进 argv、stdout、日志或文本文件；stdout 仅指标，stderr 丢弃，音频经私有临时目录写入。
- 不启动监听端口。强制 Hugging Face 离线、遥测关闭。受信本地设置才能配置资源目录，官方页面仅得到选定引擎状态；独立 Agent 的云端选择仍由其设置决定。
- SpeechSession 接受 302/Breeze 两种缓存音频引擎，缓存键包含 engine，Breeze 使用固定本地模型/音色标识；切换保留 302 云端字段与加密密钥。
- 取消采用 SIGTERM，短暂宽限后 SIGKILL；等待 close 后清理临时文件；超时、截断、非 WAV、过大、异常退出均拒绝并使用固定错误信息。

## Risks / Trade-offs

- 每段重复加载耗时 → 用户接受速度，优先不常驻；显示本地准备状态，暂停不冒充停止。
- MLX 内存不等于 RSS → 实机记录 footprint/MLX/RSS 各自口径；不承诺低于已有约 3.85 GiB 峰值。
- 本地依赖失效 → 设置可检查就绪，明确错误，不切换云端；资源不进包。
- 多页定位仍可能不一致 → 继续安全停止后台，当前页可播放。

## Migration Plan

语音 engine 新增 breeze，云端字段保留；本地资源目录独立配置文件。备份 0.0.8，交付 0.0.9；回退可重新选 302，不删除密钥。

## Open Questions

需要实测整页多段、取消后释放、实际峰值与打包启动，不把模拟通过当作模型成功。
