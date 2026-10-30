const {test}=require('node:test');const assert=require('node:assert/strict');
const {parseHTML}=require('linkedom');const {inspect}=require('../extension/adapter.js');
const read=html=>inspect(parseHTML(html).document,el=>el.getAttribute('hidden')===null);
test('只提取明确正文容器并保留段落顺序',()=>{
 const r=read('<main class="readerChapterContent"><p>第一段。</p><p>第二段。</p></main><aside>评论</aside><button class="readerFooter_button">下一页</button>');
 assert.equal(r.text,'第一段。\n第二段。');assert.equal(r.nextFound,true);
});
test('隐藏模板中的付费文字不能误判',()=>{
 assert.equal(read('<div hidden>试读结束</div><div class="readerChapterContent">正文。</div>').status,'ready');
});
test('可见付费提示阻断朗读',()=>{
 assert.equal(read('<div class="readerChapterContent">正文。</div><div>试读结束</div>').status,'blocked');
});
test('canvas 页面无正文时返回不支持',()=>{
 assert.equal(read('<canvas></canvas><nav>导航文字</nav>').status,'unsupported');
});
test('空页面返回加载或未定位状态',()=>{assert.equal(read('<div></div>').status,'loading');});
test('正文中出现提示词但并非独立提示不误判',()=>{
 assert.equal(read('<div class="readerChapterContent">他看见墙上的字：试读结束。然后走开。</div>').status,'ready');
});
test('多个可见正文容器不擅自合并',()=>{
 assert.equal(read('<div class="readerChapterContent">一。</div><div class="readerChapterContent">二。</div>').status,'ambiguous');
});
test('混合直接文字、段落和 div 保留全文及 DOM 顺序',()=>{
 const r=read('<div class="readerChapterContent">开头。<p>中间一。</p><div>中间二。</div>结尾。</div>');
 assert.equal(r.text,'开头。\n中间一。\n中间二。\n结尾。');
});
test('可见段落不读取隐藏后代文字',()=>{
 const r=read('<div class="readerChapterContent"><p>正文。<span hidden>隐藏注释。</span>继续。</p></div>');
 assert.equal(r.text,'正文。继续。');
});
test('嵌套分组只遍历一次，行内节点不增加段落',()=>{
 const r=read('<div class="readerChapterContent"><section><p>第<em>一</em>段。</p><div><p>第二段。</p></div></section></div>');
 assert.equal(r.text,'第一段。\n第二段。');
});
test('隐藏分组的后代及脚本不属于正文',()=>{
 const r=read('<div class="readerChapterContent">开头。<div hidden><p>隐藏段落。</p></div><script>secret()</script><style>.foo{}</style><p>结尾。</p></div>');
 assert.equal(r.text,'开头。\n结尾。');
});
test('显式换行保留分隔，空白不形成空段落',()=>{
 const r=read('<div class="readerChapterContent">第一行。<br>第二行。<p>  第三行。 </p></div>');
 assert.equal(r.text,'第一行。\n第二行。\n第三行。');
});
test('同一下一页按钮的包装器不造成歧义',()=>{
 const r=read('<div class="readerChapterContent">正文。</div><div class="readerFooter_button"><button>下一页</button></div>');
 assert.equal(r.nextFound,true);assert.equal(r.next.localName,'button');
});
test('多个独立下一页候选不擅自选择',()=>{
 const r=read('<div class="readerChapterContent">正文。</div><button>下一页</button><a>下一页</a>');
 assert.equal(r.nextFound,false);assert.equal(r.next,null);
});
test('正文容器内的按钮导航不作为正文',()=>{
 const r=read('<div class="readerChapterContent"><button>上一页</button><p>短诗。</p><button>下一页</button></div>');
 assert.equal(r.status,'ready');assert.equal(r.text,'短诗。');assert.equal(r.nextFound,true);
});
test('标题加 Canvas 和导航时返回 unsupported 及裁剪根',()=>{
 const r=read('<div class="readerChapterContent"><h2>第二章</h2><canvas></canvas><button>上一页</button><button>下一页</button></div>');
 assert.equal(r.status,'unsupported');assert.equal(r.text,'');assert.equal(r.root.className,'readerChapterContent');
});
test('标题加图片时不将标题误报为 DOM 正文',()=>{
 const r=read('<div class="readerChapterContent"><h2>第二章</h2><img src="page.png" alt="正文图片"></div>');
 assert.equal(r.status,'unsupported');assert.equal(r.text,'');assert.ok(r.root);
});
test('直接文字的纯章节标识不能当作正文',()=>{
 const r=read('<div class="readerChapterContent">第二章<canvas></canvas><a>下一页</a></div>');
 assert.equal(r.status,'unsupported');assert.equal(r.text,'');
});
test('只有标题与导航而无图像仍不标记 ready',()=>{
 const r=read('<div class="readerChapterContent"><h2>第二章</h2><nav>上一页 下一页</nav></div>');
 assert.equal(r.status,'loading');assert.equal(r.text,'');assert.ok(r.root);
});
test('图像混排仍保留很短的真实正文，不使用字数阈值',()=>{
 const r=read('<div class="readerChapterContent"><h2>诗</h2><p>风。</p><img src="illustration.png"></div>');
 assert.equal(r.status,'ready');assert.equal(r.text,'诗\n风。');
});
test('根内链接、按钮角色与脚注导航不混入正文',()=>{
 const r=read('<div class="readerChapterContent"><div role="button">上一页</div><p>月</p><nav>目录</nav><a>下一页</a></div>');
 assert.equal(r.status,'ready');assert.equal(r.text,'月');
});
test('根外单独图片而无正文容器时为 unsupported',()=>{
 const r=read('<img src="page.png">');assert.equal(r.status,'unsupported');assert.equal(r.root,null);
});
test('普通 div 篇名和画布混排不能把篇名当作完整正文',()=>{
 const r=read('<main class="readerChapterContent"><div>开篇 看见成长的力量</div><canvas></canvas></main>');
 assert.equal(r.status,'unsupported');assert.equal(r.text,'');assert.equal(r.root.tagName,'MAIN');
});
test('文字层与画布层为兄弟节点时使用共同书页区域识别',()=>{
 const r=read('<article class="page-surface"><main class="readerChapterContent"><div>引言 看见改变</div></main><section><canvas></canvas></section></article><aside>评论区</aside>');
 assert.equal(r.status,'unsupported');assert.equal(r.text,'');assert.equal(r.root.className,'page-surface');
});
test('正文区域以外的画布和隐藏画布不改变真实 DOM 正文',()=>{
 const r=read('<html><body><div class="app"><main class="readerChapterContent"><p>很短的正文。</p><canvas hidden></canvas></main><aside><canvas></canvas></aside></div></body></html>');
 assert.equal(r.status,'ready');assert.equal(r.text,'很短的正文。');
});
test('导航里的画布不是正文绘制层',()=>{
 const r=read('<html><body><main class="readerChapterContent"><p>很短的正文。</p><nav><canvas></canvas></nav></main></body></html>');
 assert.equal(r.status,'ready');assert.equal(r.text,'很短的正文。');
});
