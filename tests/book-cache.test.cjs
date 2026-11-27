'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {parseHTML}=require('linkedom');
const {PersistentAudioStore,SynthesisScheduler,BookCacheManager,createBookCrawler,GB}=require('../desktop/book-cache.cjs');
const {AudioCache}=require('../desktop/audio-cache.cjs');
const {SpeechSession}=require('../desktop/speech-session.cjs');

function makeWav(samplesCount=2400){
 const dataBytes=samplesCount*2,header=Buffer.alloc(44),pcm=Buffer.alloc(dataBytes);
 header.write('RIFF');header.writeUInt32LE(36+dataBytes,4);header.write('WAVEfmt ',8);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
 header.writeUInt32LE(24000,24);header.writeUInt32LE(48000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
 header.write('data',36);header.writeUInt32LE(dataBytes,40);
 return Buffer.concat([header,pcm]);
}

test('预缓存队列完成本章文字与语音落盘，重启可恢复并在 SpeechSession 离线直接命中',async(t)=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-book-cache-'));
 const tempSessionDir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-session-cache-'));
 t.after(async()=>{await fsp.rm(dir,{recursive:true,force:true});await fsp.rm(tempSessionDir,{recursive:true,force:true});});

 let synthCalls=0;
 const wav=makeWav(4800);
 const manager=new BookCacheManager({
  dir,
  getVoiceConfig:()=>({engine:'breeze',model:'Breeze-TTS-2-4bit',voice:'narration-seed42-v1',label:'原声旁白'}),
  synthesize:async()=>{synthCalls++;return wav;},
  formatPage:async({text})=>({text:text.trim(),agent:false,fallback:false}),
  crawlPages:async function*(){
   yield {url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a',title:'活着',chapter:'第四章',text:'第一段自编测试文字。'};
   yield {url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a',title:'活着',chapter:'第四章',text:'第二段自编测试文字。'};
  }
 });

 await manager.enqueue({url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a',title:'活着',author:'余华',chapter:'第四章',scope:{mode:'chapter',count:1}});
 for(let i=0;i<50&&manager.public().tasks[0]?.status!=='completed';i++)await new Promise(r=>setTimeout(r,20));
 const snap=manager.public();
 assert.equal(snap.tasks[0].status,'completed');
 assert.equal(snap.tasks[0].progress,100);
 assert.equal(synthCalls,2);
 assert.ok(snap.storage.audioBytes>=wav.length*2);
 assert.ok(snap.storage.textBytes>0);
 await manager.store.tail;

 // Reopen persistent store and verify SpeechSession hits cached page & audio without synthesizing again
 const reopenedStore=new PersistentAudioStore({dir,getCapBytes:()=>5*GB});
 const audioCache=new AudioCache({dir:tempSessionDir,persistentStore:reopenedStore});
 let sessionSynthCalls=0;
 const played=[];
 const session=new SpeechSession({
  cache:audioCache,
  settings:{public:()=>({engine:'breeze',hasKey:false}),getKey:()=>''},
  breezeVoice:()=>({id:'original',name:'原声旁白',cacheVoice:'narration-seed42-v1'}),
  player:{paused:false,pause(){},resume(){},stop(){},interrupt(){},play:async data=>{played.push(data.length);}},
  synthesize:async()=>{sessionSynthCalls++;return wav;}
 });
 const url='https://weread.qq.com/web/reader/18832880717cf0511881c78k99999999999999999999999';
 const hit=session.cachedPage({url,text:'第一段自编测试文字。'});
 assert.equal(hit.matched,true);
 await session.begin({url,text:hit.text,rawText:hit.rawText,token:1});
 await session.speak({url,token:1,index:0,rate:1});
 assert.equal(sessionSynthCalls,0);
 assert.equal(played.length,1);
 manager.dispose();
});

test('302 云端预缓存首次要求扣费确认；失败停止不自动重试且保留错误原因；支持暂停与上限步进',async(t)=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-cloud-precache-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));

 let attempts=0;
 const manager=new BookCacheManager({
  dir,
  getVoiceConfig:()=>({engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',label:'302 · Kore'}),
  synthesize:async()=>{attempts++;throw new Error('302 账户余额不足');},
  crawlPages:async function*(){yield {url:'https://weread.qq.com/web/reader/testbook',title:'围城',chapter:'第十二章',text:'自编段落。'};}
 });

 await assert.rejects(manager.enqueue({url:'https://weread.qq.com/web/reader/testbook',title:'围城',chapter:'第十二章'}),err=>err.code==='CLOUD_FEE_CONFIRM_REQUIRED');
 assert.equal(attempts,0);

 await manager.enqueue({url:'https://weread.qq.com/web/reader/testbook',title:'围城',chapter:'第十二章',confirmCloudFee:true});
 for(let i=0;i<30&&manager.public().tasks[0]?.status!=='failed';i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(attempts,1);
 assert.equal(manager.public().tasks[0].status,'failed');
 assert.match(manager.public().latestFailure.error,/余额不足/);

 const updated=await manager.updateSettings({capStep:'down',wifiOnly:false});
 assert.equal(updated.settings.capGB,3);
 assert.equal(updated.settings.wifiOnly,false);
 manager.dispose();
});

test('BookCrawler 在章节边界停止且遇到权限阻断立即报错退出',async()=>{
 const pages=[
  {status:'ready',url:'https://weread.qq.com/web/reader/bookk1',chapter:'第一章',text:'一章一页',nextFound:true,navigation:{nextChapter:false}},
  {status:'ready',url:'https://weread.qq.com/web/reader/bookk1',chapter:'第一章',text:'一章二页',nextFound:true,navigation:{nextChapter:true}},
  {status:'ready',url:'https://weread.qq.com/web/reader/bookk2',chapter:'第二章',text:'二章一页',nextFound:true,navigation:{nextChapter:false}}
 ];
 let idx=0,closed=false;
 const crawl=createBookCrawler({
  open:async()=>({}),
  inspect:async()=>pages[idx],
  advance:async()=>{idx=Math.min(pages.length-1,idx+1);},
  close:async()=>{closed=true;},
  delay:async()=>{},
  settle:async()=>{}
 });
 const out=[];
 for await(const p of crawl({url:'https://weread.qq.com/web/reader/bookk1',scope:{mode:'chapter',count:1}}))out.push(p.text);
 assert.deepEqual(out,['一章一页','一章二页']);
 assert.equal(closed,true);
});
test('后台缓存遇到目录遮挡时不抓取或翻页',async()=>{let clicked=0,closed=0;const url='https://weread.qq.com/web/reader/book',crawl=createBookCrawler({open:async()=>({}),inspect:async()=>({status:'obscured',url,text:'',nextFound:true}),advance:async()=>clicked++,close:async()=>closed++,delay:async()=>{},settle:async()=>{}});await assert.rejects(async()=>{for await(const page of crawl({url,scope:{mode:'chapter',count:1}}))void page;},/目录遮挡/);assert.equal(clicked,0);assert.equal(closed,1);});

test('NIGHT CONSOLE 与 PRECACHE 下载器界面结构及交互复刻 1.html',async()=>{
 const shellCss=fs.readFileSync('desktop/shell.css','utf8');
 const settingsCss=fs.readFileSync('desktop/settings.css','utf8');
 const precacheCss=fs.readFileSync('desktop/precache.css','utf8');
 for(const token of ['#100E0C','#14110E','#1A1713','#221E19','#2E2922','#F0A03C','#F2EDE4']){
  assert.ok(shellCss.includes(token),`shell.css missing ${token}`);
 }
 assert.ok(settingsCss.includes('#100E0C')&&settingsCss.includes('#F0A03C'));
 assert.ok(precacheCss.includes('#100E0C')&&precacheCss.includes('#708DA9'));

 const {document}=parseHTML(fs.readFileSync('desktop/precache.html','utf8'));
 for(const select of document.querySelectorAll('select'))Object.defineProperty(select,'value',{value:'chapter:1',writable:true});
 const calls=[];
 let mockState={
  ok:true,
  settings:{wifiOnly:true,autoNextChapter:true,capGB:5},
  network:{online:true,wifi:true},
  storage:{audioBytes:1.6*GB,textBytes:0.2*GB,usedBytes:1.8*GB,capBytes:5*GB,freeBytes:3.2*GB,pageCount:12,audioCount:36},
  counts:{active:1,queued:1,paused:0,total:3},
  latestFailure:{id:'f1',title:'围城',chapter:'第十二章',error:'302 账户余额不足'},
  currentBook:{url:'https://weread.qq.com/web/reader/test',title:'活着',author:'余华',chapter:'第五章'},
  tasks:[
   {id:'t1',url:'https://weread.qq.com/web/reader/test',title:'活着',chapter:'第五章',scopeText:'第五章',status:'downloading',progress:62,segmentsDone:5,segmentsTotal:8,bps:2400000,etaSeconds:80},
   {id:'t2',url:'https://weread.qq.com/web/reader/done',title:'活着',chapter:'第四章',scopeText:'第四章',status:'completed',progress:100,audioBytes:28*1024*1024},
   {id:'f1',url:'https://weread.qq.com/web/reader/fail',title:'围城',chapter:'第十二章',scopeText:'第十二章',status:'failed',progress:0,error:'302 账户余额不足'}
  ]
 };
 let onState;
 const window={confirm:()=>false,precache:{onState:fn=>{onState=fn;},request:async req=>{calls.push(req);return mockState;}}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});
 await new Promise(r=>setImmediate(r));
 assert.equal(document.getElementById('meter-value').textContent,'1.8 GB / 5 GB');
 assert.equal(document.querySelectorAll('.task-row').length,3);
 assert.doesNotMatch(document.querySelector('.task-row').textContent,/62%/);
 assert.match(document.querySelector('.task-row').textContent,/准备中/);
 onState({...mockState,tasks:mockState.tasks.map((task,index)=>index===0?{...task,progressKnown:true}:task)});
 assert.match(document.querySelector('.task-row').textContent,/62%/);
 assert.equal(document.getElementById('failure-banner').hidden,false);
 assert.match(document.getElementById('failure-text').textContent,/不会自动购买/);
 assert.match(document.getElementById('bar-status').textContent,/DOWNLOADING/);

 const filters=[...document.querySelectorAll('.task-filters button')],failed=filters.find(b=>b.dataset.filter==='failed'),paused=filters.find(b=>b.dataset.filter==='paused'),all=filters.find(b=>b.dataset.filter==='all');
 failed.onclick();assert.equal(document.querySelectorAll('.task-row').length,1);assert.match(document.getElementById('tasks-list').textContent,/围城/);assert.match(document.getElementById('tasks-list').textContent,/余额不足/);assert.equal(failed.getAttribute('aria-pressed'),'true');
 paused.onclick();assert.equal(document.querySelectorAll('.task-row').length,0);assert.match(document.getElementById('empty-tasks').textContent,/分类暂无任务/);
 all.onclick();assert.equal(document.querySelectorAll('.task-row').length,3);

 const activePlay=document.querySelector('.task-row .play-badge');assert.equal(activePlay.textContent,'播放已缓存');await activePlay.onclick();assert.equal(calls.at(-1).action,'play-cached');assert.equal(calls.at(-1).id,'t1');
 await document.querySelectorAll('.play-badge')[1].onclick();
 assert.equal(calls.at(-1).action,'play');
 assert.equal(calls.at(-1).url,'https://weread.qq.com/web/reader/done');
 assert.doesNotMatch(document.getElementById('tasks-list').textContent,/可离线朗读/);
 await document.getElementById('clear-all').onclick();assert.equal(calls.some(c=>c.action==='clear'),false);
 window.confirm=()=>true;await document.getElementById('clear-all').onclick();assert.equal(calls.filter(c=>c.action==='clear').length,1);
 assert.equal(typeof onState,'function');
});

test('无法确认云端费用时不授权，服务反复要求确认时停止重试',async()=>{
 const {document}=parseHTML(fs.readFileSync('desktop/precache.html','utf8')),calls=[];
 Object.defineProperty(document.getElementById('task-scope'),'value',{value:'chapter:1',writable:true});
 const value={ok:true,settings:{capGB:5},storage:{audioBytes:1024*1024,textBytes:0,usedBytes:1024*1024,capBytes:5*GB,freeBytes:5*GB-1024*1024},tasks:[]};
 const window={precache:{onState(){},request:async request=>{calls.push(request);return request.action==='get'?value:{ok:false,code:'CLOUD_FEE_CONFIRM_REQUIRED',error:'未授权'};}}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});await new Promise(r=>setImmediate(r));
 assert.match(document.getElementById('meter-value').textContent,/1\.0 MB/);document.getElementById('task-url').value='https://weread.qq.com/web/reader/test';
 const submit=()=>document.getElementById('enqueue-bar').onsubmit({preventDefault(){}});await submit();assert.equal(calls.filter(c=>c.action==='enqueue').length,1);
 window.confirm=()=>true;await submit();assert.equal(calls.filter(c=>c.action==='enqueue').length,3);assert.match(document.getElementById('bar-status').textContent,/未授权/);
});

test('缓存任务头像菜单打开对应设置并支持键盘关闭',async()=>{
 const {document}=parseHTML(fs.readFileSync('desktop/precache.html','utf8')),sections=[];
 const window={precache:{onState(){},request:async()=>({ok:true,tasks:[]}),openSettings:async section=>{sections.push(section);return true;}}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});await new Promise(r=>setImmediate(r));
 const button=document.getElementById('account'),menu=document.getElementById('account-menu');button.onclick();assert.equal(menu.hidden,false);assert.equal(button.getAttribute('aria-expanded'),'true');
 await document.getElementById('menu-layout').onclick();assert.equal(sections.at(-1),'layout');assert.equal(menu.hidden,true);
 button.onclick();menu.onkeydown({key:'Escape',preventDefault(){}});assert.equal(menu.hidden,true);assert.equal(button.getAttribute('aria-expanded'),'false');
 button.onclick();await document.getElementById('menu-cache').onclick();assert.equal(sections.at(-1),'cache');
 button.onclick();await document.getElementById('menu-speech').onclick();assert.equal(sections.at(-1),'speech');
});

test('异步双轨流水线：第1页整理完立即开始合成语音，不等待第2页抓取与排版结束',async(t)=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-async-pipe-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));

 const wav=makeWav(2400);
 const events=[];
 let releasePage2;
 const page2Gate=new Promise(resolve=>{releasePage2=resolve;});
 let synthPage1Done;
 const page1Synthesized=new Promise(resolve=>{synthPage1Done=resolve;});

 const manager=new BookCacheManager({
  dir,
  getVoiceConfig:()=>({engine:'breeze',model:'Breeze-TTS-2-4bit',voice:'narration-seed42-v1',label:'原声旁白'}),
  formatPage:async({text})=>{events.push('format:'+text);return {text,agent:false,fallback:false};},
  synthesize:async({text})=>{
   events.push('synth:'+text);
   if(text.includes('第一页'))synthPage1Done();
   return wav;
  },
  crawlPages:async function*(){
   events.push('crawl:1');
   yield {url:'https://weread.qq.com/web/reader/pipetest',title:'测试书',chapter:'第一章',text:'第一页内容。'};
   await page2Gate;
   events.push('crawl:2');
   yield {url:'https://weread.qq.com/web/reader/pipetest',title:'测试书',chapter:'第一章',text:'第二页内容。'};
  }
 });

 await manager.enqueue({url:'https://weread.qq.com/web/reader/pipetest',title:'测试书',chapter:'第一章'});
 await page1Synthesized;
 // Page 1 speech synthesis already ran while page 2 crawl is still blocked!
 assert.ok(events.includes('synth:第一页内容。'));
 assert.equal(events.includes('crawl:2'),false);
 const midSnap=manager.public().tasks[0];
 assert.equal(midSnap.crawling,true);
 assert.equal(midSnap.pagesFormatted,1);

 releasePage2();
 for(let i=0;i<50&&manager.public().tasks[0]?.status!=='completed';i++)await new Promise(r=>setTimeout(r,20));
 assert.equal(manager.public().tasks[0].status,'completed');
 assert.equal(manager.public().tasks[0].pagesDone,2);
 manager.dispose();
 await manager.tail;
});

test('SynthesisScheduler 严格单并发，高优先级播放插队抢占低优先级预缓存，同键单飞只合成一次',async()=>{
 const order=[];
 let active=0,maxActive=0,releaseFirst;
 const firstGate=new Promise(r=>{releaseFirst=r;});
 const wav=makeWav(1200);

 const scheduler=new SynthesisScheduler({
  concurrency:1,
  synthesize:async req=>{
   active++;maxActive=Math.max(maxActive,active);
   order.push(req.text);
   if(req.text==='low-1')await firstGate;
   else await new Promise(r=>setTimeout(r,5));
   active--;
   return wav;
  }
 });

 const base={book:'/web/reader/b1',engine:'breeze',model:'m',voice:'v'};
 const pLow1=scheduler.run({...base,text:'low-1'},{priority:'low'});
 const pLow2=scheduler.run({...base,text:'low-2'},{priority:'low'});
 const pSharedLow=scheduler.run({...base,text:'shared-seg'},{priority:'low'});
 // Foreground playback requests high priority for 'high-play' and also requests 'shared-seg'
 const pHigh=scheduler.run({...base,text:'high-play'},{priority:'high'});
 const pSharedHigh=scheduler.run({...base,text:'shared-seg'},{priority:'high'});

 await new Promise(r=>setTimeout(r,10));
 releaseFirst();
 const results=await Promise.all([pLow1,pLow2,pSharedLow,pHigh,pSharedHigh]);
 assert.equal(results.length,5);
 assert.equal(maxActive,1);
 // 'low-1' started first, then 'high-play' & 'shared-seg' (promoted to high) must run BEFORE 'low-2', and 'shared-seg' runs only once!
 assert.deepEqual(order,['low-1','high-play','shared-seg','low-2']);
});

test('听书锁页播放期间可静默开启本章预缓存，不解除锁页、不弹窗抢焦点且实时显示双轨状态',async()=>{
 const {document}=parseHTML(fs.readFileSync('desktop/shell.html','utf8'));
 Object.defineProperty(document.getElementById('listening-text-size'),'value',{value:'medium',writable:true});
 const events={},precacheCalls=[];
 let openedPrecacheModal=0;
 const reader={
  onContext:f=>events.context=f,
  onPanel:f=>events.panel=f,
  onCache:f=>events.cache=f,
  onStatus:f=>events.status=f,
  onPrecache:f=>events.precache=f,
  getContext:async()=>({ok:true,mode:'reader',locked:true,loading:false,url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a',bookTitle:'活着',books:[],rate:1}),
  precache:async req=>{precacheCalls.push(req);return {ok:true,counts:{active:1,queued:0},tasks:[]};},
  openPrecache:async()=>{openedPrecacheModal++;return true;},
  openBook:async()=>({ok:true}),
  navigate:async()=>true,
  openSpeechSettings:async()=>true,
  openPreview:async()=>({ok:true}),
  setZoom:async()=>({ok:true}),
  panelCommand:async()=>({ok:true})
 };
 vm.runInNewContext(fs.readFileSync('desktop/shell.js','utf8'),{document,window:{reader},Intl,Date,URL,setInterval:()=>0,clearInterval(){}});
 await new Promise(r=>setImmediate(r));
 events.panel({url:'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a',state:'speaking',ready:true,text:'正在播放的本页正文。',count:4,index:1,cloud:true,engine:'breeze',voiceName:'素心雅韵',voices:[]});

 assert.equal(document.getElementById('cache-book-button').disabled,false);
 assert.equal(document.getElementById('deck-precache-btn').disabled,false);
 await document.getElementById('deck-precache-btn').onclick();
 await new Promise(r=>setImmediate(r));
 assert.equal(precacheCalls.some(c=>c.action==='enqueue'),true);
 assert.equal(openedPrecacheModal,0);

 events.precache({
  counts:{active:1,queued:0},
  tasks:[{id:'t1',book:'/web/reader/18832880717cf0511881c78',status:'downloading',crawling:true,pagesFormatted:3,segmentsDone:2,segmentsTotal:9}]
 });
 assert.match(document.getElementById('deck-precache-btn').textContent,/整理 3页 · 语音 2\/9/);
 assert.equal(document.getElementById('precache-badge').textContent,'1');
});
test('缓存书架只报告实际可复用的音频，任务历史不代表音频仍存在',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-library-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/testbook',book='/web/reader/testbook',engine='breeze',model='model',voice='voice';const manager=new BookCacheManager({dir,getVoiceConfig:()=>({engine,model,voice,label:'声'}),synthesize:async()=>makeWav(),formatPage:async({text})=>({text}),crawlPages:async function*(){}});t.after(()=>manager.dispose());manager.tasks.push({id:'test',url,book,title:'测试书',author:'作者',chapter:'第一章',engine,model,voice,status:'completed',segmentsDone:3,audioBytes:99,scope:{mode:'chapter',count:1}});await manager.store.savePage({url,title:'测试书',chapter:'第一章',text:'自编正文。'});assert.deepEqual(manager.library(),[]);await manager.store.writeAudio({book,text:'自编正文。',engine,model,voice},makeWav());const result=manager.library();assert.equal(result.length,1);assert.equal(result[0].segments,1);assert.equal(result[0].title,'测试书');assert.equal(JSON.stringify(result).includes('自编正文'),false);await manager.store.clear();assert.deepEqual(manager.library(),[]);
});
test('删除预缓存任务后，已保存音频仍能按书发现并在重启后保留',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-owned-audio-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/testbook',book='/web/reader/testbook',engine='breeze',model='model',voice='voice';const opts={dir,getVoiceConfig:()=>({engine,model,voice,label:'声'}),synthesize:async()=>makeWav(),formatPage:async({text})=>({text}),crawlPages:async function*(){}};const manager=new BookCacheManager(opts);await manager.store.savePage({url,title:'测试书',chapter:'第一章',text:'自编正文。'});await manager.store.writeAudio({book,chapter:'第一章',text:'自编正文。',engine,model,voice},makeWav());assert.equal(manager.library()[0]?.segments,1);manager.dispose();const reopened=new BookCacheManager(opts);t.after(()=>reopened.dispose());assert.equal(reopened.library()[0]?.segments,1);assert.equal(JSON.stringify(reopened.library()).includes('自编正文'),false);});
test('旧音频再次匹配时补充书籍归属，重启后仍能发现',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-legacy-audio-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const base={book:'/web/reader/testbook',text:'自编正文。',engine:'breeze',model:'m',voice:'v'},store=new PersistentAudioStore({dir});await store.writeAudio({...base,book:'legacy'},makeWav());const legacyKey=require('../desktop/audio-cache.cjs').cacheKey(base),legacyEntry=store.entries.values().next().value;store.entries.delete(require('../desktop/audio-cache.cjs').cacheKey({...base,book:'legacy'}));store.entries.set(legacyKey,{...legacyEntry,book:'',chapters:[]});await store.writeAudio(base,makeWav());const loaded=JSON.parse(await fsp.readFile(path.join(dir,'audio-index.json'),'utf8'));assert.equal(loaded.find(x=>x.key===legacyKey)?.book,base.book);});
test('清除指定章节仅移除已确认归属，跨章节共用音频与其他书均保留',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-scope-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const s=new PersistentAudioStore({dir}),u='https://weread.qq.com/web/reader/booka',v='https://weread.qq.com/web/reader/bookb',base={book:'/web/reader/booka',engine:'breeze',model:'m',voice:'v'};await s.savePage({url:u,title:'甲书',chapter:'第一章',text:'第一页。'});await s.savePage({url:u,title:'甲书',chapter:'第二章',text:'第二页。'});await s.savePage({url:v,title:'乙书',chapter:'第一章',text:'别书。'});await s.writeAudio({...base,chapter:'第一章',text:'第一页。'},makeWav());await s.writeAudio({...base,chapter:'第一章',text:'相同内容。'},makeWav());await s.writeAudio({...base,chapter:'第二章',text:'相同内容。'},makeWav());await s.writeAudio({...base,chapter:'第二章',text:'第二页。'},makeWav());await s.writeAudio({...base,book:'/web/reader/bookb',chapter:'第一章',text:'别书。'},makeWav());await s.clearScope({url:u,chapter:'第一章'});assert.equal(s.hasAudio({...base,text:'第一页。'}),false);assert.equal(s.hasAudio({...base,text:'相同内容。'}),true);assert.equal(s.hasAudio({...base,text:'第二页。'}),true);assert.equal(s.hasAudio({...base,book:'/web/reader/bookb',text:'别书。'}),true);assert.equal(s.pages.length,2);const reloaded=new PersistentAudioStore({dir});assert.equal(reloaded.hasAudio({...base,text:'相同内容。'}),true);assert.deepEqual(reloaded.getAudioMeta({...base,text:'相同内容。'}).chapters,['第二章']);});
test('并发音频写入合并章节归属，清理与页面写入按调用顺序落盘',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-scope-race-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const s=new PersistentAudioStore({dir}),url='https://weread.qq.com/web/reader/booka',base={book:'/web/reader/booka',engine:'breeze',model:'m',voice:'v',text:'共同片段。'};await Promise.all([s.writeAudio({...base,chapter:'第一章'},makeWav()),s.writeAudio({...base,chapter:'第二章'},makeWav())]);assert.deepEqual(s.getAudioMeta(base).chapters,['第一章','第二章']);let release; s.tail=new Promise(r=>release=r);const before=s.savePage({url,title:'书',chapter:'第一章',text:'旧正文。'});const clear=s.clearScope({url,chapter:'第一章'});const after=s.savePage({url,title:'书',chapter:'第一章',text:'新正文。'});release();await Promise.all([before,clear,after]);const reopened=new PersistentAudioStore({dir});assert.deepEqual(reopened.pages.map(p=>p.text),['新正文。']);assert.deepEqual(reopened.getAudioMeta(base).chapters,['第二章']);});
test('章节缓存目录只返回实际本机章节与音频计数，不泄露正文或混入其他书',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-chapters-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/booka',other='https://weread.qq.com/web/reader/bookb',s=new PersistentAudioStore({dir}),base={book:'/web/reader/booka',engine:'breeze',model:'m',voice:'v'};await s.savePage({url,title:'书',chapter:'<script>一章</script>',text:'私密正文。'});await s.savePage({url,title:'书',chapter:'第二章',text:'第二段。'});await s.savePage({url:other,title:'别书',chapter:'他章',text:'其他内容。'});await s.writeAudio({...base,chapter:'<script>一章</script>',text:'私密正文。'},makeWav());const result=s.chapters(url);assert.equal(result.length,2);assert.equal(result[0].title,'<script>一章</script>');assert.equal(result[0].audioSegments,1);assert.equal(result[1].audioSegments,0);assert.equal(JSON.stringify(result).includes('私密正文'),false);assert.equal(JSON.stringify(result).includes('他章'),false);assert.throws(()=>s.chapters('https://invalid.example/'));});

test('书架与章节分别标明当前声音命中，其他声音的音频仍可管理',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-current-voice-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/booka',book='/web/reader/booka';let voice='a',model='model';const opts={dir,getVoiceConfig:()=>({engine:'breeze',model,voice}),synthesize:async()=>makeWav(),formatPage:async({text})=>({text}),crawlPages:async function*(){}};const manager=new BookCacheManager(opts);t.after(()=>manager.dispose());await manager.store.savePage({url,title:'测试书',chapter:'第一章',text:'测试正文。'});await manager.store.writeAudio({book,chapter:'第一章',text:'测试正文。',engine:'breeze',model,voice},makeWav());assert.equal(manager.library()[0].currentSegments,1);assert.equal(manager.store.chapters(url,manager.currentVoiceConfig())[0].currentSegments,1);voice='b';assert.equal(manager.library()[0].segments,1);assert.equal(manager.library()[0].currentSegments,0);assert.equal(manager.store.chapters(url,manager.currentVoiceConfig())[0].currentSegments,0);voice='a';model='different';assert.equal(manager.library()[0].currentSegments,0);model='model';assert.equal(manager.library()[0].currentSegments,1);});

test('章节进度按当前声音统计本机整理正文的唯一分段及实际落盘音频',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-chapter-segments-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const store=new PersistentAudioStore({dir});
 const book='/web/reader/booka',url='https://weread.qq.com'+book,chapter='第一章';
 const config={engine:'breeze',model:'m',voice:'a'};
 const shared='甲'.repeat(119)+'。',missing='本机音频已移除。',otherVoice='另一声音已生成。';
 await store.savePage({url,chapter,rawText:'原始第一页。',text:shared+missing});
 await store.savePage({url,chapter,rawText:'原始第二页。',text:shared+otherVoice});
 await store.writeAudio({book,chapter,...config,text:shared},makeWav());
 const removed=await store.writeAudio({book,chapter,...config,text:missing},makeWav());
 await fsp.unlink(removed.file);
 await store.writeAudio({book,chapter,...config,voice:'b',text:otherVoice},makeWav());

 const summary={title:chapter,pages:2,audioSegments:2};
 assert.deepEqual(store.chapters(url,config),[{...summary,knownSegments:3,currentSegments:1}]);
 assert.deepEqual(store.chapters(url,{...config,voice:'c'}),[{...summary,knownSegments:3,currentSegments:0}]);
 assert.deepEqual(store.chapters(url,{...config,engine:'302'}),[{...summary,knownSegments:2,currentSegments:0}]);
 assert.deepEqual(store.chapters(url),[summary]);
});

test('缓存声音匹配在重启后仍按正文、模型和音色判断',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-voice-reopen-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/booka',book='/web/reader/booka';let voice='a';const opts={dir,getVoiceConfig:()=>({engine:'breeze',model:'m',voice}),synthesize:async()=>makeWav(),formatPage:async({text})=>({text}),crawlPages:async function*(){}};const first=new BookCacheManager(opts);await first.store.savePage({url,title:'书',chapter:'第一章',text:'原正文。'});await first.store.writeAudio({book,chapter:'第一章',text:'原正文。',engine:'breeze',model:'m',voice:'a'},makeWav());first.dispose();const reopened=new BookCacheManager(opts);t.after(()=>reopened.dispose());assert.equal(reopened.library()[0].currentSegments,1);voice='b';assert.equal(reopened.library()[0].currentSegments,0);await reopened.store.savePage({url,title:'书',chapter:'第一章',rawText:'原正文。',text:'变化正文。'});voice='a';assert.equal(reopened.library()[0].segments,1);assert.equal(reopened.library()[0].currentSegments,0);});

test('官方目录本机快照只保留标题与层级，重启可恢复且清理本书后删除',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-catalog-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/booka',other='https://weread.qq.com/web/reader/bookb',store=new PersistentAudioStore({dir}),chapters=[{index:0,title:'第一卷',level:1,selected:true,locked:false},{index:1,title:'第一章',level:2,selected:false,locked:true}];await store.saveCatalog(url,chapters);await store.saveCatalog(other,[{index:0,title:'别书',level:1}]);const disk=JSON.parse(await fsp.readFile(path.join(dir,'catalogs.json'),'utf8'));assert.equal(JSON.stringify(disk).includes('selected'),false);assert.equal(JSON.stringify(disk).includes('locked'),false);const reopened=new PersistentAudioStore({dir});assert.deepEqual(reopened.catalog(url).chapters,[{index:0,title:'第一卷',level:1},{index:1,title:'第一章',level:2}]);await assert.rejects(reopened.saveCatalog(url,[{index:0,title:'',level:1}]));assert.equal(reopened.catalog(url).chapters.length,2);await reopened.clearScope({url,chapter:'第一章'});assert.equal(reopened.catalog(url).chapters.length,2);await reopened.clearScope({url});assert.equal(reopened.catalog(url),null);assert.equal(reopened.catalog(other).chapters[0].title,'别书');await reopened.clear();assert.equal(reopened.catalog(other),null);});

test('未完成抓取及中途暂停时缓存总进度未知，完整抓取后才可计算',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-progress-known-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const url='https://weread.qq.com/web/reader/testbook';let release;const gate=new Promise(resolve=>release=resolve);
 const manager=new BookCacheManager({dir,getVoiceConfig:()=>({engine:'breeze',model:'test',voice:'test'}),formatPage:async({text})=>({text}),synthesize:async()=>makeWav(),crawlPages:async function*({signal}){yield {url,text:'自编正文。'};await Promise.race([gate,new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))]);}});t.after(()=>manager.dispose());
 await manager.enqueue({url,title:'测试书'});for(let i=0;i<100&&manager.public().tasks[0].segmentsDone===0;i++)await new Promise(r=>setTimeout(r,10));let task=manager.public().tasks[0];assert.equal(task.crawling,true);assert.equal(task.progressKnown,false);assert.equal(task.progress,null);
 await manager.pauseTask(task.id);for(let i=0;i<100&&manager.running;i++)await new Promise(r=>setTimeout(r,10));task=manager.public().tasks[0];assert.equal(task.status,'paused');assert.equal(task.progressKnown,false);
 release();await manager.resumeTask(task.id);for(let i=0;i<100&&manager.public().tasks[0].status!=='completed';i++)await new Promise(r=>setTimeout(r,10));assert.equal(manager.public().tasks[0].progressKnown,true);
 await manager.tail;
});
test('只有单一可信章节链接的缓存章节可提供定位地址，不包含正文或查询参数',async t=>{const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-chapter-links-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));const s=new PersistentAudioStore({dir}),url='https://weread.qq.com/web/reader/18832880717cf0511881c78kb39325a03158b3967a0e58a',other='https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a';await s.savePage({url:url+'?private=token',chapter:'第一章',text:'自编正文一。'});await s.savePage({url:other,chapter:'第二章',text:'自编正文二。'});let list=s.chapters(url);assert.equal(list.find(x=>x.title==='第一章').chapterURL,url);assert.equal(JSON.stringify(list).includes('private='),false);assert.equal(JSON.stringify(list).includes('自编正文'),false);await s.savePage({url:other,chapter:'第一章',text:'另一段不同正文。'});list=s.chapters(url);assert.equal(list.find(x=>x.title==='第一章').chapterURL,undefined);});

test('精确章节缓存核验章节与地址，恢复时必须定位到原检查点',async()=>{
 const url='https://weread.qq.com/web/reader/18832880717cf0511881c78kb39325a03158b3967a0e58a';
 const other='https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a';
 const chapter='第一章',first={url,chapter,text:'目标章第一页。',status:'ready',nextFound:true};
 const second={...first,text:'目标章第二页。',nextFound:false};
 const scope={mode:'chapter',count:1};
 const run=(pages,request={})=>{
  const crawl=createBookCrawler({
   open:async()=>({page:0}),inspect:async worker=>pages[worker.page],
   advance:async worker=>{worker.page++;},close:async()=>{},delay:async()=>{},settle:async()=>{}
  });
  return Array.fromAsync(crawl({url,scope,expectedChapter:chapter,...request}),page=>page.text);
 };
 assert.deepEqual(await run([first,second]),[first.text,second.text]);
 await assert.rejects(run([{...second,chapter:'第二章'}]),/目标章节/);
 await assert.rejects(run([{...second,url:other}]),/目标章节/);
 assert.deepEqual(await run([first,second],{skipAnchor:true,anchorText:first.text}),[second.text]);
 await assert.rejects(run([first,second],{skipAnchor:true,anchorText:'已变化的检查点。'}),/检查点/);
 const divider={...first,text:'',status:'unsupported',navigation:{titleOnly:true,nextChapter:true}};
 await assert.rejects(run([divider],{skipAnchor:true,anchorText:first.text}),/目标章节/);
});

test('精确章节缓存重启后以原章节地址恢复，错章时不整理或合成', {timeout:3000},async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-exact-chapter-resume-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const url='https://weread.qq.com/web/reader/18832880717cf0511881c78kb39325a03158b3967a0e58a';
 const other='https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a';
 await fsp.writeFile(path.join(dir,'tasks.json'),JSON.stringify([{
  id:'task',url,title:'测试书',chapter:'第一章',verifyChapter:true,scope:{mode:'chapter',count:1},
  resumeUrl:other,resumeAnchorText:'已缓存正文。',checkpointPagesDone:1,checkpointSegmentsDone:1,
  engine:'breeze',model:'m',voice:'v',status:'paused'
 }]));
 const opened=[],formatted=[],generated=[];
 const crawlPages=createBookCrawler({
  open:async href=>{opened.push(href);return {};},
  inspect:async()=>({url:other,chapter:'第一章',text:'另一章正文。',status:'ready',nextFound:false}),
  advance:async()=>{},close:async()=>{},delay:async()=>{},settle:async()=>{}
 });
 let finish;
 const finished=new Promise(resolve=>{finish=resolve;});
 const manager=new BookCacheManager({
  dir,crawlPages,getVoiceConfig:()=>({engine:'breeze',model:'m',voice:'v'}),
  formatPage:async({text})=>{formatted.push(text);return {text};},
  synthesize:async({text})=>{generated.push(text);return makeWav();},
  onChange:state=>{if(['failed','completed'].includes(state.tasks[0]?.status))finish(state.tasks[0]);}
 });
 t.after(()=>manager.dispose());
 await manager.resumeTask('task');
 const task=await finished;
 assert.deepEqual(opened,[url]);
 assert.equal(task.status,'failed');
 assert.match(task.error,/目标章节/);
 assert.equal(task.segmentsDone,1);
 assert.deepEqual(formatted,[]);
 assert.deepEqual(generated,[]);
});

test('预缓存中途落盘检查点，重启恢复保留进度且不重复合成已完成页；新建表单随书更新且默认展开',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'weread-checkpoint-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const wav=makeWav(2400),synthLog=[];
 const url1='https://weread.qq.com/web/reader/18832880717cf0511881c78ka11111111111111111111111';
 const url2='https://weread.qq.com/web/reader/18832880717cf0511881c78kb22222222222222222222222';
 const pages=[
  {url:url1,title:'测试书',chapter:'第一章',text:'第一页自编正文，需要完整落盘检查点。',nextFound:true},
  {url:url2,title:'测试书',chapter:'第一章',text:'第二页自编正文，在首次执行时被中断。',nextFound:false}
 ];
 let abortOnPage2=true;
 const crawl=createBookCrawler({
  open:async startUrl=>({idx:startUrl===url2?1:0}),
  inspect:async w=>({status:'ready',url:pages[w.idx].url,title:pages[w.idx].title,chapter:pages[w.idx].chapter,text:pages[w.idx].text,nextFound:pages[w.idx].nextFound,navigation:{nextChapter:false}}),
  advance:async w=>{w.idx=Math.min(pages.length-1,w.idx+1);},
  close:async()=>{},delay:async()=>{},settle:async()=>{}
 });
 let mgr=new BookCacheManager({
  dir,crawlPages:crawl,
  getVoiceConfig:()=>({engine:'breeze',model:'Breeze-TTS-2-4bit',voice:'v1',label:'原声'}),
  formatPage:async({text})=>({text}),
  synthesize:async req=>{
   synthLog.push(req.text);
   if(abortOnPage2&&req.text.includes('第二页')){await mgr.pauseTask(mgr.public().tasks[0].id);throw new DOMException('已取消','AbortError');}
   return wav;
  }
 });
 await mgr.enqueue({url:url1,title:'测试书',scope:{mode:'pages',count:2}});
 for(let i=0;i<100&&(mgr.running||mgr.public().tasks[0].status!=='paused');i++)await new Promise(r=>setTimeout(r,20));
 await mgr.tail;
 const pausedSnap=mgr.public().tasks[0];
 assert.equal(pausedSnap.pagesDone,1);
 assert.equal(pausedSnap.segmentsDone,1);
 assert.equal('resumeAnchorText' in pausedSnap,false);
 mgr.dispose();

 // Reopen fresh BookCacheManager from disk (simulate app restart)
 abortOnPage2=false;
 const reopened=new BookCacheManager({
  dir,crawlPages:crawl,
  getVoiceConfig:()=>({engine:'breeze',model:'Breeze-TTS-2-4bit',voice:'v1',label:'原声'}),
  formatPage:async({text})=>({text}),
  synthesize:async req=>{synthLog.push('reopen:'+req.text);return wav;}
 });
 t.after(()=>reopened.dispose());
 const loaded=reopened.public().tasks[0];
 assert.equal(loaded.pagesDone,1);
 assert.equal(loaded.segmentsDone,1);
 await reopened.resumeTask(loaded.id);
 for(let i=0;i<100&&reopened.public().tasks[0].status!=='completed';i++)await new Promise(r=>setTimeout(r,20));
 const doneSnap=reopened.public().tasks[0];
 assert.equal(doneSnap.status,'completed');
 assert.equal(doneSnap.pagesDone,2);
 assert.equal(doneSnap.segmentsDone,2);
 assert.equal(doneSnap.progressKnown,true);
 // Page 1 must NOT be synthesized again after restart!
 assert.equal(synthLog.some(x=>x.includes('reopen:')&&x.includes('第一页')),false);
 assert.equal(synthLog.filter(x=>x.startsWith('reopen:')).length,1);

 // UI check: new-task-panel open by default and #task-url tracks currentBook changes
 const {document}=parseHTML(fs.readFileSync('desktop/precache.html','utf8'));
 assert.equal(document.getElementById('new-task-panel').hasAttribute('open'),true);
 for(const select of document.querySelectorAll('select'))Object.defineProperty(select,'value',{value:'chapter:1',writable:true});
 const window={precache:{onState(){},request:async()=>({ok:true,tasks:[],currentBook:{url:url1,title:'甲书'}})}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});
 await new Promise(r=>setImmediate(r));
 assert.equal(document.getElementById('task-url').value,url1);
 // Switch currentBook when user has not edited manually -> updates automatically
 const onState=window.precache; // call render directly via returned mock or event? No, capture onState:
 const hooks={};
 const {document:doc2}=parseHTML(fs.readFileSync('desktop/precache.html','utf8'));
 for(const select of doc2.querySelectorAll('select'))Object.defineProperty(select,'value',{value:'chapter:1',writable:true});
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window:{precache:{onState:f=>hooks.onState=f,request:async()=>({ok:true,tasks:[],currentBook:{url:url1,title:'甲书'}})}},document:doc2});
 await new Promise(r=>setImmediate(r));
 hooks.onState({tasks:[],currentBook:{url:url2,title:'乙书'}});
 assert.equal(doc2.getElementById('task-url').value,url2);
});

test('SynthesisScheduler 开启主动抢占时立即打断低优本地生成让位前台播放，且始终严格单并发',async()=>{
 const events=[];let active=0,maxActive=0,abortedLow=false,finishHigh;
 const wav=makeWav(1200);
 const scheduler=new SynthesisScheduler({
  concurrency:1,
  preemptActiveLow:true,
  synthesize:req=>new Promise((resolve,reject)=>{
   active++;maxActive=Math.max(maxActive,active);
   events.push('start:'+req.text);
   if(req.text==='low-local'&&!abortedLow){
    req.signal.addEventListener('abort',()=>{
     abortedLow=true;
     events.push('abort:low-local');
     setTimeout(()=>{active--;reject(new DOMException('已取消','AbortError'));},10);
    },{once:true});
    return;
   }
   const done=()=>{events.push('done:'+req.text);active--;resolve(wav);};
   if(req.text==='high-urgent'){finishHigh=done;}
   else setTimeout(done,5);
  })
 });
 const base={book:'/web/reader/b1',engine:'breeze',model:'m',voice:'v'};
 const pLow=scheduler.run({...base,text:'low-local',preemptable:true},{priority:'low'});
 while(!events.includes('start:low-local'))await new Promise(r=>setImmediate(r));
 const pHigh=scheduler.run({...base,text:'high-urgent'},{priority:'high'});
 while(!finishHigh)await new Promise(r=>setTimeout(r,5));
 assert.equal(abortedLow,true);
 finishHigh();
 const [a,b]=await Promise.all([pHigh,pLow]);
 assert.ok(Buffer.isBuffer(a)&&Buffer.isBuffer(b));
 assert.equal(maxActive,1);
 // high-urgent completed BEFORE retried low-local!
 assert.ok(events.indexOf('done:high-urgent')<events.indexOf('done:low-local'));
});

test('连续 5 章抓取自动跳过 titleOnly 章节过渡页并在第 5 章结束处停下，支持第 3 章断点续传',async()=>{
 const u=n=>`https://weread.qq.com/web/reader/18832880717cf0511881c780k0000000000000000000000${n}`;
 const pages=[
  {status:'unsupported',url:u(1),chapter:'第一章',hash:'div-1',text:'',nextFound:true,navigation:{titleOnly:true,nextChapter:false}},
  {status:'ready',url:u(1),chapter:'第一章',text:'第一章正文甲。',nextFound:true,navigation:{nextChapter:true}},
  {status:'ready',url:u(2),chapter:'第二章',text:'第二章正文乙。',nextFound:true,navigation:{nextChapter:true}},
  {status:'unsupported',url:u(3),chapter:'第三章',hash:'div-3',text:'',nextFound:true,navigation:{titleOnly:true,nextChapter:false}},
  {status:'ready',url:u(3),chapter:'第三章',text:'第三章正文丙一。',nextFound:true,navigation:{nextChapter:false}},
  {status:'ready',url:u(3),chapter:'第三章',text:'第三章正文丙二。',nextFound:true,navigation:{nextChapter:true}},
  {status:'unsupported',url:u(4),chapter:'第四章',hash:'div-4',text:'',nextFound:true,navigation:{titleOnly:true,nextChapter:false}},
  {status:'ready',url:u(4),chapter:'第四章',text:'第四章正文丁。',nextFound:true,navigation:{nextChapter:false}},
  // Seamless transition via 下一页 onto 第五章 titleOnly divider then body
  {status:'unsupported',url:u(5),chapter:'第五章',hash:'div-5',text:'',nextFound:true,navigation:{titleOnly:true,nextChapter:false}},
  {status:'ready',url:u(5),chapter:'第五章',text:'第五章正文戊。',nextFound:true,navigation:{nextChapter:false}},
  // 第六章不得被抓取
  {status:'unsupported',url:u(6),chapter:'第六章',hash:'div-6',text:'',nextFound:true,navigation:{titleOnly:true,nextChapter:false}},
  {status:'ready',url:u(6),chapter:'第六章',text:'第六章正文己。',nextFound:true,navigation:{nextChapter:false}}
 ];
 let idx=0;
 const crawl=createBookCrawler({
  open:async startUrl=>{idx=Math.max(0,pages.findIndex(p=>p.url===startUrl));return {};},
  inspect:async()=>pages[idx],
  advance:async()=>{idx=Math.min(pages.length-1,idx+1);},
  close:async()=>{},
  delay:async()=>{},
  settle:async()=>{}
 });
 const full=[];
 for await(const p of crawl({url:u(1),scope:{mode:'chapters',count:5}}))full.push({chapter:p.chapter,text:p.text,chaptersSeen:p.chaptersSeen});
 assert.deepEqual(full,[
  {chapter:'第一章',text:'第一章正文甲。',chaptersSeen:1},
  {chapter:'第二章',text:'第二章正文乙。',chaptersSeen:2},
  {chapter:'第三章',text:'第三章正文丙一。',chaptersSeen:3},
  {chapter:'第三章',text:'第三章正文丙二。',chaptersSeen:3},
  {chapter:'第四章',text:'第四章正文丁。',chaptersSeen:4},
  {chapter:'第五章',text:'第五章正文戊。',chaptersSeen:5}
 ]);

 // Resume mid-Chapter 3 (after '第三章正文丙一。', checkpointChapters=3) -> must yield丙二, 第四章, 第五章, stopping before 第六章
 const resumed=[];
 for await(const p of crawl({url:u(3),anchorText:'第三章正文丙一。',skipAnchor:true,initialChapters:3,scope:{mode:'chapters',count:5}}))resumed.push({chapter:p.chapter,text:p.text,chaptersSeen:p.chaptersSeen});
 assert.deepEqual(resumed,[
  {chapter:'第三章',text:'第三章正文丙二。',chaptersSeen:3},
  {chapter:'第四章',text:'第四章正文丁。',chaptersSeen:4},
  {chapter:'第五章',text:'第五章正文戊。',chaptersSeen:5}
 ]);
});

test('precache 界面包含连续5章选项，下载中显示已知总段数与 Breeze 首段等待提示',async()=>{
 const {document}=parseHTML(fs.readFileSync('desktop/precache.html','utf8'));
 assert.ok([...document.querySelectorAll('#task-scope option')].some(o=>o.value==='chapters:5'));
 for(const select of document.querySelectorAll('select'))Object.defineProperty(select,'value',{value:'chapters:5',writable:true});
 const mockState={
  ok:true,settings:{wifiOnly:true,autoNextChapter:true,capGB:5},network:{online:true,wifi:true},
  storage:{audioBytes:0,textBytes:1024,usedBytes:1024,capBytes:5*GB,freeBytes:5*GB-1024,pageCount:1,audioCount:0},
  counts:{active:1,queued:0,paused:0,total:1},latestFailure:null,
  tasks:[{id:'t5',url:'https://weread.qq.com/web/reader/book',title:'测试书',scopeText:'连续 5 章',engine:'breeze',status:'downloading',progressKnown:false,crawling:true,pagesFormatted:1,segmentsDone:0,segmentsTotal:12,bps:0}]
 };
 const window={precache:{onState(){},request:async()=>mockState}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});
 await new Promise(r=>setImmediate(r));
 const txt=document.querySelector('.task-row').textContent;
 assert.match(txt,/已整理 1 页 · 音频完成 0 页/);
 assert.match(txt,/音频已就绪 0 段 · 总段数待确认/);
 assert.doesNotMatch(txt,/0\/12|%/);
});

test('从当前页到书末跨章节及旧页数上限，恢复时跳过已完成的页',async()=>{
 const url='https://weread.qq.com/web/reader/book';
 const pageText=index=>'第 '+index+' 页的正文';
 let index=0,closed=0;
 const crawl=createBookCrawler({
  open:async()=>{index=0;return {};},
  inspect:async()=>({status:'ready',url,text:pageText(index),chapter:'章 '+Math.floor(index/5),nextFound:index<72,navigation:{nextChapter:index%5===4}}),
  advance:async()=>{index++;},close:async()=>{closed++;},delay:async()=>{},settle:async()=>{}
 });
 const collect=async options=>{
  const found=[];
  for await(const page of crawl({url,scope:{mode:'remainder'},...options}))found.push(page.text);
  return found;
 };
 assert.deepEqual(await collect({anchorText:pageText(2)}),Array.from({length:71},(_,i)=>pageText(i+2)));
 assert.deepEqual(await collect({anchorText:pageText(55),skipAnchor:true}),Array.from({length:17},(_,i)=>pageText(i+56)));
 await assert.rejects(collect({anchorText:'找不到的正文',skipAnchor:true}),/未能确认原书页/);
 assert.equal(closed,3);
});

test('整本模式从中间页确认书首，随后连续缓存到真实书末',async()=>{
 const url='https://weread.qq.com/web/reader/book';
 const lines=['开头的内容写着清晨露水。','中间一页写着沿街商铺。','末尾的内容是日落归途。'];
 let index=1,rewound=0;
 const crawl=createBookCrawler({
  open:async()=>({}),close:async()=>{},delay:async()=>{},settle:async()=>{},
  advance:async()=>{index++;},
  retreat:async()=>{rewound++;index--;},
  inspect:async()=>({status:'ready',url,text:lines[index],chapter:'章'+index,nextFound:index<2,navigation:{previousFound:index>0,bookStart:index===0,bookEnd:index===2}})
 });
 const seen=[];
 for await(const page of crawl({url,scope:{mode:'book'}}))seen.push(page.text);
 assert.equal(rewound,1);
 assert.deepEqual(seen,lines);
});

test('整本缓存尚未确认书首或书末时失败，不虚报完成',async()=>{
 const url='https://weread.qq.com/web/reader/book';
 for(const begin of [false,true]){
  const crawl=createBookCrawler({
   open:async()=>({}),close:async()=>{},delay:async()=>{},settle:async()=>{},
   advance:async()=>{},retreat:async()=>{},
   inspect:async()=>({status:'ready',url,text:'示例正文段落有足够内容。',nextFound:false,navigation:{bookStart:begin,previousFound:false,bookEnd:false}})
  });
  async function collect(){for await(const _ of crawl({url,scope:{mode:'book'}})){}}
  await assert.rejects(collect(),begin?/书末/:/书首/);
 }
});
