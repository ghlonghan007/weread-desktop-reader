'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
test('书页区域给顶部工具栏、底部播放台和状态栏留出空间',()=>{
 const {readerBounds}=require('../desktop/ui-state.cjs');
 for(const width of [980,1240,1600])for(const height of [650,860,1000]){
  const r=readerBounds({width,height},'reader');assert.equal(r.x,17);assert.equal(r.width,width-34);assert.ok(r.y>=108);assert.equal(r.y+r.height,height-148);assert.ok(r.height>=250);
  const official=readerBounds({width,height},'official');assert.ok(official.height>r.height);
 }
});
test('控制命令只允许固定动作及有界值，拒绝任意代码和非法语速',()=>{
 const {panelCommand}=require('../desktop/ui-state.cjs');
 assert.deepEqual(panelCommand({action:'confirm',value:true}),{action:'confirm',value:true});
 assert.deepEqual(panelCommand({action:'rate',value:1.2}),{action:'rate',value:1.2});
 for(const c of [{action:'eval',value:'private'},{action:'rate',value:99},{action:'confirm',value:'true'},{action:'voice',value:Infinity}])assert.throws(()=>panelCommand(c));
});
test('正文状态白名单不转发密钥，正文和声音数量有上限',()=>{
 const {panelState}=require('../desktop/ui-state.cjs');const value=panelState({url:'https://weread.qq.com/web/reader/test',state:'idle',ready:true,text:'测试正文。',status:'已识别',confirmed:false,engine:'meoo',cloud:true,voiceName:'温暖女声',apiKey:'private-test',cookie:'private-cookie',voices:[{name:'本机中文声音',local:true}]});
 assert.equal(value.text,'测试正文。');assert.equal(value.engine,'meoo');assert.equal(value.voiceName,'温暖女声');assert.equal(JSON.stringify(value).includes('private-'),false);
 assert.throws(()=>panelState({url:'https://example.com',text:'正文'}));assert.throws(()=>panelState({url:'https://weread.qq.com/web/reader/test',text:'文'.repeat(50001)}));
});
test('书页访问受限状态只接收明确的布尔值',()=>{const {panelState}=require('../desktop/ui-state.cjs');const base={url:'https://weread.qq.com/web/reader/test',text:''};assert.equal(panelState({...base,accessBlocked:true}).accessBlocked,true);assert.equal(panelState({...base,accessBlocked:'true'}).accessBlocked,false);});
test('最近书籍仅保存有界元数据和语速，不保存正文或伪造阅读百分比',async(t)=>{
 const {ReaderLibrary}=require('../desktop/ui-state.cjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-library-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'ui.json'),library=new ReaderLibrary(file);
 for(let i=0;i<15;i++)await library.remember({url:'https://weread.qq.com/web/reader/b'+i,title:'测试书'+i,author:'作者',text:'private-body',progress:37});
 assert.equal(library.public().books.length,12);await library.setRate(1.3);
 const raw=await fs.readFile(file,'utf8');assert.equal(/private-body|progress/.test(raw),false);
 const reopened=new ReaderLibrary(file);assert.equal(reopened.public().rate,1.3);assert.equal(reopened.public().books[0].title,'测试书14');
 await assert.rejects(library.remember({url:'file:///secret',title:'invalid'}));
});

test('最近记录去掉链接查询和片段，避免保存附带的私密参数',async t=>{
 const {ReaderLibrary}=require('../desktop/ui-state.cjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-url-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const library=new ReaderLibrary(path.join(dir,'ui.json'));
 await library.remember({url:'https://weread.qq.com/web/reader/test?token=private-query#private-fragment',title:'测试书'});assert.equal(library.public().books[0].url,'https://weread.qq.com/web/reader/test');
});

test('最近记录从含章节的网页标题提取真实作者，并跳过错误页',()=>{
 const {bookMetadata}=require('../desktop/ui-state.cjs');
 assert.deepEqual(bookMetadata('测试书 - 自序 - 测试作者 - 微信读书'),{title:'测试书',author:'测试作者'});
 assert.deepEqual(bookMetadata('测试书 - 测试作者 - 微信读书'),{title:'测试书',author:'测试作者'});
 assert.deepEqual(bookMetadata('测试书 - 微信读书'),{title:'测试书',author:''});
 for(const value of ['404 Not Found','403 Forbidden','微信读书',''])assert.equal(bookMetadata(value),null);
});
test('正文比例有界、可恢复、可持久化，旧偏好迁移为 50%',async t=>{
 const {readerZoom,ReaderLibrary}=require('../desktop/ui-state.cjs');assert.equal(readerZoom(1,'out'),.9);assert.equal(readerZoom(.8,'out'),.67);assert.equal(readerZoom(.5,'out'),.5);assert.equal(readerZoom(1.5,'in'),1.5);assert.equal(readerZoom(.67,'reset'),1);
 for(const value of [0,.1,2,NaN,'secret'])assert.throws(()=>readerZoom(1,value));
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-zoom-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'ui.json');await fs.writeFile(file,JSON.stringify({books:[],rate:1.7}));const library=new ReaderLibrary(file);assert.equal(library.public().zoom,.5);await library.setZoom(.8);assert.equal(new ReaderLibrary(file).public().zoom,.8);assert.equal(new ReaderLibrary(file).public().rate,1.7);
});

test('自动翻页默认开启且不等待首批6页，显式关闭持久化并保留缩放语速',async t=>{const {ReaderLibrary}=require('../desktop/ui-state.cjs'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-defaults-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'ui.json');await fs.writeFile(file,JSON.stringify({books:[],rate:1,zoom:.5}));const library=new ReaderLibrary(file);assert.equal(library.public().auto,true);assert.equal(library.public().prebuffer,false);await library.setOption('auto',false);await library.setOption('prebuffer',false);const restored=new ReaderLibrary(file);assert.equal(restored.public().auto,false);assert.equal(restored.public().prebuffer,false);assert.equal(restored.public().zoom,.5);assert.equal(restored.public().rate,1);await assert.rejects(library.setOption('arbitrary',true));await assert.rejects(library.setOption('auto','yes'));});

test('收藏夹与上次听到章节可持久化、去查询参数并拒绝错误页与私密字段',async t=>{
 const {ReaderLibrary}=require('../desktop/ui-state.cjs'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-bookmarks-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'ui.json'),library=new ReaderLibrary(file);
 const bookUrl='https://weread.qq.com/web/reader/abc123def456ghi789jkl012k111';
 await library.remember({url:bookUrl+'?token=secret#frag',title:'长安的荔枝',author:'马伯庸',text:'private-body',progress:42});
 await library.setLastChapter('https://weread.qq.com/web/reader/abc123def456ghi789jkl012k222','第三章 驿站');
 assert.equal(library.lastChapterFor(bookUrl),'第三章 驿站');
 await library.remember({url:bookUrl,title:'长安的荔枝',author:'马伯庸'});
 assert.equal(library.public().books[0].lastChapter,'第三章 驿站');
 assert.deepEqual(await library.toggleBookmark({url:bookUrl+'?q=1#h',title:'长安的荔枝',author:'马伯庸',chapter:'第三章 驿站',text:'private-body',progress:42}),{bookmarked:true});
 assert.equal(library.public().bookmarks.length,1);
 assert.equal(library.public().bookmarks[0].url,bookUrl);
 assert.equal(library.public().bookmarks[0].chapter,'第三章 驿站');
 const raw=await fs.readFile(file,'utf8');assert.equal(/private-body|progress/.test(raw),false);
 const reopened=new ReaderLibrary(file);
 assert.equal(reopened.public().books[0].lastChapter,'第三章 驿站');
 assert.equal(reopened.public().bookmarks[0].title,'长安的荔枝');
 await assert.rejects(library.toggleBookmark({url:'https://example.com/web/reader/1',title:'非法'}));
 await assert.rejects(library.toggleBookmark({url:'https://weread.qq.com/web/reader/other',title:'404 Not Found'}));
 assert.deepEqual(await library.toggleBookmark({url:bookUrl,title:'长安的荔枝'}),{bookmarked:false});
 assert.equal(library.public().bookmarks.length,0);
 for(let i=0;i<105;i++)await library.toggleBookmark({url:`https://weread.qq.com/web/reader/item${i}`,title:`书${i}`});
 assert.equal(library.public().bookmarks.length,100);
 assert.equal(await library.removeBookmark('https://weread.qq.com/web/reader/item104'),true);
 assert.equal(library.public().bookmarks.length,99);
});
