# 微信读书桌面朗读器

目标：登录微信读书后，在电脑连续朗读账号可访问的书籍，读完自动翻页、跨章续读，并保存听读位置。

当前阶段：OpenSpec 已进入实施，已提供本地浏览器验证探针；桌面应用尚未实现。公开资料调研不等于登录验证成功。

## 开始开发

在本目录打开 Codex，使用 `/opsx:apply desktop-read-aloud-mvp`，从真实页面可行性验证开始。若命令尚未加载，重启会话或直接要求按 tasks.md 执行。

- [提案](openspec/changes/desktop-read-aloud-mvp/proposal.md)
- [设计](openspec/changes/desktop-read-aloud-mvp/design.md)
- [任务](openspec/changes/desktop-read-aloud-mvp/tasks.md)
- [需求规格](openspec/changes/desktop-read-aloud-mvp/specs/)

校验：`openspec validate desktop-read-aloud-mvp --strict`

初期目标为 Windows/macOS 桌面；当前环境可先验证 macOS。Windows 必须在真实 Windows 环境单独验收。
全书获取列为后续研究，不作为首版成功前提。

## 试用验证探针

按 [加载说明](docs/probe-guide.md) 在 Chrome/Edge 加载 extension/。可检查正文、试听声音与尝试朗读；自动翻页默认关闭。真实账号及页面适配仍待验收。

[可行性状态与测试范围](docs/feasibility-status.md)
