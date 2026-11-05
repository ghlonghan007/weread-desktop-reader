# 微信读书桌面朗读器

在电脑上登录微信读书，朗读账号可访问的书籍，读完自动翻页续读。

当前 Mac 0.0.11 提供 Electron 桌面版：点击朗读后自动识别、整理、播放，无需人工核对。正文支持独立缩放（50%–150%，可恢复 100%），正文 Agent 支持自定义 OpenAI 兼容 Base URL、模型和独立密钥；未启用时本地自动排版。语音支持系统声音、302 豆包/Gemini 3.8 Flash TTS 与本地 Breeze 4bit。支持首轮先缓存后5页、立即播放和真实缓存进度；相同书页复用已排版文字及磁盘音频。新增本页音频进度条、时间显示和已缓存位置拖动。Breeze 每段生成后退出模型进程；已安装的环境和权重留在本机资源目录。跨章、长期连读和进度恢复仍未全部验收。

## 使用桌面版

[桌面版说明](docs/desktop-guide.md)：解压 macOS Apple 芯片包后双击 WereadReaderPreview.app，从本机最近记录或官方书架打开书，点击底部“朗读本页”，自动识别、整理和播放。

[302 语音设置与缓存说明](docs/302-voice-guide.md)：顶部“语音设置”选择模型预设、填写新密钥并保存；留空保留已有密钥。

[Gemini 与 Breeze 本机实测](docs/voice-trials-2026-10-30.md)：试听、耗时、内存口径及本地试跑方法。

[正文 Agent 配置说明](docs/layout-agent-guide.md)：自定义 Base URL、模型和独立密钥，支持本机免密服务。

[正文缩放与真实 Agent 验证](docs/reader-density-2026-11-03.md)：100% / 80% OCR 对比、快捷键和当前限制。

[本地 Breeze 使用说明](docs/local-breeze-guide.md)：资源检查、本地试听、分段生成和自动释放内存。

[预缓存修复与实测](docs/prefetch-fix-2026-11-05.md)：首次准备1–6页、第4页补至10页、缓存命中与等待的区别。

[本页播放器进度条](docs/playback-progress-2026-11-05.md)：显示真实时间，拖动已缓存位置，暂停回听及验证范围。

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

当前新增 `add-page-playback-progress`：本页音频时间轴与缓存拖动。

当前变更：`integrate-local-breeze`（本地语音接入）；`improve-reader-density`（正文缩放及实际 Agent 验证）；`add-configurable-layout-agent`（自动排版及一键朗读）已完成；浅色界面变更为 `apply-light-reader-interface`。302 与缓存变更为 `add-low-memory-audio-cache`：本轮实际十页读取及 Breeze 补至第10页、缓存复用已通过；真实账号权限边界、长期跨章及同口径内存验收仍保留待办。

- [提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [设计](openspec/changes/desktop-read-aloud-mvp/design.md)
- [任务](openspec/changes/desktop-read-aloud-mvp/tasks.md)
- [可行性及验证范围](docs/feasibility-status.md)
- [浏览器扩展说明](docs/probe-guide.md)

校验：`openspec validate desktop-read-aloud-mvp --strict`。
