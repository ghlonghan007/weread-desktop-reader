## Why

播放器只有段号，无法知道本页已播时间或回听。用户已选择本页总进度、时间显示及拖动已缓存部分。

## What Changes

- 本页时间轴、已播/总时长和已缓存范围，暂停保留位置，翻页重置。
- 支持段内及跨已缓存段拖动，直接播放已生成音频，保留后台预缓存。
- 只采用音频元数据及实际播放事件；总时长未知时明确提示。
- 使用受限 IPC、页面身份和播放序号拦截旧回调与过期拖动。

## Capabilities

### New Capabilities

- `page-playback-progress`: 本页音频时间轴、拖动和生命周期。

### Modified Capabilities

无；原预缓存窗口规则保留。

## Impact

涉及缓存音频元数据、SpeechSession、AudioPlayer、隔离 probe 与本地播放台。引入 music-metadata 解析 WAV/MP3 时长，不解码多页音频、不发送新网络请求。系统语音不能提供可靠总时长，明确提示其不支持音频时间轴。
