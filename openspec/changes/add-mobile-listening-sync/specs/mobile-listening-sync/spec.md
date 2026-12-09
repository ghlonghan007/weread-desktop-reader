## ADDED Requirements

### Requirement: Desktop publishes selected cached content
桌面 SHALL 在用户手动确认后向配置的 HTTPS 服务同步选定书籍的已整理正文及当前音色的已有音频，并返回该书的续读地址和二维码。

#### Scenario: Publish from cached book details
- **WHEN** 用户在缓存详情选择「手机继续读」并提交服务地址及有效密钥
- **THEN** 桌面上传选定书籍可用的缓存内容，服务验证音频和清单后提供可访问的续读地址。

#### Scenario: Handoff from paused playback
- **WHEN** 用户在已暂停且可访问的当前听书页确认同步
- **THEN** 桌面将当前页和段作为手机起点，并在有音频时交接可用的段内时间。

#### Scenario: Audio has not yet been generated
- **WHEN** 本次清单包含未生成音频的段落
- **THEN** 手机仍可阅读正文，并提示该段没有音频。

### Requirement: Book-scoped reader access
服务 MUST 通过独立的上传密钥授权管理操作。访问书籍会话、已同步音频和续读位置时，须持有该书有效签名链接或已登录私有历史书架。

#### Scenario: Open a valid book link
- **WHEN** 手机打开有效的单书续读链接
- **THEN** 网页显示该书的同步正文和可用音频，用户可按页、章和段定位并通过浏览器播放。

#### Scenario: Missing or invalid credentials
- **WHEN** 读者链接无效、请求其他书籍或以读者身份操作管理接口
- **THEN** 服务拒绝访问受保护的资源。

### Requirement: One continuous audio stream
服务 MUST 为同步清单中从起点可连续播放的缓存段合成一条标准音频流，并支持浏览器字节范围读取。

#### Scenario: Continue listening across cached segments
- **WHEN** 手机在已经同步的连续缓存音频范围内点播放、拖动或选择段落
- **THEN** 单个媒体源连续播放并定位到这条流中的时间，续读进度仍可按正文页段保存

#### Scenario: The synchronized audio has a gap
- **WHEN** 音频流到达首个未缓存的段落
- **THEN** 播放在连续音频边界结束，网页仍可阅读后续同步正文

### Requirement: Server saves mobile listening position
手机网页 SHALL 记录选中的页、段和段内时间，并将当前清单版本的位置保存到同步服务。

#### Scenario: Reopen a compatible book session
- **WHEN** 用户再次打开已保存过进度的续读链接，且目标页段在当前清单可识别
- **THEN** 网页加载服务上保存的页段和可用的段内时间。

#### Scenario: Desktop handoff supersedes an open session
- **WHEN** 手机使用旧清单版本保存进度，而桌面已经发起新的交接
- **THEN** 服务拒绝旧版更新，网页提示重新加载以取得最新版本和位置。


### Requirement: Automatic synchronization of book cache
桌面 SHALL 在用户明确开启并验证服务配置后，按书后台同步已有及新增的持久缓存。

#### Scenario: First upload and incremental updates
- **WHEN** 用户开启自动同步，或桌面产生新的持久书页和音频
- **THEN** 桌面复用已上传音频并提交新增内容；暂时失败的书籍会重试。关闭功能后停止后台上传。

#### Scenario: Preserve remote content and listening progress
- **WHEN** 自动上传的本机缓存只包含服务器已有缓存的一部分，或手机正在播放旧清单
- **THEN** 服务保留已上传的内容及手机书签，近期播放版本可继续读取音频并按稳定页段标识保存进度。

### Requirement: Private mobile history library
手机网页 SHALL 提供固定 HTTPS 地址，通过独立书架口令登录并在浏览器会话有效期内保留认证。

#### Scenario: Open a book from history
- **WHEN** 已登录的用户在固定地址打开历史书架并选择已同步书籍
- **THEN** 手机直接打开对应书籍，并从服务器保存的进度定位。

#### Scenario: Switch books while listening
- **WHEN** 已登录的用户在听书页打开「换书」
- **THEN** 网页列出服务器上全部已同步书籍的书名、作者（桌面已知时）、已同步到的章节、缓存页数和上次听到的章节，并标出正在听的书
- **AND** 选择另一本书时先保存当前书的位置，再在页内切换并从该书各自保存的位置继续；原先在播放时自动继续播放
- **AND** 切回原书时恢复其位置；服务器进度暂时无法写入时，使用本机按书保存的稳定页段位置。

#### Scenario: Deny access without a library session
- **WHEN** 有人无有效书架会话，或只持有单本书的签名链接
- **THEN** 服务拒绝查询历史书架，也不会授予上传权限。

### Requirement: Whole-book caching and incremental mobile visibility
桌面 SHALL 提供「整本缓存」。任务从已确认的书首开始，通过官方翻页控件走到已确认的书末。在遇到访问限制或无法确认位置时，保留已完成的书页和断点。

#### Scenario: Sync each completed page
- **WHEN** 已启用手机自动同步且本页音频全部落盘
- **THEN** 立即提交该书的新缓存。一次上传尚未完成时，下一次提交包含其间新增的完整书页
- **AND** 手机显示已同步的缓存页数。暂停的网页可加载新页并保留听读位置，播放中的网页保持当前音频流
