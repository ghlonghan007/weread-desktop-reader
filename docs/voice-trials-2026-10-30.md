# 语音实测：Gemini 3.8 与本地 Breeze-TTS-2

环境：Apple M4、24 GiB 统一内存、macOS 15.5，2026-10-30。各引擎使用相同自编中文短句，未使用书籍正文；只有短句测试，不能推断整页或整本的长期表现。

## 结果

| 项目 | 302 Gemini 3.8 Flash TTS / Kore | 本地 Breeze-TTS-2 / MLX 4bit |
| --- | --- | --- |
| 是否生成真实音频 | 是，返回模型名与请求一致 | 是，离线生成 |
| 音频长度 | 9.56 秒 | 两次均 8.48 秒 |
| 合成耗时 | 8.39 秒，含 API 往返 | 10.14 / 13.21 秒，不含加载与预热 |
| 首段 PCM | 本次未测服务端流式首包 | 2.41 / 3.57 秒，不含加载与预热 |
| 模型加载 / 预热 | 本机无需加载 | 加载 5.35–5.92 秒，预热 2.44–2.52 秒 |
| 本地模型内存 | 无本地神经模型 | 系统进程 footprint 峰值约 3.85 GiB（第二次） |
| 文件 | `gemini-3.8-flash-tts-sample.wav` | `breeze-tts-2-sample.wav` |

音频在项目父目录 `outputs` 下，均为 24 kHz、单声道、16-bit PCM WAV。另保留 `302-voice-sample.mp3` 豆包试听，7.968 秒。

Gemini 已在打包应用内实际试听，界面显示“试听播放完成”，设置已保存为 302 / `gemini-3.8-flash-tts` / `Kore`；未重新输入或回显密钥。Breeze 目前是独立离线试跑，尚未作为应用引擎提供。

Breeze 两次合成的 RTF 为 1.20 / 1.56，即生成 1 秒声音需要约 1.2–1.6 秒。第二次测试同时开着阅读器，速度不能当作隔离环境基准。用户接受等待时，可先生成到磁盘再播放；有限预取能延后等待，不能保证长时间连续播放永远不缺缓存。

## Breeze 内存口径

使用用户提供的 [Mac 流式实现](https://github.com/xzf-thu/BreezeTTS2_Mac_Streaming)，`cached` depth、每块 2 帧、CFG 1，一次只加载一个模型，逐块写 WAV。模型为 [Breeze-TTS-2-mlx-4bit](https://huggingface.co/mlx-community/Breeze-TTS-2-mlx-4bit)，固定 revision `3a06d26b172ea4ae1da2f42d708383e9c79d5526`；权重文件合计约 3.01 GB。

- 第二次 `/usr/bin/time -l` 的 `peak memory footprint`：4,138,093,760 字节，约 **3.85 GiB**。
- MLX 峰值分配：3,312.2 MiB，约 **3.23 GiB**。
- `ru_maxrss`：第一次 838.0 MiB、第二次 862.3 MiB。

这些口径不同且可能重叠，不能相加，也不能只用 RSS 宣称模型总共占 838 MiB。两次测试都以独立子进程结束，当前没有 Breeze 模型进程常驻。尚未测量按多页生成、缓存后卸载及长时间运行的内存变化。

## 在这台电脑复跑

本次环境和权重放在项目忽略目录 `work/`，不改全局 Python，不进入应用安装包或 Git。使用 Python 3.12.9、`mlx-audio==0.5.1`、`mlx==0.32.2`。

在项目根目录执行（环境和模型已在本机准备好）：

```sh
/usr/bin/time -l env HF_HUB_OFFLINE=1 work/breeze-env/bin/python -u work/probe-breeze-speech.py
```

该脚本仅生成固定的自编短句，不读取书籍、不播放；按 PCM 块写入临时 WAV，结束后原子改名。只输出不含正文的计时与内存指标，完整指标在 `work/breeze-memory-report.json`，模型及脚本位于 `work/models/`、`work/breeze-review/`。不要同时启动多个模型进程。

本轮完成的是本地独立试跑。应用设置仍只有系统语音和 302；尚未接入 Breeze 的队列、取消、音色保持及自动退出流程。若继续接入，可采用一个短时子进程串行生成一批短段、音频落盘、批次结束退出的方式，避免整本 PCM 或多个模型同时驻留。

Gemini 接口依据：[302 文档](https://doc.302.ai/524418701e0)、[Google 语音生成说明](https://ai.google.dev/gemini-api/docs/generate-content/speech-generation)。

## 2026-11-03 更新

0.0.9 已完成应用内本地 Breeze 接入，上文独立试跑口径保留为历史记录。新后端按段生成后退出模型，不再是禁用卡片；使用及本轮结果见 [本地说明](local-breeze-guide.md)。
