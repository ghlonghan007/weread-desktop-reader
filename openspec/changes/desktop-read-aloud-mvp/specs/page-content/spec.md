## ADDED Requirements

### Requirement: Ordered readable content
适配器 SHALL 仅返回当前账号可阅读的正文及书籍、章节、位置与内容指纹。

#### Scenario: Extract a supported page
- **WHEN** 当前页面正文加载完成
- **THEN** 系统按阅读顺序输出正文，排除导航、评论和目录。

### Requirement: Unsupported content
系统 SHALL 区分空白加载、访问受限和无法支持的正文格式。

#### Scenario: No reliable text
- **WHEN** 页面显示内容但无法可靠提取文本
- **THEN** 系统显示明确原因并停止自动续读，不将该页当作已读完。
