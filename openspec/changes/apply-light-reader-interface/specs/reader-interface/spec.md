## ADDED Requirements
### Requirement: Truthful light desktop interface
桌面应用 SHALL 使用用户选择的浅色界面，显示实际状态而非静态示例数据。
#### Scenario: Open local library
- **WHEN** 用户打开主窗口
- **THEN** 系统只显示本机实际记录的最近书籍；没有记录时显示进入官方书架的空状态，不假称已登录、已同步、可读或有某个阅读百分比。
### Requirement: Protected transport controls
本地底部控制 SHALL 只通过受限主框架 IPC 操作隔离阅读面板。
#### Scenario: Confirm and play a page
- **WHEN** 识别已完成但用户尚未核对
- **THEN** 朗读入口不可用，预览可展开；确认后才允许播放，暂停与继续按状态切换。
#### Scenario: Page changes
- **WHEN** 手动翻页、缩放、正文或声音改变
- **THEN** 系统清除旧确认和预览，不允许旧页的确认命令恢复播放。
### Requirement: Accurate voice settings
语音设置 SHALL 保留加密密钥边界，展示实际配置、缓存与后端可用性。
#### Scenario: Save a voice preset
- **WHEN** 用户选择 Gemini 或豆包并保存
- **THEN** 系统使用配对的实际模型/音色，空密钥保留原值，不回显已保存密钥。
#### Scenario: Missing key or unintegrated engine
- **WHEN** 没有 302 密钥或用户查看尚未接入的 Breeze
- **THEN** 系统明确显示限制，不发送计费试听或假装本地引擎已可用于整页朗读。
