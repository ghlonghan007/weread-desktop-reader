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
