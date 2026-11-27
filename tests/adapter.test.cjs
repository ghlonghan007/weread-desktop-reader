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
test('官方目录只返回章节标题、层级、选中与锁定状态，不读取正文或 HTML',()=>{const {catalog}=require('../extension/adapter.js'),doc=parseHTML('<div class="readerCatalog" style="display:none"><div class="readerCatalog_searchBar"><input value=""></div><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">第一卷</div></div></li><li class="readerCatalog_list_item readerCatalog_list_item_disabled"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_2"><div class="readerCatalog_list_item_title_text">&lt;img src=x&gt;</div><div class="readerCatalog_list_item_lock"></div></div></li></ul></div><div class="readerChapterContent">私有正文</div>').document;const result=catalog(doc);assert.equal(result.status,'ready');assert.equal(result.chapters.length,2);assert.deepEqual(result.chapters[0],{index:0,title:'第一卷',level:1,selected:true,locked:false});assert.equal(result.chapters[1].title,'<img src=x>');assert.equal(result.chapters[1].locked,true);assert.equal(JSON.stringify(result).includes('私有正文'),false);});
test('官方目录搜索过滤、结构异常和超长列表不能冒充完整目录',()=>{const {catalog}=require('../extension/adapter.js'),doc=parseHTML('<div class="readerCatalog"><div class="readerCatalog_searchBar"><input></div><ul class="readerCatalog_list"><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">一章</div></div></li></ul></div>').document;doc.querySelector('input').value='章';assert.equal(catalog(doc).status,'filtered');doc.querySelector('input').value='';doc.querySelector('.readerCatalog_list_item_title_text').textContent='甲'.repeat(201);assert.notEqual(catalog(doc).status,'ready');doc.querySelector('.readerCatalog_list_item_title_text').textContent='一章';const li=doc.querySelector('li'),list=li.parentNode;for(let i=0;i<1500;i++)list.append(li.cloneNode(true));assert.notEqual(catalog(doc).status,'ready');});
test('章节定位只接受未变化目录中的未锁定目标，重名、重新排序和过滤不能误跳',()=>{const {catalog,chapterTarget}=require('../extension/adapter.js'),doc=parseHTML('<div class="readerCatalog"><div class="readerCatalog_searchBar"><input></div><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">第一章</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_2"><div class="readerCatalog_list_item_title_text">第一章</div></div></li><li class="readerCatalog_list_item readerCatalog_list_item_disabled"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_2"><div class="readerCatalog_list_item_title_text">第三章</div></div></li></ul></div>').document,snapshot=catalog(doc);assert.equal(chapterTarget(doc,snapshot,1)?.className,'readerCatalog_list_item_inner readerCatalog_list_item_level_2');assert.equal(chapterTarget(doc,snapshot,2),null);assert.equal(chapterTarget(doc,snapshot,-1),null);doc.querySelector('.readerCatalog_searchBar input').value='第一';assert.equal(chapterTarget(doc,snapshot,1),null);doc.querySelector('.readerCatalog_searchBar input').value='';doc.querySelectorAll('.readerCatalog_list_item_title_text')[1].textContent='变动后的章节';assert.equal(chapterTarget(doc,snapshot,1),null);});
test('目录遮挡画布正文时阻止 OCR，隐藏或未重叠时继续识别',()=>{const {inspect}=require('../extension/adapter.js'),doc=parseHTML('<div id="surface"><div class="readerChapterContent">第二章</div><canvas></canvas></div><div class="readerCatalog">目录内容</div>').document,surface=doc.getElementById('surface'),catalog=doc.querySelector('.readerCatalog');surface.getBoundingClientRect=()=>({left:0,top:0,right:800,bottom:600,width:800,height:600});catalog.getBoundingClientRect=()=>({left:600,top:0,right:900,bottom:600,width:300,height:600});const visible=el=>!el.hasAttribute('hidden');assert.equal(inspect(doc,visible).status,'obscured');catalog.setAttribute('hidden','');assert.equal(inspect(doc,visible).status,'unsupported');catalog.removeAttribute('hidden');catalog.getBoundingClientRect=()=>({left:900,top:0,right:1200,bottom:600,width:300,height:600});assert.equal(inspect(doc,visible).status,'unsupported');});
test('正文容器内的预渲染层与阅读器浮层控件不混入正文',()=>{
 const r=read('<div class="readerChapterContent"><div class="preRenderContainer"><p>预渲染章节。</p></div><div class="reader_float_font_panel">字体面板</div><div class="readerNotePanel">笔记列表</div><div class="renderTargetContainer"><p>真实正文。</p></div></div>');
 assert.equal(r.status,'ready');assert.equal(r.text,'真实正文。');
 const preOnly=read('<div class="readerChapterContent"><div class="preRenderContainer"><p>预渲染章节。</p></div><div class="readerControls">上一页 下一页</div></div>');
 assert.equal(preOnly.status,'loading');
});

test('章节识别优先使用目录层级的第几章第几节，不把作者名误作章节',()=>{
 const {currentChapter}=require('../extension/adapter.js');
 const nested=parseHTML('<html><head><title>长安的荔枝 - 马伯庸 - 微信读书</title></head><body><div class="readerCatalog" style="display:none"><ul class="readerCatalog_list"><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">长安的荔枝</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_2"><div class="readerCatalog_list_item_title_text">第一章</div></div></li><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_3"><div class="readerCatalog_list_item_title_text">第一节</div></div></li></ul></div></body></html>').document;
 assert.equal(currentChapter(nested),'第一章 第一节');
 const authorOnly=parseHTML('<html><head><title>长安的荔枝 - 马伯庸 - 微信读书</title></head><body></body></html>').document;
 assert.equal(currentChapter(authorOnly),'');
 const withChapterTitle=parseHTML('<html><head><title>测试书 - 第二章 - 测试作者 - 微信读书</title></head><body></body></html>').document;
 assert.equal(currentChapter(withChapterTitle),'第二章');
 const topBarOnly=parseHTML('<html><head><title>长安的荔枝 - 马伯庸 - 微信读书</title></head><body><span class="readerTopBar_title_chapter">第三章 驿站</span></body></html>').document;
 assert.equal(currentChapter(topBarOnly),'第三章 驿站');
});

test('整本缓存只把可确认的阅读器页边界作为书首或书末',()=>{
 const head=read('<main class="readerChapterContent"><p>示意正文。</p></main><button class="renderTarget_pager_button renderTarget_pager_button_disabled">上一页</button><button>下一页</button>');
 assert.equal(head.bookStart,true);
 assert.equal(head.previous,null);
 assert.equal(head.bookEnd,false);
 const middle=read('<main class="readerChapterContent"><p>示意正文。</p></main><button aria-label="向左">上一页</button><button>下一页</button>');
 assert.equal(middle.previous.textContent,'上一页');
 assert.equal(middle.bookStart,false);
 const end=read('<main class="readerChapterContent"><p>示意正文。</p></main><button>上一章</button><button aria-disabled="true">下一页</button>');
 assert.equal(end.bookStart,false);
 assert.equal(end.bookEnd,true);
});
