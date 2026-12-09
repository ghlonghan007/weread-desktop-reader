## ADDED Requirements

### Requirement: LAN-only paired listening service
桌面 SHALL 在用户开启后只在本机私有局域网地址提供手机收听服务，并显示访问地址、二维码和配对码。服务 MUST 拒绝未配对、非私有来源或 Host 不匹配的请求。

#### Scenario: Pair from QR code
- **WHEN** 手机打开二维码中的地址
- **THEN** 网页用其中的配对码换取会话，并显示当前书名、章节和播放状态

#### Scenario: Wrong code or foreign host
- **WHEN** 请求使用错误配对码、缺少会话或使用其他 Host
- **THEN** 服务拒绝读取状态、音频或控制；同一来源多次输错后暂时锁定

#### Scenario: Stop the service
- **WHEN** 用户关闭局域网收听或退出应用
- **THEN** 监听、会话和内存中的音频全部失效，再次开启生成新配对码

### Requirement: Real-time segment streaming without storage
服务 MUST 只转发当前播放段和上一段音频，且只保留在内存中。服务 MUST NOT 预取正文，或将正文或音频写入磁盘或发送到其他服务器。

#### Scenario: Continue to the next segment
- **WHEN** 电脑开始播放下一段
- **THEN** 手机播完当前段后从下一段的起点接续，保持与电脑进度接近

#### Scenario: Old segment requested
- **WHEN** 手机请求已被新段淘汰的音频
- **THEN** 服务返回不可用，手机转为跟随当前段

### Requirement: Phone playback controls
手机网页 SHALL 提供播放/暂停、上一章/下一章和语速调节，并通过桌面现有的面板命令与官方目录执行。

#### Scenario: Change chapter from phone
- **WHEN** 用户在手机点下一章且官方目录中存在可访问的下一章
- **THEN** 桌面暂停、通过官方目录切章，并在原先播放时继续朗读

#### Scenario: Access restricted
- **WHEN** 书页出现登录、验证或阅读权限提示，或目标章节需要权限
- **THEN** 桌面不执行操作，手机显示需要在电脑上处理的提示
