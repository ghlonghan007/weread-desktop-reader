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
 const window={precache:{onState:fn=>{onState=fn;},request:async req=>{calls.push(req);return mockState;}}};
 vm.runInNewContext(fs.readFileSync('desktop/precache.js','utf8'),{window,document});
 await new Promise(r=>setImmediate(r));
 assert.equal(document.getElementById('meter-value').textContent,'1.8 GB / 5 GB');
 assert.equal(document.querySelectorAll('.task-row').length,3);
 assert.equal(document.getElementById('failure-banner').hidden,false);
 assert.match(document.getElementById('failure-text').textContent,/不会自动购买/);
 assert.match(document.getElementById('bar-status').textContent,/DOWNLOADING/);

 await document.querySelector('.play-badge').onclick();
 assert.equal(calls.at(-1).action,'play');
 assert.equal(calls.at(-1).url,'https://weread.qq.com/web/reader/done');
 assert.equal(typeof onState,'function');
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
