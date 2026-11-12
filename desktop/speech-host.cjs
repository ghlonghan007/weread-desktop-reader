'use strict';
const {BrowserWindow,ipcMain,safeStorage,net}=require('electron');const path=require('node:path');const fs=require('node:fs');
const {pathToFileURL}=require('node:url');const {randomUUID,createHash}=require('node:crypto');
const {SpeechSettings,synthesize302,validateConfig}=require('./cloud-speech.cjs');const {AudioCache}=require('./audio-cache.cjs');
const {AudioPlayer}=require('./audio-player.cjs');const {SpeechSession}=require('./speech-session.cjs');const {createReadAhead}=require('./read-ahead.cjs');
const {allowedURL,isBookURL,bookIdentity}=require('./policy.cjs');const {ReaderLeasePool}=require('./reader-lease.cjs');const {cropRect,recognizePNG}=require('./ocr-service.cjs');const {reflow,hasBody}=require('../extension/ocr-layout.js');
const {AgentSettings,LayoutAgent,input:layoutInput,localFormat}=require('./layout-agent.cjs');const {BreezeSpeech}=require('./breeze-speech.cjs');
const {getVoice}=require('./breeze-voices.cjs');const {BreezeAPISettings,synthesizeBreezeAPI,checkBreezeAPI,voiceID}=require('./breeze-api.cjs');
const {MeooSettings,synthesizeMeoo,checkMeoo,validateMeooConfig}=require('./meoo-speech.cjs');
const {BookCacheManager,PersistentAudioStore,SynthesisScheduler,createBookCrawler}=require('./book-cache.cjs');
const {bookMetadata}=require('./ui-state.cjs');
const SAMPLE='你好，这是微信读书朗读器的语音测试。后续页面会提前准备，音频在本机按段播放。';
function installSpeechHost({app,win,view,readerSession,status,getRate=()=>1,setRate=async()=>{},getPlaybackOptions=()=>({auto:true,prebuffer:true}),onOpenCachedBook=async()=>{}}){
 const shellURL=pathToFileURL(path.join(__dirname,'shell.html')).href,settingsURL=pathToFileURL(path.join(__dirname,'settings.html')).href,precacheURL=pathToFileURL(path.join(__dirname,'precache.html')).href;
 const settings=new SpeechSettings({file:path.join(app.getPath('userData'),'speech-settings.json'),secure:safeStorage});
 const breezeAPI=new BreezeAPISettings({file:path.join(app.getPath('userData'),'breeze-api-settings.json'),secure:safeStorage});
 const meoo=new MeooSettings({file:path.join(app.getPath('userData'),'meoo-settings.json'),secure:safeStorage});
 const engineKey=engine=>engine==='breeze-api'?breezeAPI.getKey():engine==='meoo'?meoo.getKey():settings.getKey();
 const isCloudKeyEngine=engine=>['302','breeze-api','meoo'].includes(engine);
 const selectedSettings=()=>{const value=settings.public();if(value.engine==='breeze-api')return {...value,...breezeAPI.public()};if(value.engine==='meoo'){const {models,...pub}=meoo.public();return {...value,...pub};}return value;};
 const breeze=new BreezeSpeech({file:path.join(app.getPath('userData'),'breeze-runtime.json'),workerPath:app.isPackaged?path.join(process.resourcesPath,'breeze-worker.py'):path.join(__dirname,'breeze-worker.py'),status});
 const precacheDir=path.join(app.getPath('userData'),'book-precache');
 let bookCache=null;
 const persistentStore=new PersistentAudioStore({dir:precacheDir,getCapBytes:()=>bookCache?bookCache.settings.capBytes:5*1024*1024*1024});
 const cacheDir=path.join(app.getPath('temp'),'WereadReaderPreview-audio-'+randomUUID()),cache=new AudioCache({dir:cacheDir,persistentStore});
 const layoutSettings=new AgentSettings({file:path.join(app.getPath('userData'),'text-agent-settings.json'),secure:safeStorage}),formatter=new LayoutAgent({settings:layoutSettings,fetchImpl:(...args)=>net.fetch(...args)});
 let frontLayout=null;function cancelLayout(){frontLayout?.abort();frontLayout=null;}
 let settingsWindow=null,precacheWindow=null,disposed=false,preflight=null;const backgroundWindows=new Set(),readerPool=new ReaderLeasePool(),precachePool=new ReaderLeasePool();
 const player=new AudioPlayer(command=>{if(!win.isDestroyed())win.webContents.send('reader:audio',command);},progress=>service.audioProgress(progress));
 const trustedShell=event=>!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;
 const trustedSettings=event=>settingsWindow&&!settingsWindow.isDestroyed()&&event.sender===settingsWindow.webContents&&event.senderFrame===settingsWindow.webContents.mainFrame&&event.senderFrame.url===settingsURL;
 const trustedPrecache=event=>precacheWindow&&!precacheWindow.isDestroyed()&&event.sender===precacheWindow.webContents&&event.senderFrame===precacheWindow.webContents.mainFrame&&event.senderFrame.url===precacheURL;
 const trustedReader=(event,request)=>!view.webContents.isDestroyed()&&event.sender===view.webContents&&event.senderFrame===view.webContents.mainFrame&&isBookURL(event.senderFrame.url)&&request?.url===event.senderFrame.url;
 const notify=()=>{if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-settings-changed');};
 function cancelled(signal){if(signal?.aborted)throw new DOMException('已取消','AbortError');}
 async function ask(worker,action,signal){
  cancelled(signal);if(worker.isDestroyed())throw new Error('后台阅读视图已关闭。');
  const nonce=randomUUID();return new Promise((resolve,reject)=>{
   let done=false;const timer=setTimeout(()=>finish(new Error('后台页面未就绪。')),6000);
   function finish(error,result){if(done)return;done=true;clearTimeout(timer);worker.webContents.removeListener('did-start-navigation',navigated);ipcMain.removeListener('reader:prefetch-response',reply);signal?.removeEventListener('abort',cancel);worker.removeListener('closed',closed);error?reject(error):resolve(result);}
   function navigated(_event,next,isInPlace,isMainFrame){if(action==='next'&&isMainFrame&&!isInPlace&&isBookURL(next)&&isBookURL(worker.webContents.getURL())&&bookIdentity(next)===bookIdentity(worker.webContents.getURL()))finish(null,{status:'loading',url:next,text:'',advanced:true});}
   function cancel(){finish(new DOMException('已取消','AbortError'));}
   function closed(){finish(new Error('后台阅读视图已关闭。'));}
   function reply(event,payload){if(event.sender!==worker.webContents||event.senderFrame!==worker.webContents.mainFrame||payload?.nonce!==nonce)return;const result=payload.response;
    if(!result||typeof result.url!=='string'||(action!=='next'&&result.url!==worker.webContents.getURL())||!isBookURL(result.url)||typeof result.text!=='string'||result.text.length>50000){finish(new Error('后台页面响应无效。'));return;}finish(null,result);
   }
   ipcMain.on('reader:prefetch-response',reply);worker.webContents.on('did-start-navigation',navigated);signal?.addEventListener('abort',cancel,{once:true});worker.once('closed',closed);worker.webContents.send('reader:prefetch-request',{nonce,action});
  });
 }
 async function openWorker(pool,url,signal,ownerSignal){
  cancelled(signal);const bounds=view.getBounds(),zoom=view.webContents.getZoomFactor()||.5,width=Math.max(480,bounds.width||960),height=Math.max(360,bounds.height||600),key=JSON.stringify([bookIdentity(url),width,height,zoom]);
  return pool.acquire({key,signal,ownerSignal,create:async()=>{
   const worker=new BrowserWindow({show:false,width,height,useContentSize:true,webPreferences:{session:readerSession,preload:path.join(__dirname,'prefetch-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
   backgroundWindows.add(worker);worker.webContents.setZoomMode('isolated');worker.webContents.setZoomFactor(zoom);worker.webContents.on('did-finish-load',()=>{if(!worker.isDestroyed())worker.webContents.setZoomFactor(zoom);});
   worker.webContents.setWindowOpenHandler(()=>({action:'deny'}));worker.webContents.on('will-attach-webview',event=>event.preventDefault());
   for(const name of ['will-navigate','will-redirect'])worker.webContents.on(name,(event,next)=>{if(!allowedURL(next))event.preventDefault();});
   const stop=()=>{if(!worker.isDestroyed())worker.destroy();};signal?.addEventListener('abort',stop,{once:true});worker.once('closed',()=>{backgroundWindows.delete(worker);signal?.removeEventListener('abort',stop);});
   try{await Promise.race([worker.loadURL(url),new Promise((_,reject)=>{const timer=setTimeout(()=>{stop();reject(new Error('后台页面加载超时。'));},25000);timer.unref();worker.once('closed',()=>clearTimeout(timer));worker.webContents.once('did-finish-load',()=>clearTimeout(timer));})]);cancelled(signal);signal?.removeEventListener('abort',stop);return worker;}
   catch{stop();cancelled(signal);throw new Error('后台书页加载失败，暂只缓存当前页。');}
  }});
 }
 async function inspectWorker(worker,signal){
  if(worker.webContents.isLoadingMainFrame?.())return {status:'loading',url:worker.webContents.getURL(),text:'',nextFound:false};
  const result=await ask(worker,'inspect',signal);cancelled(signal);
  const meta=bookMetadata(worker.webContents.getTitle?.()||'');
  const title=meta?.title||'';
  if(result.status==='blocked')return {...result,title};
  if(['unsupported','loading'].includes(result.status)&&result.rect&&process.platform==='darwin'){
   const [width,height]=worker.getContentSize(),rect=cropRect(result.rect,{width,height},worker.webContents.getZoomFactor()),url=result.url;
   const image=await worker.webContents.capturePage(rect,{stayHidden:true,stayAwake:true}),png=image.toPNG();
   const binary=app.isPackaged?path.join(process.resourcesPath,'weread-ocr'):path.join(__dirname,'../work/native/weread-ocr');
   const lines=await recognizePNG(binary,png);cancelled(signal);
   if(worker.isDestroyed()||worker.webContents.getURL()!==url)throw new Error('后台页面已变化。');
   const hash=createHash('sha256').update(png).digest('hex'),check=await worker.webContents.capturePage(rect,{stayHidden:true,stayAwake:true});
   if(createHash('sha256').update(check.toPNG()).digest('hex')!==hash)return {...result,title,status:'loading',navigation:{...result.navigation,ocrLines:lines.length,frameChanged:true}};
   const text=reflow(lines,{chapter:result.chapter});
   if(hasBody(text,{chapter:result.chapter}))return {...result,title,status:'ready',text,hash};
   return {...result,title,navigation:{...result.navigation,ocrLines:lines.length,ocrCharacters:text.length,titleOnly:true}};
  }
  return {...result,title};
 }
 const readAhead=createReadAhead({
  open:(url,signal,ownerSignal)=>openWorker(readerPool,url,signal,ownerSignal),
  inspect:inspectWorker,
  advance:(worker,signal)=>ask(worker,'next',signal),
  close:worker=>readerPool.release(worker)
 });
 const crawlPages=createBookCrawler({
  open:(url,signal,ownerSignal)=>openWorker(precachePool,url,signal,ownerSignal),
  inspect:inspectWorker,
  advance:(worker,signal)=>ask(worker,'next',signal),
  close:worker=>precachePool.release(worker)
 });
 // Chromium follows the user's system proxy/PAC settings; Node fetch does not.
 const rawSynthesize=request=>request.engine==='breeze'?breeze.synthesize(request):request.engine==='breeze-api'?synthesizeBreezeAPI({...request,fetchImpl:(...args)=>net.fetch(...args)}):request.engine==='meoo'?synthesizeMeoo({...request,cookie:request.apiKey,fetchImpl:(...args)=>net.fetch(...args)}):synthesize302({...request,fetchImpl:(...args)=>net.fetch(...args)});
 const synthScheduler=new SynthesisScheduler({synthesize:rawSynthesize,store:persistentStore,concurrency:1});
 const synthesize=(request,priority='high')=>synthScheduler.run(request,{priority});
 const diagnostic=metrics=>{try{fs.writeFileSync(path.join(app.getPath('userData'),'cache-diagnostics.json'),JSON.stringify(metrics),{mode:0o600});}catch{}};
 async function formatForReading(request){try{return await formatter.format(request);}catch(error){cancelled(request.signal);if(error.name==='AbortError')throw error;const text=localFormat(layoutInput(request.text,{chapter:request.chapter||''}));status('正文 Agent 未完成，本页已使用本地无损排版。');return {text,agent:false,fallback:true};}}
 const formattedReadAhead=async function*(request){for await(const next of readAhead(request)){const result=await formatForReading({text:next.text,chapter:next.chapter||'',url:next.url,signal:request.signal,priority:'high'});yield {...next,rawText:next.text,text:result.text,agent:result.agent===true,fallback:result.fallback===true};}};
 const service=new SpeechSession({cache,settings:{public:selectedSettings,getKey:()=>engineKey(settings.public().engine)},player,breezeVoice:()=>getVoice(breeze.voiceId),readAhead:formattedReadAhead,status,synthesize:request=>synthesize(request,'high'),diagnostic,onLyrics:value=>{if(!win.isDestroyed())win.webContents.send('reader:lyrics',value);},onTimeline:value=>{if(!win.isDestroyed())win.webContents.send('reader:timeline',value);},onProgress:progress=>{if(!win.isDestroyed())win.webContents.send('reader:cache-state',progress);try{const safe=Object.fromEntries(['retainedSegments','readySegments','totalSegments','current','last','knownPages','readyPages','waiting','blocked','generatedSegments','duplicateGenerations','windowHistory','recentPlaybacks','lastPlayback'].filter(k=>Object.hasOwn(progress,k)).map(k=>[k,progress[k]]));fs.writeFileSync(path.join(app.getPath('userData'),'cache-progress.json'),JSON.stringify(safe),{mode:0o600});}catch{}}});
 function broadcastPrecache(state){
  if(!win.isDestroyed())win.webContents.send('reader:precache-state',state);
  if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.webContents.send('reader:precache-state',state);
 }
 bookCache=new BookCacheManager({
  dir:precacheDir,
  store:persistentStore,
  getVoiceConfig:()=>{
   const cfg=service.config();
   const label=cfg.engine==='breeze'?(cfg.voiceName||'本地 Breeze'):cfg.engine==='breeze-api'?`Breeze 云端 · ${cfg.voice}`:cfg.engine==='meoo'?`Meoo 云端 · ${cfg.voiceName||cfg.voice}`:`302 云端 · ${cfg.voice}`;
   return {engine:cfg.engine,model:cfg.model,voice:cfg.voice,label};
  },
  synthesize:request=>synthesize({...request,...(isCloudKeyEngine(request.engine)?{apiKey:engineKey(request.engine)}:{})},'low'),
  formatPage:request=>formatForReading({...request,priority:'low'}),
  crawlPages,
  isOnline:()=>typeof net.isOnline==='function'?net.isOnline():true,
  isWifi:()=>typeof net.isOnline==='function'?net.isOnline():true,
  onChange:broadcastPrecache
 });
 const summary=()=>{const storeStats=persistentStore.stats();return {rate:getRate(),breeze:breeze.info(),breezeAPI:breezeAPI.public(),meoo:meoo.public(),cacheBytes:[...cache.entries.values()].filter(i=>!i.persisted).reduce((sum,item)=>sum+item.bytes,0)+storeStats.usedBytes};};
 async function sample(){
  if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-stopped');service.cancel();const config=service.config(),identity={book:'sample',text:SAMPLE,engine:config.engine,model:config.model,voice:config.voice};
  await cache.ensure(identity,signal=>synthesize({...identity,...(isCloudKeyEngine(config.engine)?{apiKey:engineKey(config.engine)}:{}),signal}));
  await player.play(await cache.read(identity),{rate:1});
 }
 function openSettings(section='speech'){
  if(section==='precache'){openPrecache();return;}
  const tab=section==='layout'?'layout':'speech';
  if(settingsWindow&&!settingsWindow.isDestroyed()){settingsWindow.show();settingsWindow.focus();settingsWindow.webContents.send('reader:settings-tab',tab);return;}
  settingsWindow=new BrowserWindow({parent:win,width:960,height:760,minWidth:760,minHeight:640,title:'语音设置',backgroundColor:'#100E0C',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),webPreferences:{preload:path.join(__dirname,'settings-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  settingsWindow.webContents.on('will-navigate',event=>event.preventDefault());settingsWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  settingsWindow.on('closed',()=>settingsWindow=null);const owned=settingsWindow;void owned.loadFile(path.join(__dirname,'settings.html')).then(()=>{if(!owned.isDestroyed())owned.webContents.send('reader:settings-tab',tab);});
 }
 function openPrecache(){
  if(precacheWindow&&!precacheWindow.isDestroyed()){precacheWindow.show();precacheWindow.focus();return;}
  precacheWindow=new BrowserWindow({parent:win,width:1120,height:800,minWidth:880,minHeight:640,title:'预缓存 · 下载器',backgroundColor:'#100E0C',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),webPreferences:{preload:path.join(__dirname,'precache-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  precacheWindow.webContents.on('will-navigate',event=>event.preventDefault());precacheWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  precacheWindow.on('closed',()=>precacheWindow=null);const owned=precacheWindow;void owned.loadFile(path.join(__dirname,'precache.html')).then(()=>{if(!owned.isDestroyed())owned.webContents.send('reader:precache-state',bookCache.public());});
 }
 ipcMain.handle('reader:open-speech-settings',(event,section)=>{if(!trustedShell(event))return false;openSettings(section);return true;});
 ipcMain.handle('reader:open-precache',event=>{if(!trustedShell(event))return false;openPrecache();return true;});
 ipcMain.handle('reader:precache',async(event,request)=>{
  if((!trustedShell(event)&&!trustedPrecache(event))||!request||typeof request.action!=='string')return {ok:false,error:'预缓存请求无效。'};
  try{
   if(request.action==='get'){
    const wc=view?.webContents,url=wc&&!wc.isDestroyed()&&isBookURL(wc.getURL())?wc.getURL():'';
    const meta=wc&&!wc.isDestroyed()?bookMetadata(wc.getTitle?.()||''):null;
    const rawTitle=wc&&!wc.isDestroyed()?(wc.getTitle?.()||''):'';
    const parts=rawTitle.replace(/\s*[-—|]\s*微信读书.*$/u,'').split(/\s+-\s+/u);
    const chapter=parts.length>2?parts[1]:'';
    return {ok:true,...bookCache.public(),currentBook:url?{url,title:meta?.title||'',author:meta?.author||'',chapter}:null};
   }
   if(request.action==='enqueue')return {ok:true,...await bookCache.enqueue(request)};
   if(request.action==='pause')return {ok:true,...await bookCache.pauseTask(String(request.id||''))};
   if(request.action==='resume')return {ok:true,...await bookCache.resumeTask(String(request.id||''),{confirmCloudFee:request.confirmCloudFee===true})};
   if(request.action==='pause-all')return {ok:true,...await bookCache.pauseAll()};
   if(request.action==='resume-all')return {ok:true,...await bookCache.resumeAll()};
   if(request.action==='cancel')return {ok:true,...await bookCache.cancelTask(String(request.id||''))};
   if(request.action==='settings')return {ok:true,...await bookCache.updateSettings(request)};
   if(request.action==='clear'){service.cancel({forget:true});await cache.clear();const state=await bookCache.clearAll();notify();return {ok:true,...state};}
   if(request.action==='play'){
    if(!isBookURL(request.url))throw new Error('无效的缓存书籍链接。');
    await onOpenCachedBook(request.url);
    if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.blur();
    if(!win.isDestroyed())win.focus();
    return {ok:true};
   }
   return {ok:false,error:'不支持的预缓存操作。'};
  }catch(error){return {ok:false,code:error?.code||'',error:error.message||'预缓存操作未完成。'};}
 });
 ipcMain.handle('reader:seek-audio',(event,request)=>{
  if(!trustedShell(event))return {ok:false,error:'播放位置请求无效。'};
  try{service.seekTarget(request);if(view.webContents.isDestroyed()||view.webContents.getURL()!==service.session.url)throw new Error('书页已变化。');view.webContents.send('reader:panel-command',{action:'seek-audio',id:request.id,...(Object.hasOwn(request,'index')?{index:request.index}:{seconds:request.seconds})});return {ok:true};}catch(error){return {ok:false,error:error.message};}
 });
 ipcMain.handle('reader:speech-settings',async(event,request)=>{
  if(!trustedSettings(event)||!request||typeof request.action!=='string')return {ok:false,error:'语音设置请求无效。'};
  try{
   if(request.action==='get-layout')return {ok:true,...layoutSettings.public()};
   if(request.action==='save-layout'){await layoutSettings.save(request);cancelLayout();formatter.reset();service.cancel({forget:true});notify();return {ok:true,...layoutSettings.public()};}
   if(request.action==='clear-layout-key'){await layoutSettings.clearKey();cancelLayout();formatter.reset();service.cancel({forget:true});notify();return {ok:true,...layoutSettings.public()};}
   if(request.action==='test-layout'){if(!layoutSettings.public().enabled)throw new Error('请先启用并保存正文 Agent。');const result=await formatter.format({text:'这是第一行，\n接着读下去。'});return {ok:true,...result};}
   if(request.action==='check-breeze'){breeze.paths(request.breezeRoot);return {ok:true,breeze:{root:request.breezeRoot,ready:true,detail:'4bit 本地资源已就绪 · 每段生成后卸载模型'}};}
   if(request.action==='check-breeze-api')return {ok:true,...await checkBreezeAPI({voice:breezeAPI.voice,apiKey:breezeAPI.getKey(),fetchImpl:(...args)=>net.fetch(...args)})};
   if(request.action==='check-meoo')return {ok:true,...await checkMeoo({model:meoo.model,voice:meoo.voice,cookie:meoo.getKey(),fetchImpl:(...args)=>net.fetch(...args)})};
   if(request.action==='get')return {ok:true,...settings.public(),...summary()};
   if(request.action==='save'){validateConfig(request);if(request.rate!==undefined&&(!Number.isFinite(request.rate)||request.rate<.5||request.rate>2))throw new Error('语速设置无效。');if(request.engine==='breeze-api')voiceID(request.breezeAPIVoice===undefined?breezeAPI.voice:request.breezeAPIVoice);if(request.engine==='meoo')validateMeooConfig({model:request.meooModel===undefined?meoo.model:request.meooModel,voice:request.meooVoice===undefined?meoo.voice:request.meooVoice});if(request.engine==='breeze'){getVoice(request.breezeVoiceId===undefined?breeze.voiceId:request.breezeVoiceId);breeze.paths(request.breezeRoot);service.cancel();breeze.cancel();await breeze.configure(request.breezeRoot,request.breezeVoiceId);}if(request.engine==='breeze-api')await breezeAPI.save({voice:request.breezeAPIVoice,apiKey:request.breezeAPIKey});if(request.engine==='meoo')await meoo.save({model:request.meooModel,voice:request.meooVoice,cookie:request.meooCookie});await settings.save(request);if(request.rate!==undefined)await setRate(request.rate);service.cancel({forget:true});await cache.clear();notify();return {ok:true,...settings.public(),...summary()};}
   if(request.action==='clear-key'){if(request.engine==='breeze-api')await breezeAPI.clearKey();else if(request.engine==='meoo')await meoo.clearKey();else await settings.clearKey();service.cancel({forget:true});await cache.clear();notify();return {ok:true,...settings.public(),...summary()};}
   if(request.action==='clear-cache'){service.cancel({forget:true});await cache.clear();await bookCache.clearAll();notify();return {ok:true,...summary()};}
   if(request.action==='sample'){await sample();return {ok:true};}
   return {ok:false,error:'不支持的语音设置操作。'};
  }catch(error){return {ok:false,error:error.name==='AbortError'?(request.action==='test-layout'?'排版测试已停止。':'试听已停止。'):error.message};}
 });
 ipcMain.handle('reader:layout',async(event,request)=>{
  if(!trustedReader(event,request))return {ok:false,error:'当前页面不能使用正文整理服务。'};
  try{
   if(request.action==='status'){const config=layoutSettings.public();return {ok:true,enabled:config.enabled,model:config.model};}
   if(request.action==='cancel'){cancelLayout();return {ok:true};}
   if(request.action!=='format'||!Number.isSafeInteger(request.token)||request.token<0)throw new Error('正文整理请求无效。');
   frontLayout?.abort();const controller=new AbortController();frontLayout=controller;
   try{const result=await formatForReading({text:request.text,chapter:typeof request.chapter==='string'?request.chapter.slice(0,200):'',url:request.url,signal:controller.signal});if(controller.signal.aborted||frontLayout!==controller||!trustedReader(event,request))throw new DOMException('已取消','AbortError');return {ok:true,...result};}
   finally{if(frontLayout===controller)frontLayout=null;}
  }catch(error){return {ok:false,error:error.name==='AbortError'?'正文整理已停止。':error.message};}
 });
 ipcMain.handle('reader:speech',async(event,request)=>{
  if(!trustedReader(event,request))return {ok:false,error:'当前页面不能使用朗读服务。'};
  try{
   switch(request.action){
    case 'status':return {ok:true,...selectedSettings(),breezeVoice:breeze.voicePublic(),rate:getRate(),...getPlaybackOptions(),continuation:service.continuationFor(request.url)};
    case 'prepare-turn':service.authorizeNavigation(request);if(bookCache.settings.autoNextChapter){const meta=bookMetadata(view.webContents.getTitle?.()||'');void bookCache.enqueue({url:request.url,title:meta?.title||'',author:meta?.author||'',scope:{mode:'chapter',count:1},autoTriggered:true}).catch(()=>{});}return {ok:true};
    case 'cached-page':return {ok:true,...service.cachedPage(request)};
    case 'peek-next':return {ok:true,...service.peekNext(request)};
    case 'wait-buffer':await service.waitBuffer(request);return {ok:true};
    case 'play-now':service.playNow(request);return {ok:true};
    case 'begin':return {ok:true,...await service.begin(request)};
    case 'speak':await service.speak(request);return {ok:true};
    case 'seek':return {ok:true,...service.seek(request)};
    case 'check-ahead':{
     if(typeof request.text!=='string'||!request.text.trim()||request.text.length>50000)throw new Error('请先确认当前页正文。');
     preflight?.abort();const controller=new AbortController();preflight=controller;
     try{let found=0,anchor;for await(const next of readAhead({page:1,last:6,url:request.url,text:request.text,signal:controller.signal,ownerSignal:controller.signal})){found++;anchor=next;}if(anchor?.number===6)for await(const next of readAhead({page:6,last:10,url:anchor.url,text:anchor.text,signal:controller.signal,ownerSignal:controller.signal}))found++;if(!found)throw new Error('未找到可读取的下一页。');return {ok:true,pages:found};}
     catch(error){if(error.diagnostics)diagnostic(error.diagnostics);throw error;}
     finally{controller.abort();if(preflight===controller)preflight=null;}
    }
    case 'pause':service.pause();return {ok:true};
    case 'resume':service.resume();return {ok:true};
    case 'cancel':cancelLayout();preflight?.abort();service.cancel();return {ok:true};
    case 'sample':await sample();return {ok:true};
    default:return {ok:false,error:'不支持的朗读操作。'};
   }
  }catch(error){return {ok:false,error:error.name==='AbortError'?'朗读已停止。':error.message};}
 });
 const audioComplete=(event,result)=>{if(trustedShell(event))player.complete(result);};ipcMain.on('reader:audio-complete',audioComplete);
 const audioProgress=(event,result)=>{if(trustedShell(event))player.report(result);};ipcMain.on('reader:audio-progress',audioProgress);
 const stopOnNavigation=(_event,_url,isInPlace,isMainFrame)=>{if(isMainFrame&&!isInPlace){cancelLayout();if(!service.continuationFor(_url))service.cancel();}};view.webContents.on('did-start-navigation',stopOnNavigation);
 function clean(){readerPool.dispose();precachePool.dispose();bookCache.dispose();synthScheduler.cancelAll();breeze.dispose();cancelLayout();formatter.cancelPending();preflight?.abort();service.cancel();for(const worker of backgroundWindows)if(!worker.isDestroyed())worker.destroy();try{fs.rmSync(cacheDir,{recursive:true,force:true});}catch{}}
 app.on('will-quit',clean);
 function dispose(){if(disposed)return;disposed=true;clean();if(settingsWindow&&!settingsWindow.isDestroyed())settingsWindow.destroy();if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.destroy();app.removeListener('will-quit',clean);ipcMain.removeListener('reader:audio-complete',audioComplete);ipcMain.removeListener('reader:audio-progress',audioProgress);for(const channel of ['reader:open-speech-settings','reader:open-precache','reader:precache','reader:speech-settings','reader:speech','reader:layout','reader:seek-audio'])ipcMain.removeHandler(channel);}
 return {openSettings,openPrecache,getPrecache:()=>bookCache.public(),dispose,stop(){cancelLayout();formatter.cancelPending();preflight?.abort();if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-stopped');service.cancel({forget:true});}};
}
module.exports={installSpeechHost};
