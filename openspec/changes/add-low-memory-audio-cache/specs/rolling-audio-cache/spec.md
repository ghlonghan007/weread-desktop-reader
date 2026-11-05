## ADDED Requirements

### Requirement: Rolling window refill
系统 SHALL 在播放第一页时准备后续第 2–6 页，并在进入第 4 页时补齐第 5–10 页且复用已有缓存。

#### Scenario: Overlapping refill
- **WHEN** 第 4 页开始播放且第 5、6 页已有相同配置的完整音频
- **THEN** 系统只新增第 7–10 页作业，不重复合成第 5、6 页。

### Requirement: Bounded disk cache
系统 SHALL 将完整音频保存在私有临时目录，内存仅保留当前有界播放缓冲，并清理窗口外缓存。

#### Scenario: Disk limit reached
- **WHEN** 缓存接近配置的字节上限
- **THEN** 系统优先清理已播放且不在保留窗口的音频，无法释放时暂停预取，不无限增长。

### Requirement: Cache identity and invalidation
系统 MUST 以书籍、内容位置/指纹及完整语音配置识别缓存，取消任务不得发布旧结果。

#### Scenario: Voice or layout changes
- **WHEN** 用户修改音色或排版，使当前缓存键不再匹配
- **THEN** 系统取消旧生成任务，保留当前用户位置并重新准备对应缓存。

### Requirement: Prepared page reuse
系统 MUST 在前台原始正文与已准备页通过保守的有序匹配后，复用该页的已校验排版及语音缓存，不重复调用 Agent 或 TTS。

#### Scenario: OCR punctuation differs
- **WHEN** 完整正文仅有普通标点或空白差异，且数字标点及正文汉字顺序一致
- **THEN** 系统可以复用预取结果，前台仍核验当前画面；正文或数字含义不同不得视为命中。

### Requirement: Optional initial buffering
系统 SHALL 默认先准备当前页及后5页完整音频，允许提前播放并显示真实完成页数。

#### Scenario: Play before buffer completes
- **WHEN** 用户点击立即播放
- **THEN** 系统释放开播等待并继续后台准备；停止时取消等待和旧作业，不能晚到后自动开播。
