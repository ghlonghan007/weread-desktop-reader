## ADDED Requirements
### Requirement: Independent Agent test lifetime
排版设置测试 SHALL 不被书页对配置通知的普通取消误杀。
#### Scenario: Save and test while a book is open
- **WHEN** 用户保存 Agent 并立即测试，书页收到通知后取消旧阅读作业
- **THEN** 设置测试继续完成；停止的阅读作业不能恢复。
### Requirement: Isolated persisted reader zoom
系统 SHALL 提供只作用于官方阅读视图的有界缩放，并保存用户比例。
#### Scenario: Change reader scale
- **WHEN** 用户用正文缩放按钮或快捷键改变比例
- **THEN** 正文按新比例排版，本地控件保持尺寸，旧正文/音频/预取和预览失效。
#### Scenario: Restart or reset
- **WHEN** 重启应用或选择恢复 100%
- **THEN** 分别应用保存的合法比例或恢复默认，旧偏好数据按 100% 迁移。
### Requirement: Correct OCR coordinates at zoom
前后台 OCR SHALL 按真实缩放把 CSS 坐标转换为视图坐标。
#### Scenario: Capture a scaled page
- **WHEN** 正文比例非 100%
- **THEN** 裁剪矩形先乘实际比例再按视图边界裁剪，识别范围不混入控制台。
