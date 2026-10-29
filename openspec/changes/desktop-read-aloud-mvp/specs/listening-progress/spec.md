## ADDED Requirements

### Requirement: Persistent position
系统 SHALL 在本机保存书籍、章节、最后完整句子位置及偏好，不仅依赖页码。

#### Scenario: Restart
- **WHEN** 用户重启并打开同一本书
- **THEN** 系统匹配上次位置并等待用户开始播放。

### Requirement: Unmatched position
系统 SHALL 在定位失败时提示重新选定位置。

#### Scenario: Layout changes
- **WHEN** 字号或内容变化导致位置无法可靠匹配
- **THEN** 系统不猜测跳过正文，提示用户选择起点。

### Requirement: Background playback
系统 SHALL 在应用最小化且操作系统未休眠时保持播放和自动翻页。

#### Scenario: Minimized listening
- **WHEN** 连续听读期间最小化窗口 10 分钟
- **THEN** 系统持续推进正文，不因窗口隐藏暂停且不重复朗读。
