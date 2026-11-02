# 微信读书桌面朗读器

在电脑上登录微信读书，朗读账号可访问的书籍，读完自动翻页续读。

当前已实现 Electron 桌面验证版与 Chrome/Edge 验证扩展。Mac 0.0.6 使用浅色主窗口、底部播放控制和独立正文核对窗口，保留画布书页的本机 OCR，支持本机 OCR、系统语音、302 豆包和 Gemini 3.8 Flash TTS，以及加密密钥设置和滚动磁盘音频缓存。豆包与 Gemini 已生成真实试听音频；Breeze-TTS-2 已在本机独立试跑，尚未接入应用的引擎选项。后台取页与跨章验收仍待完成；未实现进度恢复或整本导出。

## 使用桌面版

[桌面版说明](docs/desktop-guide.md)：解压 macOS Apple 芯片包后双击 WereadReaderPreview.app，从本机最近记录或官方书架打开书，在底部检查本页、展开预览并核对后朗读。

[302 语音设置与缓存说明](docs/302-voice-guide.md)：顶部“语音设置”选择模型预设、填写新密钥并保存；留空保留已有密钥。

[Gemini 与 Breeze 本机实测](docs/voice-trials-2026-10-30.md)：试听、耗时、内存口径及本地试跑方法。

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

当前界面变更：`apply-light-reader-interface`。302 与缓存变更为 `add-low-memory-audio-cache`；真实后台多页、跨章和长期连读验收仍未全部完成。

- [提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [设计](openspec/changes/desktop-read-aloud-mvp/design.md)
- [任务](openspec/changes/desktop-read-aloud-mvp/tasks.md)
- [可行性及验证范围](docs/feasibility-status.md)
- [浏览器扩展说明](docs/probe-guide.md)

校验：`openspec validate desktop-read-aloud-mvp --strict`。
