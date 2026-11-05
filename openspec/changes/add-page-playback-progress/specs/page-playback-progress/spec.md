## ADDED Requirements

### Requirement: Actual page audio timeline
系统 SHALL 使用已生成音频的真实时长显示本页已播和总时间，不按正文长度伪造总时长。

#### Scenario: Page audio incomplete
- **WHEN** 只有本页部分音频时长已知
- **THEN** 显示总时长待生成及实际可用的连续缓存范围，仅该范围可拖动。

#### Scenario: Complete cached page
- **WHEN** 本页所有音频已缓存且时长已知
- **THEN** 时间轴覆盖整页，跨段播放保持累计媒体时间，倍速不改变音频总时长。

### Requirement: Seek uses existing audio
系统 MUST 只允许当前页面在已缓存且时长已知的位置跳转，不重新合成音频或清空预缓存。

#### Scenario: Seek while paused
- **WHEN** 用户暂停后拖到另一个已缓存段的中间
- **THEN** 保持暂停及目标时间，继续时从目标播放，旧完成事件不得推进段号或翻页。

#### Scenario: Invalid or stale seek
- **WHEN** 拖动请求属于旧页、超出缓存、数值非法或页面已变化
- **THEN** 拒绝请求且不播放旧页，不加载任意文件或发起合成。

### Requirement: Progress lifecycle and trust
系统 SHALL 只接收当前本地音频实例的有限时间数据，停止/换页/缩放后清理旧进度。

#### Scenario: Late audio event
- **WHEN** 已替换的 Audio 发出旧进度或结束事件
- **THEN** 不更新当前时间轴，不触发自动翻页。

#### Scenario: System speech backend
- **WHEN** 用户选择不提供可靠媒体时长的系统语音
- **THEN** 禁用音频拖动并明确说明，不展示伪造总秒数。
