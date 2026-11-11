# 微信读书桌面朗读器

在电脑上登录微信读书，朗读账号可访问的书籍，读完自动翻页续读。

当前 Mac 0.0.14 提供 Electron 桌面版：打开书后点击“朗读”，自动识别、排版、播放与翻页，后台同时准备后5页；已有缓存直接复用，默认不等六页全部合成。主按钮兼作暂停/继续，另有停止。书页默认50%，朗读时固定50%并锁住页面手动操作，停止或错误后解锁。

新增歌词式听书界面：本地 Breeze、Breeze API 和 302 朗读时显示同步正文，当前音频段落高亮并自动滚动；点击文字跳播，未生成段落优先排队。手动浏览时暂停跟随，可点击“回到当前朗读”。底部保留进度、暂停/继续和倍速；停止后恢复官方书页。当前按真实合成段落同步，不是逐字或逐句时间对齐。

语音支持系统声音、302 豆包/Gemini、Breeze 官方云端 API，以及本地 Breeze 4bit。Breeze云端使用独立加密密钥和固定voice_id；本地提供21款声音风格（含“素心雅韵”），按需建立固定参考音频，跨段复用，每段生成后退出模型进程。正文 Agent 支持自定义 OpenAI 兼容 Base URL、模型和独立密钥。界面显示真实已读取页、音频完成页/段和本页进度；本地合成慢于播放时仍会等待，不能承诺无缝或长时间连读。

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

当前新增 `fix-continuous-breeze-reading`：固定参考、默认50%锁定、一键听读、后台缓存和Breeze云端；`add-breeze-voice-presets`：原20款目录由本轮扩充为21款；`add-page-playback-progress`：本页音频时间轴与缓存拖动。

当前变更：`integrate-local-breeze`（本地语音接入）；`improve-reader-density`（正文缩放及实际 Agent 验证）；`add-configurable-layout-agent`（自动排版及一键朗读）已完成；浅色界面变更为 `apply-light-reader-interface`。302 与缓存变更为 `add-low-memory-audio-cache`：本轮实际十页读取及 Breeze 补至第10页、缓存复用已通过；真实账号权限边界、长期跨章及同口径内存验收仍保留待办。

- [提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [设计](openspec/changes/desktop-read-aloud-mvp/design.md)
- [任务](openspec/changes/desktop-read-aloud-mvp/tasks.md)
- [可行性及验证范围](docs/feasibility-status.md)
- [浏览器扩展说明](docs/probe-guide.md)

校验：`openspec validate desktop-read-aloud-mvp --strict`。
