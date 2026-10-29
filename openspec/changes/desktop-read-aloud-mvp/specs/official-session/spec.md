## ADDED Requirements

### Requirement: Official login
系统 SHALL 在官方微信读书页面完成登录，将会话仅保留在本机，不要求用户复制凭据。

#### Scenario: Login and reuse
- **WHEN** 用户完成官方扫码登录并重新打开应用
- **THEN** 系统复用仍有效的本机会话，且日志不包含 Cookie 或令牌。

### Requirement: Blocked access
系统 SHALL 在登录失效、验证码或无权限页面暂停听读，且不得自动购买。

#### Scenario: Access becomes unavailable
- **WHEN** 朗读过程中出现登录或付费提示
- **THEN** 系统取消当前队列并提示用户处理，用户主动继续前不再翻页。
