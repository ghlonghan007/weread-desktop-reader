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

### Requirement: Local OCR fallback on macOS
Mac 桌面版 SHALL 在图像正文无可信 DOM 文字时，对当前可见书页进行本机 OCR 并展示预览，不上传或保存截图。

#### Scenario: Canvas or image based book page
- **WHEN** 唯一正文容器包含图像且仅有标题或导航文字
- **THEN** 系统排除标题导航误判，识别当前可见书页，按左栏到右栏的顺序展示预览并等待用户确认。

#### Scenario: Pixels change during recognition
- **WHEN** OCR 完成后的同区域截图指纹与识别输入不同
- **THEN** 系统丢弃旧结果并提示重新检查。

#### Scenario: Manual navigation after recognition
- **WHEN** 用户在 OCR 预览就绪后手动翻页、滚动或调整窗口
- **THEN** 系统清除旧预览确认，重新检查前不能播放旧页文字。

#### Scenario: Partial text layer beside a rendered body
- **WHEN** 画布书页的 DOM 文字层只提供普通 div 篇名，或文字层与正文画布位于共同书页区域内的不同子节点
- **THEN** 系统 SHALL 识别共同的可见书页区域，不把少量 DOM 篇名当作完整正文；导航及评论侧栏内的画布不作为正文绘制证据。
