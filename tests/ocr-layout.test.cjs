const {test}=require('node:test');const assert=require('node:assert/strict');
const {reflow}=require('../extension/ocr-layout.js');
const line=(text,x,y,width=.38,height=.03,confidence=.9)=>({text,x,y,width,height,confidence});
test('双列按左列完整读完再读右列，全宽标题在前',()=>{
 const lines=[line('右二。',.55,.65),line('左一。',.05,.8),line('第二章',.1,.92,.8),line('右一。',.55,.8),line('左二。',.05,.65)];
 assert.equal(reflow(lines),'第二章\n左一。\n左二。\n右一。\n右二。');
});
test('单列按照底部原点坐标从上到下读取',()=>{
 assert.equal(reflow([line('结尾。',.1,.3,.8),line('开始。',.1,.8,.8),line('中间。',.12,.5,.76)]),'开始。\n中间。\n结尾。');
});
test('双列中较窄的居中标题不应打散列顺序',()=>{
 assert.equal(reflow([line('右一。',.55,.8),line('右二。',.55,.7),line('左二。',.05,.7),line('标题',.4,.9,.2),line('左一。',.05,.8)]),'标题\n左一。\n左二。\n右一。\n右二。');
});
test('保留有意重复和低置信度正文',()=>{
 assert.equal(reflow([line('雨。',.1,.8,.8,.03,.1),line('雨。',.1,.7,.8,.03,0),line('月',.1,.6,.1)]),'雨。\n雨。\n月');
});
test('仅过滤独立导航和边缘页码，不删除正文中的同样词语',()=>{
 const input=[line('第二章',.1,.95,.8),line('上一页',.1,.02,.1),line('下一页',.8,.02,.1),line('登录',.8,.95,.1),line('我的书架',.1,.95,.1),line('目录',.45,.95,.1),line('12 / 100',.45,.02,.1),line('12',.49,.05,.02),line('我打开目录，走向下一页。',.1,.8,.8),line('1/2',.1,.5,.2)];
 assert.equal(reflow(input),'第二章\n我打开目录，走向下一页。\n1/2');
});
test('空输入、非法坐标及非文本条目被过滤',()=>{
 for(const input of [[],null,undefined,{},'text'])assert.equal(reflow(input),'');
 assert.equal(reflow([line('有效',.1,.8,.8),line('负数',-.1,.3),line('溢出',.9,.3),line('零宽',.1,.3,0),line('NaN',NaN,.3),line('Infinity',.1,Infinity),line('高度溢出',.1,.99,.3,.2),line('负高度',.1,.3,.3,-.1),{text:3,x:.1,y:.2,width:.2,height:.1},{}]),'有效');
});
test('上下不同位置的缩进单列不被误判为双列',()=>{
 assert.equal(reflow([line('开头。',.05,.85),line('第二行。',.05,.75),line('缩进段。',.55,.4),line('结尾。',.55,.3)]),'开头。\n第二行。\n缩进段。\n结尾。');
});
test('不修改 OCR 输入',()=>{
 const input=Object.freeze([Object.freeze(line('  文本  ',.1,.8,.8)),Object.freeze(line('文本',.1,.7,.8))]);
 assert.equal(reflow(input),'文本\n文本');assert.equal(input[0].text,'  文本  ');
});
test('过滤带箭头的独立翻页控件，保留正文中的书名号与翻页文字',()=>{
 assert.equal(reflow([line('< 上一页',.05,.03,.1),line('下一页 ›',.8,.03,.1),line('＜上一页',.05,.03,.1),line('下一页＞',.8,.03,.1),line('下一页〉',.8,.03,.1),line('《下一页》是书名。',.1,.8,.8),line('上一页里写着答案。',.1,.6,.8)]),'《下一页》是书名。\n上一页里写着答案。');
});
test('只去掉与当前章名精确匹配的小型页眉，保留分行的大标题与重复正文',()=>{
 const lines=[line('自序 开如',.1,.92,.4,.025),line('自序',.1,.72,.3,.06),line('开始',.3,.64,.3,.06),line('雨。',.1,.4,.8,.04),line('雨。',.1,.3,.8,.04)];
 assert.equal(reflow(lines,{chapter:'自序 开始'}),'自序\n开始\n雨。\n雨。');
 assert.match(reflow(lines,{chapter:'其他章节'}),/^自序 开如/);
});
