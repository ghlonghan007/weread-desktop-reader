# 微信读书桌面朗读器

在电脑上登录微信读书，朗读账号可访问的书籍，读完自动翻页续读。

当前已实现 Electron 桌面验证版与 Chrome/Edge 验证扩展。Mac 0.0.2 已加入本机 OCR，并在目标书页验证两页识别与本页播放进度。真实账号登录、自动跨章及后台验收仍待完成；未实现进度恢复或整本导出。

## 使用桌面版

[桌面版说明](docs/desktop-guide.md)：解压 macOS Apple 芯片包后双击 WereadReaderPreview.app，在官方页面扫码，打开书页后检查右下角文字预览，再试听朗读。

## 开发

```sh
npm ci
npm start
```

- `npm test`：58 项核心与集成测试（合成 DOM / 模拟声音）。
- `npm run check`：源码语法检查。
- `npm run test:coverage`：核心、适配器及导航规则覆盖率。
- `npm run smoke:desktop`：只加载本地文件的启动检查，不读取账号或书页。
- `npm run package`：构建当前平台的本地验证包。

## OpenSpec

当前变更：desktop-read-aloud-mvp。继续开发使用 `/opsx:apply desktop-read-aloud-mvp`。

- [提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [设计](openspec/changes/desktop-read-aloud-mvp/design.md)
- [任务](openspec/changes/desktop-read-aloud-mvp/tasks.md)
- [可行性及验证范围](docs/feasibility-status.md)
- [浏览器扩展说明](docs/probe-guide.md)

校验：`openspec validate desktop-read-aloud-mvp --strict`。
