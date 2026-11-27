'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');
const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const {pathToFileURL}=require('node:url');const {createRequire}=require('node:module');
const hostPath=path.resolve('desktop/speech-host.cjs');
async function setup(t,{netFetch,readAhead,readAheadFactory,BreezeClass,BookCacheClass,crawlPages,onOpenCachedBook,getPanel,getReaderViewport,clipboard,bounds={width:1000,height:700},zoomFactor=.8}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weread-host-test-')),ipc=new EventEmitter();ipc.handlers=new Map();ipc.handle=(k,fn)=>ipc.handlers.set(k,fn);ipc.removeHandler=k=>ipc.handlers.delete(k);
 function contents(url){const wc=new EventEmitter();return Object.assign(wc,{mainFrame:{url},getURL:()=>url,isDestroyed:()=>false,send(){},setWindowOpenHandler(){}});}
 const app=new EventEmitter();app.getPath=()=>dir;app.getVersion=()=> '0.0.15-test';
 const win={webContents:contents(pathToFileURL(path.resolve('desktop/shell.html')).href),isDestroyed:()=>false};
 const url='https://weread.qq.com/web/reader/book',view={webContents:contents(url),getBounds:()=>bounds};view.webContents.getZoomFactor=()=>zoomFactor;let modal;const windows=[];
 class Window extends EventEmitter{constructor(options){super();this.options=options;this.zooms=[];this.webContents=contents('');this.webContents.setZoomMode=()=>{};this.webContents.setZoomFactor=z=>this.zooms.push(z);modal=this;windows.push(this);}isDestroyed(){return this.destroyed===true;}loadURL(){return Promise.resolve();}loadFile(file){this.webContents.mainFrame.url=pathToFileURL(file).href;return Promise.resolve();}destroy(){this.destroyed=true;this.emit('closed');}show(){}focus(){}}
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const module={exports:{}},actualRequire=createRequire(hostPath);
 function hostRequire(name){
  if(name==='./book-cache.cjs'&&(BookCacheClass||crawlPages))return {...actualRequire(name),...(BookCacheClass&&{BookCacheManager:BookCacheClass}),...(crawlPages&&{createBookCrawler:()=>crawlPages})};
  return name==='electron'?{BrowserWindow:Window,ipcMain:ipc,safeStorage:secure,net:{fetch:netFetch},clipboard}:name==='./read-ahead.cjs'&&(readAhead||readAheadFactory)?{createReadAhead:readAheadFactory||(()=>readAhead)}:name==='./breeze-speech.cjs'&&BreezeClass?{BreezeSpeech:BreezeClass}:actualRequire(name);
 }
 vm.runInNewContext(fs.readFileSync(hostPath,'utf8'),{module,exports:module.exports,require:hostRequire,__dirname:path.dirname(hostPath),process,Buffer,DOMException,AbortController,setTimeout,clearTimeout});
 const host=module.exports.installSpeechHost({app,win,view,readerSession:{},status(){},getPanel,getReaderViewport,onOpenCachedBook});
 t.after(()=>{host.dispose();fs.rmSync(dir,{recursive:true,force:true});});
 const event=wc=>({sender:wc,senderFrame:wc.mainFrame});
 return {dir,ipc,host,url,view,win,event,modal:()=>modal,windows};
}
test('网页及子帧不能读写密钥设置；本地设置界面只返回密钥存在状态',async(t)=>{
 const h=await setup(t),settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech');
 assert.equal((await settings(h.event(h.view.webContents),{action:'get'})).ok,false);
 h.host.openSettings();const modal=h.modal();
 const saved=await settings(h.event(modal.webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'private-test-only'});
 assert.equal(saved.ok,true);assert.equal(saved.hasKey,true);assert.equal(JSON.stringify(saved).includes('private-test-only'),false);
 const result=await speech(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(result.hasKey,true);assert.equal(JSON.stringify(result).includes('private-test-only'),false);
 assert.equal((await speech({sender:h.view.webContents,senderFrame:{url:h.url}},{action:'status',url:h.url})).ok,false);
 assert.equal((await speech(h.event(h.view.webContents),{action:'status',url:'https://example.com'})).ok,false);
 assert.equal(fs.readFileSync(path.join(h.dir,'speech-settings.json'),'utf8').includes('private-test-only'),false);
});
test('窗口退出注销受限IPC，不给后续窗口保留旧权限',async(t)=>{
 const h=await setup(t);h.host.dispose();assert.equal(h.ipc.handlers.size,0);
});
test('详情加入章节缓存只接受可信书架并采用本机唯一章节地址',async t=>{
 const {BookCacheManager}=require('../desktop/book-cache.cjs');
 const calls=[];
 let store;
 class FixtureManager extends BookCacheManager{
  constructor(options){super(options);store=this.store;}
  async enqueue(...args){calls.push(JSON.parse(JSON.stringify(args)));return this.public();}
 }
 const h=await setup(t,{BookCacheClass:FixtureManager});
 const prefix='https://weread.qq.com/web/reader/18832880717cf0511881c78k';
 const url=prefix+'d81320003159d81f9c1b08a',target=prefix+'b39325a03158b3967a0e58a',chapter='测试章节';
 const handler=h.ipc.handlers.get('reader:precache'),event=h.event(h.win.webContents);
 const request={action:'enqueue-chapter',url,chapter,title:'测试书',author:'测试作者',confirmCloudFee:true,chapterURL:url,scope:{mode:'pages',count:8},anchorText:'任意页'};
 await store.savePage({url:target,chapter,text:'目标章节正文。'});
 h.host.openPrecache();
 assert.equal((await handler(event,{action:'cache-chapters',url})).chapterEnqueue,true);
 assert.equal((await handler(h.event(h.modal().webContents),{action:'cache-chapters',url})).chapterEnqueue,false);
 assert.equal((await handler(h.event(h.view.webContents),request)).ok,false);
 assert.equal((await handler(h.event(h.modal().webContents),request)).ok,false);
 assert.equal((await handler({sender:h.win.webContents,senderFrame:{url:event.senderFrame.url}},request)).ok,false);
 assert.equal((await handler(event,{...request,chapter:'未知章节'})).ok,false);
 const result=await handler(event,request);
 assert.equal(result.ok,true,result.error);
 assert.deepEqual(calls,[[{url:target,chapter,title:'测试书',author:'测试作者',scope:{mode:'chapter',count:1},confirmCloudFee:true},{verifyChapter:true}]]);
 await store.saveCatalog(url,[{index:0,title:chapter,level:1},{index:1,title:chapter,level:1}]);
 const ambiguous=await handler(event,request);
 assert.equal(ambiguous.ok,false);
 assert.match(ambiguous.error,/同名|唯一/);
 assert.equal(calls.length,1);
});
test('播放缓存任务仅接受可信任务窗口，拒绝不存在或没有音频的任务',async t=>{const h=await setup(t),handler=h.ipc.handlers.get('reader:precache');h.host.openPrecache();const cache=h.modal();assert.equal((await handler(h.event(h.win.webContents),{action:'play-cached',id:'missing'})).ok,false);assert.equal((await handler(h.event(h.view.webContents),{action:'play-cached',id:'missing'})).ok,false);const result=await handler(h.event(cache.webContents),{action:'play-cached',id:'missing'});assert.equal(result.ok,false);assert.match(result.error,/暂无可播放/);});
test('播放缓存任务校验起始章节的落盘音频，不暂停进行中的任务',async t=>{
 const {BookCacheManager}=require('../desktop/book-cache.cjs'),{wave}=require('./helpers/audio.cjs');
 const url='https://weread.qq.com/web/reader/book',text='测试章的缓存正文。',identity={book:'/web/reader/book',chapter:'测试章',text,engine:'302',model:'doubao',voice:'test'};
 const opened=[];let manager;
 class FixtureManager extends BookCacheManager{constructor(options){super(options);manager=this;}}
 const h=await setup(t,{BookCacheClass:FixtureManager,onOpenCachedBook:async(...args)=>{opened.push(args);}});
 h.win.focus=()=>{};
 h.host.openSettings();
 const settings=h.ipc.handlers.get('reader:speech-settings');
 const saved=await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fixture'});
 assert.equal(saved.ok,true,saved.error);
 manager.tasks.push({id:'task',url,...identity,scope:{mode:'chapter',count:1},title:'测试书',segmentsDone:1,status:'downloading'});
 h.host.openPrecache();
 const cache=h.modal();cache.blur=()=>{};
 const handler=h.ipc.handlers.get('reader:precache'),event=h.event(cache.webContents),request={action:'play-cached',id:'task'};
 await manager.store.savePage({url,chapter:'其他章',text:'其他章正文。'});
 await manager.store.writeAudio({...identity,chapter:'其他章',text:'其他章正文。'},wave(1));
 assert.match((await handler(event,request)).error,/起始章节暂无/);
 await manager.store.savePage({url,chapter:identity.chapter,text});
 await manager.store.writeAudio(identity,wave(1));
 const result=await handler(event,request);
 assert.equal(result.ok,true,result.error);
 assert.equal(opened[0][0],url);
 assert.equal(opened[0][1].listen,true);
 assert.equal(opened[0][1].chapter,identity.chapter);
 assert.equal(manager.tasks[0].status,'downloading');
 manager.tasks[0].voice='other';
 assert.match((await handler(event,request)).error,/声音.*不同/);
 assert.equal(opened.length,1);
});
test('停止前台朗读后，正在整理正文的后台缓存继续完成', {timeout:5000},async t=>{
 const {wave}=require('./helpers/audio.cjs');
 const layoutURL='https://layout.example/v1/chat/completions';
 let startLayout,finishLayout,finishTask;
 const layoutStarted=new Promise(resolve=>{startLayout=resolve;});
 const layoutResult=new Promise(resolve=>{finishLayout=resolve;});
 const taskFinished=new Promise(resolve=>{finishTask=resolve;});
 const h=await setup(t,{
  crawlPages:async function*({url}){yield {url,chapter:'第一章',text:'后台缓存测试正文。'};},
  netFetch:async(url,{signal})=>{
   if(url===layoutURL){startLayout(signal);return layoutResult;}
   return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(1).toString('base64'),mimeType:'audio/wav'}}]}}]}));
  }
 });
 h.win.webContents.send=(channel,state)=>{
  if(channel!=='reader:precache-state')return;
  const task=state.tasks[0];
  if(task&&['completed','failed','paused'].includes(task.status))finishTask(task);
 };
 h.host.openSettings();
 const settings=h.ipc.handlers.get('reader:speech-settings'),settingsEvent=h.event(h.modal().webContents);
 assert.equal((await settings(settingsEvent,{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'})).ok,true);
 assert.equal((await settings(settingsEvent,{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'fixture'})).ok,true);
 const cache=h.ipc.handlers.get('reader:precache');
 const enqueued=await cache(h.event(h.win.webContents),{action:'enqueue',url:h.url,scope:{mode:'pages',count:1},confirmCloudFee:true});
 assert.equal(enqueued.ok,true,enqueued.error);
 const layoutSignal=await layoutStarted;
 h.host.stop();
 finishLayout(new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0],joiners:[]}],omit:[]})}}]})));
 const task=await taskFinished;
 assert.equal(layoutSignal.aborted,false);
 assert.equal(task.status,'completed',task.error);
 assert.equal(task.pagesDone,1);
 assert.equal(task.segmentsDone,1);
});
test('书架设置菜单可直达缓存设置分区',async t=>{const h=await setup(t);h.host.openSettings('speech');await Promise.resolve();const sent=[];h.modal().webContents.send=(channel,value)=>sent.push({channel,value});h.host.openSettings('cache');assert.deepEqual(sent.at(-1),{channel:'reader:settings-tab',value:'cache'});h.host.openSettings('layout');assert.equal(sent.at(-1).value,'layout');});
test('缓存任务窗口只可打开指定设置分区，网页及子帧无权调用',async t=>{const h=await setup(t),open=h.ipc.handlers.get('reader:open-speech-settings');h.host.openPrecache();const cache=h.modal(),event=h.event(cache.webContents);assert.equal(open(h.event(h.view.webContents),'speech'),false);assert.equal(open({sender:cache.webContents,senderFrame:{url:cache.webContents.mainFrame.url}},'speech'),false);assert.equal(open(event,'precache'),false);assert.equal(open(event,'arbitrary'),false);assert.equal(open(event,'layout'),true);await Promise.resolve();const settings=h.modal(),sent=[];settings.webContents.send=(channel,value)=>sent.push({channel,value});assert.equal(open(event,'cache'),true);assert.equal(sent.at(-1).value,'cache');});
test('桌面试听使用Chromium网络栈以遵循系统代理，不回退到Node直连',async(t)=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('Node networking must not be used');};t.after(()=>{globalThis.fetch=originalFetch;});
 const requests=[];
 const h=await setup(t,{netFetch:async(url,options)=>{requests.push({url,redirect:options.redirect});return new Response(Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0]),{headers:{'content-type':'audio/mpeg'}});}});
 h.win.webContents.send=(channel,command)=>{if(channel==='reader:audio'&&command.type==='play')queueMicrotask(()=>h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:command.id,ok:true}));};
 h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fake-test-key'});
 const result=await settings(event,{action:'sample'});assert.equal(result.ok,true);
 assert.deepEqual(requests,[{url:'https://api.302.ai/302/audio/speech',redirect:'error'}]);
});
test('设置返回实际缓存字节与语速，非法语速不覆盖原设置',async t=>{
 const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 const before=await settings(event,{action:'get'});assert.equal(before.cacheBytes,0);assert.equal(before.rate,1);
 const bad=await settings(event,{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'',rate:99});assert.equal(bad.ok,false);
 assert.equal((await settings(event,{action:'get'})).engine,before.engine);
});
test('声音保存前等待可信书页确认，拒绝伪造响应并在失败时解除暂停准备',async t=>{const h=await setup(t),sent=[];h.view.webContents.send=(channel,value)=>sent.push({channel,value});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);const pending=settings(event,{action:'prepare-voice'});const prepare=sent.find(x=>x.channel==='reader:speech-settings-prepare');assert.ok(prepare);h.ipc.emit('reader:speech-settings-ready',{sender:h.win.webContents,senderFrame:h.win.webContents.mainFrame},{nonce:prepare.value,url:h.url,ready:true});let resolved=false;pending.then(()=>{resolved=true;});await new Promise(r=>setImmediate(r));assert.equal(resolved,false);h.ipc.emit('reader:speech-settings-ready',h.event(h.view.webContents),{nonce:prepare.value,url:h.url,ready:true});const result=await pending;assert.equal(result.ok,true);assert.equal(result.prepareToken,prepare.value);const failed=await settings(event,{action:'save',prepareToken:result.prepareToken,engine:'302',model:'bad/model',voice:'x'});assert.equal(failed.ok,false);assert.equal(sent.at(-1).channel,'reader:speech-settings-changed');assert.equal(sent.at(-1).value.reason,'voice');assert.equal(h.ipc.listenerCount('reader:speech-settings-ready'),0);});
test('按范围清理只允许可信书架，设置事务期间拒绝清理',async t=>{const h=await setup(t),sent=[];h.view.webContents.send=(channel,value)=>sent.push({channel,value});const handler=h.ipc.handlers.get('reader:precache'),scope={action:'clear-scope',url:h.url,chapter:'第一章'};assert.equal((await handler(h.event(h.view.webContents),scope)).ok,false);assert.equal((await handler(h.event(h.win.webContents),{...scope,url:'https://example.com'})).ok,false);assert.equal((await handler(h.event(h.win.webContents),{...scope,chapter:''})).ok,false);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),pending=settings(h.event(h.modal().webContents),{action:'prepare-voice'}),nonce=sent.find(x=>x.channel==='reader:speech-settings-prepare').value;const busy=await handler(h.event(h.win.webContents),scope);assert.equal(busy.ok,false);assert.match(busy.error,/暂停|停止/);h.ipc.emit('reader:speech-settings-ready',h.event(h.view.webContents),{nonce,url:h.url,ready:true});await pending;const clearing=handler(h.event(h.win.webContents),scope);const blocked=await handler(h.event(h.win.webContents),{action:'enqueue',url:h.url});assert.equal(blocked.ok,false);assert.match(blocked.error,/正在清理/);const cleared=await clearing;assert.equal(cleared.ok,true);assert.equal(cleared.removedPages,0);assert.equal(cleared.removedAudio,0);});
test('官方目录 IPC 仅向可信当前书页请求有界元数据并忽略伪造回复',async t=>{const h=await setup(t),sent=[];h.view.webContents.send=(channel,value)=>sent.push({channel,value});const handler=h.ipc.handlers.get('reader:catalog');assert.equal((await handler(h.event(h.view.webContents),h.url)).ok,false);assert.equal((await handler(h.event(h.win.webContents),'https://example.com')).ok,false);assert.equal((await handler(h.event(h.win.webContents),'https://weread.qq.com/web/reader/other')).ok,false);const pending=handler(h.event(h.win.webContents),h.url),nonce=sent.find(x=>x.channel==='reader:catalog-request').value,chapter={index:0,title:'测试章节',level:1,selected:true,locked:false};h.ipc.emit('reader:catalog-response',h.event(h.win.webContents),{nonce,url:h.url,result:{status:'ready',chapters:[chapter]}});let complete=false;pending.then(()=>complete=true);await new Promise(r=>setImmediate(r));assert.equal(complete,false);h.ipc.emit('reader:catalog-response',h.event(h.view.webContents),{nonce,url:h.url,result:{status:'ready',chapters:[{...chapter,extra:'隐私字段'}]}});const result=await pending;assert.equal(result.ok,true);assert.equal(result.chapters[0].title,'测试章节');assert.equal('extra' in result.chapters[0],false);assert.equal(h.ipc.listenerCount('reader:catalog-response'),0);});
test('真实主进程与生成 preload 握手后，系统声音保持暂停直到用户继续',async t=>{
 const {parseHTML}=require('linkedom'),h=await setup(t),renderer=new EventEmitter(),updates=[],spoken=[],events={};
 const {document,HTMLElement}=parseHTML('<html><body><main class="readerChapterContent">第一句。第二句。</main><button class="readerFooter_button">下一页</button><div class="readerCatalog"><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">测试章节</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">下一章节</div></div></li></ul></div></body></html>');HTMLElement.prototype.getClientRects=()=>[{}];HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:800,height:600});
 const create=document.createElement.bind(document);document.createElement=(...args)=>{const el=create(...args);if(args[0]==='div'){const attach=el.attachShadow.bind(el);el.attachShadow=options=>{const shadow=attach(options);queueMicrotask(()=>Object.defineProperty(shadow.getElementById('voice'),'value',{value:'0',writable:true}));return shadow;};}return el;};
 renderer.invoke=(channel,request)=>h.ipc.handlers.get(channel)(h.event(h.view.webContents),request);renderer.send=(channel,value)=>{if(channel==='reader:panel-state')updates.push(value);else h.ipc.emit(channel,h.event(h.view.webContents),value);};h.view.webContents.send=(channel,value)=>renderer.emit(channel,{},value);
 const synth={getVoices:()=>[{lang:'zh-CN',name:'测试系统声音',localService:true}],addEventListener(){},cancel(){},pause(){},resume(){},speak(u){spoken.push(u);}};
 const context={require:name=>name==='electron'?{ipcRenderer:renderer}:require(name),document,location:{origin:'https://weread.qq.com',pathname:'/web/reader/book',href:h.url},window:{speechSynthesis:synth,requestAnimationFrame:fn=>fn(),addEventListener:(name,fn)=>events[name]=fn},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},MutationObserver:class{observe(){}disconnect(){}},getComputedStyle:()=>({display:'block',visibility:'visible'}),setTimeout,clearTimeout,Date};vm.createContext(context);vm.runInContext(fs.readFileSync('desktop/reader-preload.cjs','utf8'),context);events.DOMContentLoaded();await new Promise(r=>setImmediate(r));const catalog=await h.ipc.handlers.get('reader:catalog')(h.event(h.win.webContents),h.url);assert.equal(catalog.ok,true);assert.equal(catalog.chapters[0].title,'测试章节');const check=h.ipc.handlers.get('reader:chapter-check');assert.equal((await check(h.event(h.view.webContents),{url:h.url,token:catalog.token,index:1})).ok,false);assert.equal((await check(h.event(h.win.webContents),{url:h.url,token:catalog.token,index:1})).ok,true);const checks=[];h.ipc.on('reader:chapter-check-response',(_event,value)=>checks.push(value));renderer.emit('reader:chapter-check',{}, {nonce:'first',token:catalog.token,index:1});assert.equal(checks.at(-1).ok,true);renderer.emit('reader:chapter-check',{}, {nonce:'bad',token:'old',index:1});assert.equal(checks.at(-1).ok,false);document.querySelectorAll('.readerCatalog_list_item_title_text')[1].textContent='目录已改变';renderer.emit('reader:chapter-check',{}, {nonce:'stale',token:catalog.token,index:1});assert.equal(checks.at(-1).ok,false);assert.equal((await check(h.event(h.win.webContents),{url:h.url,token:catalog.token,index:1})).ok,false);await context.WeReadApplyPanel({action:'start'});for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));assert.equal(spoken.length,1);await context.WeReadApplyPanel({action:'pause'});
 h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents),prepared=await settings(event,{action:'prepare-voice'});assert.equal(prepared.ok,true);const saved=await settings(event,{action:'save',prepareToken:prepared.prepareToken,engine:'system',model:'doubao',voice:'test'});assert.equal(saved.ok,true);for(let i=0;i<3;i++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.equal(spoken.length,1);spoken[0].onend();assert.equal(updates.at(-1).state,'paused');await context.WeReadApplyPanel({action:'resume'});for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));assert.equal(spoken.length,2);assert.equal(updates.at(-1).state,'speaking');await context.WeReadApplyPanel({action:'pause'});const fresh=await h.ipc.handlers.get('reader:catalog')(h.event(h.win.webContents),h.url),rows=document.querySelectorAll('.readerCatalog_list_item');rows[1].querySelector('.readerCatalog_list_item_inner').onclick=()=>{rows[0].classList.remove('readerCatalog_list_item_selected');rows[1].classList.add('readerCatalog_list_item_selected');document.querySelector('main').textContent='下一章节正文。';};const switched=await h.ipc.handlers.get('reader:chapter-jump')(h.event(h.win.webContents),{url:h.url,token:fresh.token,index:1});assert.equal(switched.ok,true);assert.equal(updates.at(-1).state,'paused');assert.equal(spoken.length,2);await context.WeReadApplyPanel({action:'resume'});assert.equal(spoken.length,3);assert.equal(spoken[2].text,'下一章节正文。');await context.WeReadApplyPanel({action:'stop'});
});
test('暂停中调整语速通过可信 IPC 更新当前音频并拒绝旧作业',async t=>{const {wave}=require('./helpers/audio.cjs'),sent=[],h=await setup(t,{netFetch:async()=>new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(2).toString('base64'),mimeType:'audio/wav'}}]}}]}))});h.win.webContents.send=(channel,value)=>{if(channel==='reader:audio')sent.push(value);};h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech'),event=h.event(h.view.webContents);await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-key'});await speech(event,{action:'begin',url:h.url,text:'测试正文。',token:3});const playing=speech(event,{action:'speak',url:h.url,token:3,index:0,rate:1});const audioDeadline=Date.now()+2000;while(!sent.some(x=>x.type==='play')&&Date.now()<audioDeadline)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(sent.some(x=>x.type==='play'));await speech(event,{action:'pause',url:h.url});assert.equal((await speech(event,{action:'rate',url:h.url,token:2,rate:1.5})).ok,false);assert.equal((await speech(event,{action:'rate',url:h.url,token:3,rate:1.5})).ok,true);assert.equal(sent.at(-1).type,'rate');assert.equal(sent.at(-1).rate,1.5);await speech(event,{action:'cancel',url:h.url});await playing;});

test('返回本机书架时停止后台定位检查，不留下取页窗口',async t=>{
 let observed;
 const h=await setup(t,{readAhead:async function*({signal}){observed=signal;await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));throw new DOMException('已取消','AbortError');}});
 const pending=h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'已核对正文。'});
 h.host.stop();assert.equal(observed.aborted,true);assert.equal((await pending).ok,false);
});
test('Agent 配置仅本地设置可改，正文 IPC 仅当前阅读主框架可调，密钥独立且不回显',async t=>{
 const calls=[],h=await setup(t,{netFetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0,1],joiners:['']}],omit:[]})}}]}));}});h.host.openSettings();
 const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents),layout=h.ipc.handlers.get('reader:layout');assert.equal(typeof layout,'function');
 assert.equal((await settings(h.event(h.view.webContents),{action:'save-layout',enabled:true,baseURL:'https://wrong.example/v1',model:'bad',apiKey:'private-wrong'})).ok,false);
 const saved=await settings(event,{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'custom-agent',apiKey:'independent-agent-key'});assert.equal(saved.ok,true);assert.equal(saved.hasKey,true);assert.equal(JSON.stringify(saved).includes('independent-agent-key'),false);
 assert.equal((await layout(h.event(h.win.webContents),{action:'format',url:h.url,text:'自编\n段落。',token:1})).ok,false);
 const result=await layout(h.event(h.view.webContents),{action:'format',url:h.url,text:'自编\n段落。',token:1,baseURL:'https://wrong.example/v1'});assert.equal(result.ok,true);assert.equal(result.text,'自编段落。');assert.equal(calls[0].url,'https://layout.example/v1/chat/completions');assert.equal(calls[0].options.headers.Authorization,'Bearer independent-agent-key');
});
test('启用正文 Agent 后检查预取仍只验证原始定位，不发送任何模型请求',async t=>{
 let network=0,anchor;const h=await setup(t,{netFetch:async()=>{network++;throw new Error('must not request');},readAhead:async function*(request){anchor=request.text;yield {number:2,url:request.url,text:'下一页原文。'};}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings');await settings(h.event(h.modal().webContents),{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'custom',apiKey:'fixture-only'});
 const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'原始断\n行。'});assert.equal(result.ok,true);assert.equal(anchor,'原始断\n行。');assert.equal(network,0);
});
test('保存后独立 Agent 测试不被书页配置通知触发的普通取消误杀',async t=>{
 let finish;const h=await setup(t,{netFetch:async()=>new Promise(resolve=>finish=()=>resolve(new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0,1],joiners:['']}],omit:[]})}}]}))))});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save-layout',enabled:true,baseURL:'https://agent.example/v1',model:'fixture',apiKey:'test-only'});const testing=settings(event,{action:'test-layout'});await new Promise(r=>setImmediate(r));
 await h.ipc.handlers.get('reader:layout')(h.event(h.view.webContents),{action:'cancel',url:h.url});await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'cancel',url:h.url});finish();assert.equal((await testing).ok,true);
});

test('已授权的自动翻页全导航保留缓存，普通导航仍取消',async t=>{const h=await setup(t,{readAhead:async function*(){}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech');await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fake-test-key'});const event=h.event(h.view.webContents);await speech(event,{action:'begin',url:h.url,text:'第一页。',token:1});assert.equal((await speech(event,{action:'prepare-turn',url:h.url,token:1,auto:true,prebuffer:true})).ok,true);h.view.webContents.emit('did-start-navigation',{},h.url,false,true);const state=await speech(event,{action:'status',url:h.url});assert.equal(state.continuation.auto,true);await speech(event,{action:'cancel',url:h.url});assert.equal((await speech(event,{action:'status',url:h.url})).continuation,null);});

test('阅读排版失败只回退本地有序正文且不重试，设置测试仍严格报告错误',async t=>{let count=0;const h=await setup(t,{netFetch:async()=>{count++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0],joiners:[]}],omit:[]})}}]}));}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);await settings(event,{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'fixture',apiKey:'fixture-key'});const read=await h.ipc.handlers.get('reader:layout')(h.event(h.view.webContents),{action:'format',url:h.url,text:'第一段原文，\n第二段原文。',token:3});assert.equal(read.ok,true);assert.equal(read.agent,false);assert.equal(read.fallback,true);assert.equal((await settings(event,{action:'get-layout'})).readingFallback,true);assert.equal(read.text.replace(/\s/g,''),'第一段原文，第二段原文。');assert.equal(count,1);const strict=await settings(event,{action:'test-layout'});assert.equal(strict.ok,false);assert.match(strict.error,/完整性/);assert.equal(count,2);assert.equal((await settings(event,{action:'get-layout'})).readingFallback,true);const disabled=await settings(event,{action:'save-layout',enabled:false,baseURL:'https://layout.example/v1',model:'fixture'});assert.equal(disabled.readingFallback,false);});

test('独立预取检查复用同一临时租约读取到10页，结束后取消释放且不合成',async t=>{const requests=[];let network=0;const h=await setup(t,{netFetch:async()=>{network++;throw new Error('must not request');},readAhead:async function*(request){requests.push(request);for(let n=request.page+1;n<=request.last;n++)yield {number:n,url:request.url,text:`原文${n}。`};}});const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'原文1。'});assert.equal(result.ok,true);assert.equal(result.pages,9);assert.equal(requests.length,2);assert.equal(requests[1].page,6);assert.equal(requests[1].last,10);assert.equal(requests[1].text,'原文6。');assert.equal(requests[0].ownerSignal,requests[1].ownerSignal);assert.equal(requests[0].ownerSignal.aborted,true);assert.equal(network,0);});


test('后台取页使用普通隐藏窗口保留相同缩放，避免离屏Canvas渲染差异',async t=>{const h=await setup(t,{readAheadFactory:({open,close})=>async function*(request){const worker=await open(request.url,request.signal,request.ownerSignal);try{assert.notEqual(worker.options.webPreferences.offscreen,true);assert.equal(worker.options.show,false);assert.equal(worker.options.width,1000);assert.equal(worker.options.height,700);yield {number:2,url:request.url,text:'自编后页。'};}finally{close(worker);}}});const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'自编当前页。'});assert.equal(result.ok,true,result.error);assert.equal(h.modal().isDestroyed(),true);});

test('仅本地主框架可提交拖动和进度，旧页/非法/网页请求拒绝且不生成',async t=>{const h=await setup(t),seek=h.ipc.handlers.get('reader:seek-audio');assert.equal(typeof seek,'function');const web=h.event(h.view.webContents),shell=h.event(h.win.webContents);assert.equal((await seek(web,{id:'x',seconds:1})).ok,false);assert.equal((await seek({sender:h.win.webContents,senderFrame:{url:h.win.webContents.mainFrame.url}},{id:'x',seconds:1})).ok,false);for(const request of [{id:'x',seconds:NaN},{id:'x',seconds:-1},{id:'old',seconds:5},null])assert.equal((await seek(shell,request)).ok,false);h.ipc.emit('reader:audio-progress',web,{id:'x',time:1,duration:2});});

test('真实IPC链路发布本页秒数，可信拖动转发固定命令且停止注销进度监听',async t=>{const {wave}=require('./helpers/audio.cjs'),sent=[];const h=await setup(t,{netFetch:async()=>new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(10).toString('base64'),mimeType:'audio/wav'}}]}}]}))});h.win.webContents.send=(channel,value)=>sent.push({channel,value});h.view.webContents.send=(channel,value)=>sent.push({channel,value});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech'),event=h.event(h.view.webContents);await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'});await speech(event,{action:'begin',url:h.url,text:'自编测试。',token:1});const playing=speech(event,{action:'speak',url:h.url,token:1,index:0});while(!sent.some(c=>c.channel==='reader:audio'&&c.value.type==='play'))await new Promise(r=>setImmediate(r));const audio=sent.find(c=>c.channel==='reader:audio'&&c.value.type==='play').value;h.ipc.emit('reader:audio-progress',h.event(h.win.webContents),{id:audio.id,time:3,duration:10,paused:false});const timeline=sent.filter(c=>c.channel==='reader:timeline').at(-1).value;assert.equal(timeline.elapsed,3);assert.equal(timeline.duration,10);const seek=await h.ipc.handlers.get('reader:seek-audio')(h.event(h.win.webContents),{id:timeline.id,seconds:4});assert.equal(seek.ok,true);const command=sent.filter(c=>c.channel==='reader:panel-command').at(-1).value;assert.equal(command.action,'seek-audio');assert.equal(command.seconds,4);const lyrics=sent.filter(c=>c.channel==='reader:lyrics').at(-1)?.value;assert.equal(lyrics?.cues[0].text,'自编测试。');const click=await h.ipc.handlers.get('reader:seek-audio')(h.event(h.win.webContents),{id:timeline.id,index:0});assert.equal(click.ok,true);const jump=sent.filter(c=>c.channel==='reader:panel-command').at(-1).value;assert.equal(jump.index,0);assert.equal(Object.hasOwn(jump,'seconds'),false);await speech(event,{action:'cancel',url:h.url});await playing;h.host.dispose();assert.equal(h.ipc.listenerCount('reader:audio-progress'),0);});

test('无效Breeze预设在任何配置写入前拒绝，网页不能读取资源目录或选择表',async t=>{const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents),before=await settings(event,{action:'get'});const bad=await settings(event,{action:'save',engine:'breeze',model:'doubao',voice:'test',breezeRoot:'/invalid',breezeVoiceId:'not-a-preset',apiKey:''});assert.equal(bad.ok,false);assert.match(bad.error,/预设/);const after=await settings(event,{action:'get'});assert.equal(after.breeze.voiceId,before.breeze.voiceId);const speech=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(speech.breezeVoice.id,'original');assert.equal(Object.hasOwn(speech.breezeVoice,'root'),false);assert.equal(Object.hasOwn(speech.breezeVoice,'voices'),false);});

test('Breeze云端保存和连接走独立密钥，302配置保留且网页只见当前音色状态',async t=>{const requests=[],h=await setup(t,{netFetch:async(url,init)=>{requests.push({url,init});return new Response(JSON.stringify({voice_id:'voc_xeh3w54cqvnp',name:'连接测试音色'}),{headers:{'content-type':'application/json'}});}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);await settings(event,{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture302-only'});const saved=await settings(event,{action:'save',engine:'breeze-api',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'',breezeAPIKey:'fixture-breeze-only',breezeAPIVoice:'voc_xeh3w54cqvnp'});assert.equal(saved.ok,true);assert.equal(saved.model,'gemini-3.8-flash-tts');assert.equal(saved.voice,'Kore');assert.equal(saved.breezeAPI.hasKey,true);assert.equal(JSON.stringify(saved).includes('fixture-breeze-only'),false);assert.equal((await settings(event,{action:'check-breeze-api'})).ok,true);assert.equal(requests[0].init.headers['xi-api-key'],'fixture-breeze-only');assert.equal(requests[0].init.headers.Authorization,undefined);const state=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(state.engine,'breeze-api');assert.equal(state.voice,'voc_xeh3w54cqvnp');assert.equal(state.model,'breeze-tts-2');assert.equal(JSON.stringify(state).includes('fixture-'),false);await settings(event,{action:'clear-key',engine:'breeze-api'});assert.equal((await settings(event,{action:'get'})).breezeAPI.hasKey,false);assert.equal((await settings(event,{action:'get'})).hasKey,true);});
test('无效全局配置不得先覆盖独立Breeze API密钥',async t=>{const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings');const result=await settings(h.event(h.modal().webContents),{action:'save',engine:'breeze-api',model:'bad/model',voice:'Kore',breezeAPIKey:'fixture-do-not-save',breezeAPIVoice:'voc_xeh3w54cqvnp'});assert.equal(result.ok,false);assert.equal(fs.existsSync(path.join(h.dir,'breeze-api-settings.json')),false);});
test('Meoo云端独立加密保存Cookie、连接检查、试听与清理互不污染其他渠道',async t=>{
 const audio=Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0]),requests=[];
 const h=await setup(t,{netFetch:async(url,init={})=>{
  requests.push({url,init});
  if(url==='https://meoo.com/api/v1/ai-studio/assets/counts')return new Response(JSON.stringify({success:true,data:{all:2}}),{headers:{'content-type':'application/json'}});
  if(url==='https://meoo.com/api/v1/ai-studio/capabilities')return new Response(JSON.stringify({success:true,data:{kinds:[{kind:'speech',models:[{id:'qwen-audio-3.0-tts-plus',label:'Qwen TTS 3.0 Plus',inputProfiles:{'audio-speech':{params:[{key:'voice',options:[{value:'female-warm',label:'温暖女声'}]}]}}}]}]}}),{headers:{'content-type':'application/json'}});
  if(url==='https://meoo.com/api/v1/ai-studio/tasks'&&init.method==='POST')return new Response(JSON.stringify({success:true,data:{id:'501',status:'succeeded',resultUrls:['https://g.cdn.meoo.host/no-project/ai-audio/speech-501.mp3']}}),{headers:{'content-type':'application/json'}});
  if(url==='https://g.cdn.meoo.host/no-project/ai-audio/speech-501.mp3')return new Response(audio,{headers:{'content-type':'audio/mpeg'}});
  throw new Error('unexpected '+url);
 }});
 h.win.webContents.send=(channel,command)=>{if(channel==='reader:audio'&&command.type==='play')queueMicrotask(()=>h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:command.id,ok:true}));};
 h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture302-only'});
 const saved=await settings(event,{action:'save',engine:'meoo',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'',meooCookie:'sid=fixture-meoo-only',meooModel:'qwen-audio-3.0-tts-plus',meooVoice:'female-warm'});
 assert.equal(saved.ok,true);
 assert.equal(saved.meoo.hasKey,true);
 assert.equal(JSON.stringify(saved).includes('fixture-meoo-only'),false);
 assert.equal((await settings(event,{action:'check-meoo'})).ok,true);
 assert.equal((await settings(event,{action:'sample'})).ok,true);
 assert.equal(requests.at(-1).init.headers?.Cookie,undefined);
 const state=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});
 assert.equal(state.engine,'meoo');
 assert.equal(state.model,'qwen-audio-3.0-tts-plus');
 assert.equal(state.voice,'female-warm');
 assert.equal(state.voiceName,'温暖女声');
 assert.equal(Object.hasOwn(state,'models'),false);
 assert.equal(JSON.stringify(state).includes('fixture-'),false);
 const badSave=await settings(event,{action:'save',engine:'meoo',model:'bad/model',voice:'Kore',meooCookie:'sid=should-not-overwrite',meooModel:'qwen-audio-3.0-tts-plus',meooVoice:'female-warm'});
 assert.equal(badSave.ok,false);
 await settings(event,{action:'clear-key',engine:'meoo'});
 const afterClear=await settings(event,{action:'get'});
 assert.equal(afterClear.meoo.hasKey,false);
 assert.equal(afterClear.hasKey,true);
});

test('后续缓存重试仅接受本地可信界面的有效当前页请求，关闭后注销',async t=>{const h=await setup(t),retry=h.ipc.handlers.get('reader:retry-ahead');assert.equal(typeof retry,'function');for(const event of [h.event(h.view.webContents),{sender:h.win.webContents,senderFrame:{url:h.win.webContents.mainFrame.url}}])assert.equal((await retry(event,'page')).ok,false);for(const id of ['',null,'x'.repeat(101),'stale'])assert.equal((await retry(h.event(h.win.webContents),id)).ok,false);h.host.dispose();assert.equal(h.ipc.handlers.has('reader:retry-ahead'),false);});


test('暂停本地 Breeze 快速换声只允许可信界面，保持暂停并验证最新状态',async t=>{
 const {publicVoices,getVoice}=require('../desktop/breeze-voices.cjs');let panel;class FakeBreeze{constructor(){this.root='/fixture';this.voiceId='original';}paths(){return {};}cancel(){}dispose(){}async configure(root,id){this.root=root;this.voiceId=id;}voicePublic(){const v=getVoice(this.voiceId);return {id:v.id,name:v.name,cacheVoice:v.cacheVoice};}info(){return {root:this.root,voiceId:this.voiceId,voices:publicVoices(),ready:true};}}
 const h=await setup(t,{BreezeClass:FakeBreeze,getPanel:()=>panel});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),settingEvent=h.event(h.modal().webContents);const saved=await settings(settingEvent,{action:'save',engine:'breeze',model:'doubao',voice:'test',breezeRoot:'/fixture',breezeVoiceId:'original'});assert.equal(saved.ok,true);
 panel={url:h.url,state:'paused',engine:'breeze'};const quick=h.ipc.handlers.get('reader:quick-breeze-voice'),shellEvent=h.event(h.win.webContents);assert.equal((await quick(h.event(h.view.webContents),{action:'list'})).ok,false);assert.equal((await quick(shellEvent,{action:'list'})).voices.length,21);assert.equal((await quick(shellEvent,{action:'select',id:'invalid'})).ok,false);
 const messages=[];h.view.webContents.send=(channel,value)=>{messages.push({channel,value});if(channel==='reader:speech-settings-prepare')h.ipc.emit('reader:speech-settings-ready',h.event(h.view.webContents),{nonce:value,url:h.url,ready:true});};const changed=await quick(shellEvent,{action:'select',id:'night-f'});assert.equal(changed.ok,true);assert.equal(changed.current,'night-f');assert.ok(messages.some(message=>message.channel==='reader:speech-settings-changed'&&message.value?.reason==='voice'));assert.equal(messages.some(message=>message.value?.action==='resume'),false);panel={...panel,state:'speaking'};assert.equal((await quick(shellEvent,{action:'select',id:'original'})).ok,false);h.host.dispose();assert.equal(h.ipc.handlers.has('reader:quick-breeze-voice'),false);
});

test('快速换声的握手期间朗读变化不会提交预设，失败时恢复暂停保护',async t=>{const {getVoice}=require('../desktop/breeze-voices.cjs');let panel,changed=0,prepare;class FakeBreeze{constructor(){this.root='/fixture';this.voiceId='original';}paths(){}cancel(){}dispose(){}async configure(root,id){this.root=root;this.voiceId=id;changed++;}voicePublic(){const v=getVoice(this.voiceId);return {id:v.id,name:v.name,cacheVoice:v.cacheVoice};}info(){return {root:this.root,voiceId:this.voiceId,voices:[],ready:true};}}const h=await setup(t,{BreezeClass:FakeBreeze,getPanel:()=>panel});h.host.openSettings();await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'save',engine:'breeze',model:'doubao',voice:'test',breezeRoot:'/fixture',breezeVoiceId:'original'});panel={url:h.url,state:'paused',engine:'breeze'};h.view.webContents.send=(channel,value)=>{if(channel==='reader:speech-settings-prepare')prepare=value;};const quick=h.ipc.handlers.get('reader:quick-breeze-voice'),pending=quick(h.event(h.win.webContents),{action:'select',id:'night-f'});assert.ok(prepare);assert.equal((await quick(h.event(h.win.webContents),{action:'select',id:'steady-m'})).ok,false);panel={...panel,state:'speaking'};h.ipc.emit('reader:speech-settings-ready',h.event(h.view.webContents),{nonce:prepare,url:h.url,ready:true});const result=await pending;assert.equal(result.ok,false);assert.match(result.error,/状态已变化/);assert.equal(changed,1);});

test('主进程将当前音频生成等待发布到时间轴，暂停期间就绪不自动播放',async t=>{const {wave}=require('./helpers/audio.cjs'),sent=[];let release;const h=await setup(t,{netFetch:()=>new Promise(resolve=>release=()=>resolve(new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(1).toString('base64'),mimeType:'audio/wav'}}]}}]}))))});h.win.webContents.send=(channel,value)=>sent.push({channel,value});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech'),event=h.event(h.view.webContents);await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'});await speech(event,{action:'begin',url:h.url,text:'测试正文。',token:1});const playing=speech(event,{action:'speak',url:h.url,token:1,index:0});while(!sent.some(message=>message.channel==='reader:timeline'&&message.value?.preparing===true)||!release)await new Promise(r=>setImmediate(r));await speech(event,{action:'pause',url:h.url});release();while(!sent.some(message=>message.channel==='reader:audio'&&message.value?.type==='play'))await new Promise(r=>setImmediate(r));const audio=sent.find(message=>message.channel==='reader:audio'&&message.value?.type==='play').value;assert.equal(audio.paused,true);assert.equal(sent.filter(message=>message.channel==='reader:timeline').at(-1).value.preparing,false);h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:audio.id,ok:true});assert.equal((await playing).ok,true);});

test('官方目录快照仅保存可信响应，不保存阅读权限或选中状态',async t=>{const h=await setup(t),sent=[];h.view.webContents.send=(channel,value)=>sent.push({channel,value});const handler=h.ipc.handlers.get('reader:catalog'),pending=handler(h.event(h.win.webContents),h.url),nonce=sent.find(x=>x.channel==='reader:catalog-request').value;h.ipc.emit('reader:catalog-response',h.event(h.win.webContents),{nonce,url:h.url,result:{status:'ready',chapters:[{index:0,title:'伪造目录',level:1,selected:true,locked:false}]}});const chapters=[{index:0,title:'第一卷',level:1,selected:true,locked:false},{index:1,title:'第一章',level:2,selected:false,locked:true}];h.ipc.emit('reader:catalog-response',h.event(h.view.webContents),{nonce,url:h.url,result:{status:'ready',chapters}});assert.equal((await pending).ok,true);const saved=await h.ipc.handlers.get('reader:precache')(h.event(h.win.webContents),{action:'cache-chapters',url:h.url});assert.deepEqual(JSON.parse(JSON.stringify(saved.savedCatalog.chapters)),[{index:0,title:'第一卷',level:1},{index:1,title:'第一章',level:2}]);assert.doesNotMatch(JSON.stringify(saved.savedCatalog),/伪造目录|selected|locked/);assert.equal((await h.ipc.handlers.get('reader:precache')(h.event(h.view.webContents),{action:'cache-chapters',url:h.url})).ok,false);});
test('设置接口返回正在运行应用的版本',async t=>{const h=await setup(t);h.host.openSettings();const result=await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'get'});assert.equal(result.version,'0.0.15-test');});

test('书架等隐藏视图状态下后台预缓存仍按阅读器视口与缩放建立窗口，确保可命中正文缓存',async t=>{
 const h=await setup(t,{bounds:{x:0,y:98,width:1,height:1},zoomFactor:1,getReaderViewport:()=>({width:1240,height:614,zoom:.5})});
 h.host.openSettings();
 await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'});
 const enqueued=await h.ipc.handlers.get('reader:precache')(h.event(h.win.webContents),{action:'enqueue',url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kb39325a03158b3967a0e58a',title:'测试书',scope:{mode:'pages',count:1},confirmCloudFee:true});
 assert.equal(enqueued.ok,true);
 for(let i=0;i<50&&h.windows.length<2;i++)await new Promise(r=>setTimeout(r,20));
 const worker=h.windows.find(w=>w.options?.show===false);
 assert.ok(worker);
 assert.equal(worker.options.width,1240);
 assert.equal(worker.options.height,614);
 assert.equal(worker.zooms[0],.5);
});

test('前台朗读整理的书页与非试听音频自动写入持久缓存，试听不写入书架',async t=>{
 const {wave}=require('./helpers/audio.cjs');
 const h=await setup(t,{netFetch:async()=>new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(2).toString('base64'),mimeType:'audio/wav'}}]}}]}))});
 h.win.webContents.send=(channel,command)=>{if(channel==='reader:audio'&&command.type==='play')queueMicrotask(()=>h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:command.id,ok:true}));};
 h.view.webContents.getTitle=()=>'测试书 - 第一章 - 作者 - 微信读书';
 h.host.openSettings();
 await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'});
 await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'sample'});
 const precache=h.ipc.handlers.get('reader:precache'),shellEv=h.event(h.win.webContents);
 assert.deepEqual((await precache(shellEv,{action:'library'})).books,[]);
 const speech=h.ipc.handlers.get('reader:speech'),readerEv=h.event(h.view.webContents);
 await speech(readerEv,{action:'begin',url:h.url,chapter:'第一章',text:'前台朗读自编正文。',rawText:'前台朗读自编正文。',token:1});
 await speech(readerEv,{action:'speak',url:h.url,token:1,index:0,rate:1});
 await new Promise(r=>setTimeout(r,80));
 const lib=await precache(shellEv,{action:'library'});
 assert.equal(lib.books.length,1);
 assert.equal(lib.books[0].title,'测试书');
 assert.equal(lib.books[0].segments,1);
 const ch=await precache(shellEv,{action:'cache-chapters',url:h.url});
 assert.equal(ch.chapters.length,1);
 assert.equal(ch.chapters[0].title,'第一章');
 assert.equal(ch.chapters[0].currentSegments,1);
});

test('系统语音模式下加入预缓存队列返回明确提示而非误索取302密钥',async t=>{
 const h=await setup(t);
 h.host.openSettings();
 await h.ipc.handlers.get('reader:speech-settings')(h.event(h.modal().webContents),{action:'save',engine:'system',model:'doubao',voice:'test'});
 const res=await h.ipc.handlers.get('reader:precache')(h.event(h.win.webContents),{action:'enqueue',url:h.url,title:'系统语音测试书'});
 assert.equal(res.ok,false);
 assert.match(res.error,/系统语音/);
 assert.doesNotMatch(res.error,/302 API Key/);
});

test('只有本地桌面界面可请求手机同步，拒绝当前未暂停的书页',async t=>{
 const h=await setup(t);
 const mobile=h.ipc.handlers.get('reader:mobile-listen');
 assert.equal(typeof mobile,'function');
 const request={action:'sync',source:'current',url:h.url,title:'测试书',origin:'https://sync.example',key:'unneeded-fixture-test-secret'};
 assert.equal((await mobile(h.event(h.view.webContents),request)).ok,false);
 const result=await mobile(h.event(h.win.webContents),request);
 assert.equal(result.ok,false);
 assert.match(result.error,/暂停/);
 const settings=await mobile(h.event(h.win.webContents),{action:'get'});
 assert.equal(settings.ok,true);
 assert.equal(settings.hasKey,false);
 assert.equal(settings.key,undefined);
});

test('从桌面书籍详情同步真实落盘的音频，生成手机链接和二维码',async t=>{
 const {BookCacheManager}=require('../desktop/book-cache.cjs');
 const {createMobileSyncServer}=require('../sync/mobile-sync-server.cjs');
 const {wave}=require('./helpers/audio.cjs');
 let manager,clipboardText;
 class FixtureManager extends BookCacheManager{constructor(options){super(options);manager=this;}}
 const h=await setup(t,{BookCacheClass:FixtureManager,clipboard:{writeText(value){clipboardText=value;}}});
 const adminKey='fixture-mobile-sync-secret-1234';
 const server=createMobileSyncServer({directory:path.join(h.dir,'sync-server'),adminKey});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;

 h.host.openSettings();
 const speechSettings=h.ipc.handlers.get('reader:speech-settings');
 const configured=await speechSettings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fixture-only'});
 assert.equal(configured.ok,true,configured.error);
 const text='样本正文。',chapter='测试章';
 await manager.store.savePage({url:h.url,chapter,text});
 await manager.store.writeAudio({book:'/web/reader/book',chapter,text,engine:'302',model:'doubao',voice:'test'},wave());

 const mobile=h.ipc.handlers.get('reader:mobile-listen'),event=h.event(h.win.webContents);
 const published=await mobile(event,{action:'sync',source:'book',url:h.url,title:'测试书',origin,key:adminKey});
 assert.equal(published.ok,true,published.error);
 assert.match(published.qr,/^data:image\/gif;base64,/);
 const readerKey=new URLSearchParams(new URL(published.url).hash.slice(1)).get('key');
 assert.ok(readerKey);
 assert.equal((await mobile(event,{action:'copy'})).ok,true);
 assert.equal(clipboardText,published.url);
 const settings=await mobile(event,{action:'get'});
 assert.equal(settings.origin,origin);
 assert.equal(settings.hasKey,true);
 assert.equal(fs.readFileSync(path.join(h.dir,'mobile-sync.json'),'utf8').includes(adminKey),false);

 const response=await fetch(origin+'/api/session',{headers:{Authorization:'Bearer '+readerKey}});
 assert.equal(response.status,200);
 const session=await response.json();
 assert.equal(session.pages[0].segments[0].text,text);
 assert.equal(session.pages[0].segments[0].ready,true);
});

test('缓存设置启用后台同步后自动发布已有书籍，拒绝阅读网页发起配置',async t=>{
 const {setTimeout:delay}=require('node:timers/promises');
 const {BookCacheManager}=require('../desktop/book-cache.cjs');
 const {createMobileSyncServer}=require('../sync/mobile-sync-server.cjs');
 const {mobileBookID}=require('../desktop/mobile-sync-client.cjs');
 const {wave}=require('./helpers/audio.cjs');
 let manager;
 class FixtureManager extends BookCacheManager{constructor(options){super(options);manager=this;}}
 const h=await setup(t,{BookCacheClass:FixtureManager});
 const adminKey='fixture-auto-sync-secret-1234';
 const server=createMobileSyncServer({directory:path.join(h.dir,'auto-server'),adminKey,libraryPassphrase:'fixture-private-library'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;
 h.host.openSettings('cache');
 const update=h.ipc.handlers.get('reader:speech-settings');
 const event=h.event(h.modal().webContents);
 await update(event,{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fixture-only'});
 const book='/web/reader/book',text='自动同步测试用正文。';
 await manager.store.savePage({url:h.url,title:'测试书',chapter:'第一章',text});
 await manager.store.writeAudio({book,chapter:'第一章',text,engine:'302',model:'doubao',voice:'test'},wave());
 const request={action:'save-mobile-auto',enabled:true,origin,key:adminKey};
 assert.equal((await update(h.event(h.view.webContents),request)).ok,false);
 const enabled=await update(event,request);
 assert.equal(enabled.ok,true,enabled.error);
 assert.equal(enabled.hasKey,true);
 const resource=origin+'/api/sync/books/'+mobileBookID(book)+'/manifest';
 let publication;
 for(let attempts=0;attempts<100;attempts++){
  const response=await fetch(resource,{headers:{Authorization:'Bearer '+adminKey}});
  if(response.ok){publication=await response.json();break;}
  await delay(50);
 }
 assert.ok(publication);
 assert.equal(publication.pages[0].segments[0].text,text);
 assert.equal(publication.pages[0].segments[0].ready,true);
 assert.equal((await update(event,{action:'save-mobile-auto',enabled:false})).status.enabled,false);
 assert.equal(fs.readFileSync(path.join(h.dir,'mobile-sync.json'),'utf8').includes(adminKey),false);
});
