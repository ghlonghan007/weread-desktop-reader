## ADDED Requirements

### Requirement: Twenty voice designs
系统 SHALL 提供恰好20个稳定ID的本地Breeze声音预设，每项具有中文名称、描述、提示及固定种子，包含原声。

#### Scenario: Choose a preset
- **WHEN** 用户打开本地Breeze声音设置
- **THEN** 可以看到20项名称和所选描述，保存或试听使用所选预设，不下载另一套模型。

### Requirement: Independent persistent selection
系统 MUST 独立保存Breeze预设，校验目录ID，不覆盖302声音或凭据。

#### Scenario: Existing installation
- **WHEN** 旧配置只有资源目录而无预设ID
- **THEN** 保留原目录并采用与旧提示和seed42相同的原声。

#### Scenario: Invalid selection
- **WHEN** 提交不存在的预设ID
- **THEN** 拒绝保存，不部分覆盖有效配置或发起生成。

### Requirement: Voice identity follows synthesis
系统 SHALL 将所选预设提示和种子传给有界本地worker，缓存身份随声音参数变化。

#### Scenario: Switch during playback
- **WHEN** 用户保存另一预设
- **THEN** 取消旧作业、清理旧声音缓存，下一次试听和朗读采用同一新预设；旧回调不得播放。

### Requirement: Honest style labels
系统 MUST 说明预设是声音设计风格，不保证固定声纹或跨段完全一致。

#### Scenario: Preset catalog delivered
- **WHEN** 展示或交付20项预设
- **THEN** 区分参数验证、抽样音频和逐项听感验收，不将未经试听的样本宣称为稳定音色库。
