# 微信读书桌面朗读器

在电脑上登录微信读书，朗读账号可访问的书籍，读完自动翻页续读。

当前 Mac 0.0.15 开发版提供浅色简洁听书界面：书架分为“最近阅读”和“已缓存”，提供粘贴书籍链接、打开官方书架与缓存任务入口，点击书籍可进入书籍详情查看目录、添加后台预缓存或安全清理本机缓存。打开书后点击“朗读”，自动识别、排版、播放与翻页，播放中保持极简（仅呈现同步正文、暂停悬浮按钮、本页时间轴与滚动窗口缓存状态），暂停后展开控制与设置，停止或点击顶部“书籍详情”后解锁。

新增能力覆盖：本地 Breeze（21 款声音预设）、系统语音在暂停态直接快捷切换音色并保持暂停；三档朗读字号偏好持久化；手动滚动浏览保护与“回到当前朗读”；官方目录只读层级展示、本地历史目录快照恢复与已缓存章节精确链接直达；设置三分区（声音、正文整理、缓存与其他）与正文 Agent 自动降级提示。当前按真实合成段落同步，不虚构未确认的进度与跳转。

语音支持系统声音、302 豆包/Gemini、Breeze 官方云端 API，以及本地 Breeze 4bit。Breeze云端使用独立加密密钥和固定voice_id；本地提供21款声音风格（含“素心雅韵”），按需建立固定参考音频，跨段复用；连续合成共用一个模型进程，空闲 15 秒后退出。正文 Agent 支持自定义 OpenAI 兼容 Base URL、模型和独立密钥。界面显示真实已读取页、音频完成页/段和本页进度；本地合成慢于播放时仍会等待，不能承诺无缝或长时间连读。

## 使用桌面版

[桌面版说明](docs/desktop-guide.md)：解压 macOS Apple 芯片包后双击 WereadReaderPreview.app，从本机最近记录或官方书架打开书，点击底部“朗读本页”，自动识别、整理和播放。

[302 语音设置与缓存说明](docs/302-voice-guide.md)：顶部“语音设置”选择模型预设、填写新密钥并保存；留空保留已有密钥。

[Gemini 与 Breeze 本机实测](docs/voice-trials-2026-10-30.md)：试听、耗时、内存口径及本地试跑方法。

[正文 Agent 配置说明](docs/layout-agent-guide.md)：自定义 Base URL、模型和独立密钥，支持本机免密服务。

[正文缩放与真实 Agent 验证](docs/reader-density-2026-11-03.md)：100% / 80% OCR 对比、快捷键和当前限制。

[本地 Breeze 使用说明](docs/local-breeze-guide.md)：资源检查、本地试听、分段生成和自动释放内存。

[预缓存修复与实测](docs/prefetch-fix-2026-11-05.md)：首次准备1–6页、第4页补至10页、缓存命中与等待的区别。

[本页播放器进度条](docs/playback-progress-2026-11-05.md)：显示真实时间，拖动已缓存位置，暂停回听及验证范围。

[Breeze 21个声音预设](docs/breeze-voices-2026-11-06.md)：完整目录、选择试听和声音设计边界。

[Breeze 云端 API](docs/breeze-api-guide.md)：独立密钥、固定音色、连接检查与试听。

[一键听读与本轮验证](docs/continuous-reading-2026-11-06.md)：50%锁定、跨段参考、默认后台缓存及真实验证范围。

[歌词播放器说明与验证](docs/lyrics-player-validation-2026-11-11.md)：文字对应音频、跳播、滚动跟随和实际验证边界。

[手机局域网收听](docs/lan-phone-listening.md)：菜单「阅读 → 手机局域网收听…」开启，手机扫码配对后实时收听当前朗读，可播放/暂停、切章和调语速；只在局域网内存中转当前段音频。

## 开发

```sh
npm ci
npm start
```

- `npm test`：核心与集成测试（合成 DOM / 模拟语音接口，含本机 Vision）。
- `npm run check`：源码语法检查。
- `npm run test:coverage`：核心、适配器及导航规则覆盖率。
- `npm run smoke:desktop`：只加载本地文件的启动检查，不读取账号或书页。
- `npm run package`：构建当前平台的本地验证包。

## OpenSpec

当前变更：`add-simple-listening-interface`（浅色简洁听书界面、书架与详情管理、本地/云端暂停切音、按书/章清理与目录快照）；此前 `fix-continuous-breeze-reading`、`add-breeze-voice-presets`、`add-page-playback-progress`、`integrate-local-breeze`、`improve-reader-density`、`add-configurable-layout-agent`、`apply-light-reader-interface` 与 `add-low-memory-audio-cache` 均已合并，实际验证边界及未完成账号验收项详见 `design-qa.md`。

- [简洁听书界面提案](openspec/changes/add-simple-listening-interface/proposal.md)
- [简洁听书界面设计](openspec/changes/add-simple-listening-interface/design.md)
- [简洁听书界面任务](openspec/changes/add-simple-listening-interface/tasks.md)
- [桌面朗读 MVP 提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [可行性及验证范围](docs/feasibility-status.md)
- [浏览器扩展说明](docs/probe-guide.md)

校验：`openspec validate add-simple-listening-interface --strict`。
