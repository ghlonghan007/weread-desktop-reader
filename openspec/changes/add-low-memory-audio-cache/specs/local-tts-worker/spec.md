## ADDED Requirements

### Requirement: One loaded backend
系统 SHALL 在独立进程串行合成短段，任何时刻最多加载一个本地 TTS 后端。

#### Scenario: Idle model release
- **WHEN** 缓存窗口已补齐且 worker 超过空闲卸载时间
- **THEN** 系统退出该 worker 释放模型，已完成的磁盘音频仍可播放。

### Requirement: Measured memory selection
系统 MUST 使用本机实际内存测量选择后端，不将权重大小或激活参数量当作运行占用。

#### Scenario: Candidate is incompatible
- **WHEN** 某候选模型在当前 Mac 的短段推理兼容性测试失败
- **THEN** 系统保留可用语音路径并记录兼容性结果，不将该后端标记为可用。
