'use strict';
const {BrowserWindow,ipcMain,safeStorage,net,clipboard}=require('electron');const path=require('node:path');const fs=require('node:fs');
const {pathToFileURL}=require('node:url');const {randomUUID,createHash}=require('node:crypto');
const {SpeechSettings,synthesize302,validateConfig}=require('./cloud-speech.cjs');const {AudioCache,splitAudioText}=require('./audio-cache.cjs');
const {AudioPlayer}=require('./audio-player.cjs');const {SpeechSession}=require('./speech-session.cjs');const {createReadAhead}=require('./read-ahead.cjs');
const {allowedURL,isBookURL,bookIdentity}=require('./policy.cjs');const {ReaderLeasePool}=require('./reader-lease.cjs');const {cropRect,recognizePNG}=require('./ocr-service.cjs');const {reflow,hasBody}=require('../extension/ocr-layout.js');
const {AgentSettings,LayoutAgent,input:layoutInput,localFormat}=require('./layout-agent.cjs');const {BreezeSpeech}=require('./breeze-speech.cjs');
const {getVoice,publicVoices}=require('./breeze-voices.cjs');const {BreezeAPISettings,synthesizeBreezeAPI,checkBreezeAPI,voiceID}=require('./breeze-api.cjs');
const {MeooSettings,synthesizeMeoo,checkMeoo,validateMeooConfig}=require('./meoo-speech.cjs');
const {BookCacheManager,PersistentAudioStore,SynthesisScheduler,createBookCrawler}=require('./book-cache.cjs');
const {bookMetadata}=require('./ui-state.cjs');
const {buildMobileListenSource}=require('./mobile-listen-source.cjs');
const {MobileSyncSettings,mobileBookID,publishMobileBook,verifyMobileAutoSync,syncedMobileBookLink}=require('./mobile-sync-client.cjs');
const {MobileAutoSync}=require('./mobile-auto-sync.cjs');
const makeQRCode=require('qrcode-generator');
const SAMPLE='你好，这是微信读书朗读器的语音测试。后续页面会提前准备，音频在本机按段播放。';
function installSpeechHost({app,win,view,readerSession,status,getRate=()=>1,setRate=async()=>{},getPanel=()=>null,getPlaybackOptions=()=>({auto:true,prebuffer:true}),getReaderViewport=null,onOpenCachedBook=async()=>{},onAudio=()=>{},onAudioProgress=()=>{}}){
 const shellURL=pathToFileURL(path.join(__dirname,'shell.html')).href,settingsURL=pathToFileURL(path.join(__dirname,'settings.html')).href,precacheURL=pathToFileURL(path.join(__dirname,'precache.html')).href;
 const settings=new SpeechSettings({file:path.join(app.getPath('userData'),'speech-settings.json'),secure:safeStorage});
 const breezeAPI=new BreezeAPISettings({file:path.join(app.getPath('userData'),'breeze-api-settings.json'),secure:safeStorage});
 const meoo=new MeooSettings({file:path.join(app.getPath('userData'),'meoo-settings.json'),secure:safeStorage});
 const engineKey=engine=>engine==='breeze-api'?breezeAPI.getKey():engine==='meoo'?meoo.getKey():settings.getKey();
 const isCloudKeyEngine=engine=>['302','breeze-api','meoo'].includes(engine);
 const selectedSettings=()=>{const value=settings.public();if(value.engine==='breeze-api')return {...value,...breezeAPI.public()};if(value.engine==='meoo'){const {models,...pub}=meoo.public();return {...value,...pub};}return value;};
 const breeze=new BreezeSpeech({file:path.join(app.getPath('userData'),'breeze-runtime.json'),workerPath:app.isPackaged?path.join(process.resourcesPath,'breeze-worker.py'):path.join(__dirname,'breeze-worker.py'),status});
 const mobileSettings=new MobileSyncSettings({file:path.join(app.getPath('userData'),'mobile-sync.json'),secure:safeStorage});
 let mobileUpload=null,mobileAddress='';
 const precacheDir=path.join(app.getPath('userData'),'book-precache');
 let bookCache=null,automaticSync=null;
 const persistentStore=new PersistentAudioStore({dir:precacheDir,getCapBytes:()=>bookCache?bookCache.settings.capBytes:5*1024*1024*1024,onChange:()=>automaticSync?.schedule()});
 const cacheDir=path.join(app.getPath('temp'),'WereadReaderPreview-audio-'+randomUUID()),cache=new AudioCache({dir:cacheDir,persistentStore});
 const layoutSettings=new AgentSettings({file:path.join(app.getPath('userData'),'text-agent-settings.json'),secure:safeStorage}),formatter=new LayoutAgent({settings:layoutSettings,fetchImpl:(...args)=>net.fetch(...args)});
 let frontLayout=null;function cancelLayout(){frontLayout?.abort();frontLayout=null;}
 let settingsWindow=null,precacheWindow=null,disposed=false,preflight=null,scopeClearing=false,precacheMutations=0,speechRequests=0,settingsMutations=0,quickVoiceBusy=false;const backgroundWindows=new Set(),readerPool=new ReaderLeasePool(),precachePool=new ReaderLeasePool();
 let readingLayoutFallback=false;
 function setReadingLayoutFallback(value){readingLayoutFallback=value;if(settingsWindow&&!settingsWindow.isDestroyed())settingsWindow.webContents.send('reader:layout-fallback',value);}
 let desktopMuted=false;
 const player=new AudioPlayer(command=>{if(!win.isDestroyed())win.webContents.send('reader:audio',command.type==='play'?{...command,muted:desktopMuted}:command);try{onAudio(command);}catch{}},progress=>{service.audioProgress(progress);try{onAudioProgress(progress);}catch{}});
 function setDesktopMuted(value){desktopMuted=value===true;if(!win.isDestroyed())win.webContents.send('reader:audio',{type:'mute',muted:desktopMuted});}
 const trustedShell=event=>!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;
 const trustedSettings=event=>settingsWindow&&!settingsWindow.isDestroyed()&&event.sender===settingsWindow.webContents&&event.senderFrame===settingsWindow.webContents.mainFrame&&event.senderFrame.url===settingsURL;
 const trustedPrecache=event=>precacheWindow&&!precacheWindow.isDestroyed()&&event.sender===precacheWindow.webContents&&event.senderFrame===precacheWindow.webContents.mainFrame&&event.senderFrame.url===precacheURL;
 const trustedReader=(event,request)=>!view.webContents.isDestroyed()&&event.sender===view.webContents&&event.senderFrame===view.webContents.mainFrame&&isBookURL(event.senderFrame.url)&&request?.url===event.senderFrame.url;
 const notify=value=>{if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-settings-changed',value);};
 let voicePrepareToken=null;
 async function prepareVoiceSettings(){
  const wc=view.webContents,url=wc&&!wc.isDestroyed()?wc.getURL():'';voicePrepareToken=null;
  if(!isBookURL(url))return '';
  const nonce=randomUUID();return new Promise((resolve,reject)=>{
   let done=false;const timer=setTimeout(()=>{if(!wc.isDestroyed()&&wc.getURL()===url)notify({reason:'voice',saved:false});finish(new Error('阅读器尚未准备好，请稍后重试。'));},2000);
   function finish(error){if(done)return;done=true;clearTimeout(timer);ipcMain.removeListener('reader:speech-settings-ready',reply);error?reject(error):resolve(nonce);}
   function reply(event,value){if(value?.nonce!==nonce||value.url!==url||!trustedReader(event,value))return;if(value.ready!==true){finish(new Error('阅读器尚未准备好，请稍后重试。'));return;}voicePrepareToken={nonce,url};finish();}
   ipcMain.on('reader:speech-settings-ready',reply);wc.send('reader:speech-settings-prepare',nonce);
  });
 }
 function cancelled(signal){if(signal?.aborted)throw new DOMException('已取消','AbortError');}
 async function ask(worker,action,signal){
  cancelled(signal);if(worker.isDestroyed())throw new Error('后台阅读视图已关闭。');
  const nonce=randomUUID();return new Promise((resolve,reject)=>{
   let done=false;const timer=setTimeout(()=>finish(new Error('后台页面未就绪。')),6000);
   function finish(error,result){if(done)return;done=true;clearTimeout(timer);worker.webContents.removeListener('did-start-navigation',navigated);ipcMain.removeListener('reader:prefetch-response',reply);signal?.removeEventListener('abort',cancel);worker.removeListener('closed',closed);error?reject(error):resolve(result);}
   function navigated(_event,next,isInPlace,isMainFrame){if(['next','previous'].includes(action)&&isMainFrame&&!isInPlace&&isBookURL(next)&&isBookURL(worker.webContents.getURL())&&bookIdentity(next)===bookIdentity(worker.webContents.getURL()))finish(null,{status:'loading',url:next,text:'',advanced:true});}
   function cancel(){finish(new DOMException('已取消','AbortError'));}
   function closed(){finish(new Error('后台阅读视图已关闭。'));}
   function reply(event,payload){if(event.sender!==worker.webContents||event.senderFrame!==worker.webContents.mainFrame||payload?.nonce!==nonce)return;const result=payload.response;
    if(!result||typeof result.url!=='string'||(action==='inspect'&&result.url!==worker.webContents.getURL())||!isBookURL(result.url)||typeof result.text!=='string'||result.text.length>50000){finish(new Error('后台页面响应无效。'));return;}finish(null,result);
   }
   ipcMain.on('reader:prefetch-response',reply);worker.webContents.on('did-start-navigation',navigated);signal?.addEventListener('abort',cancel,{once:true});worker.once('closed',closed);worker.webContents.send('reader:prefetch-request',{nonce,action});
  });
 }
 async function openWorker(pool,url,signal,ownerSignal){
  const viewport=typeof getReaderViewport==='function'?getReaderViewport():null;
  const bounds=viewport||view.getBounds(),zoom=viewport?.zoom||view.webContents.getZoomFactor()||.5,width=Math.max(480,bounds.width||960),height=Math.max(360,bounds.height||600),key=JSON.stringify([bookIdentity(url),width,height,zoom]);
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
   return {...result,title,hash,navigation:{...result.navigation,ocrLines:lines.length,ocrCharacters:text.length,titleOnly:true}};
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
  retreat:(worker,signal)=>ask(worker,'previous',signal),
  close:worker=>precachePool.release(worker)
 });
 // Chromium follows the user's system proxy/PAC settings; Node fetch does not.
 const rawSynthesize=request=>request.engine==='breeze'?breeze.synthesize(request):request.engine==='breeze-api'?synthesizeBreezeAPI({...request,fetchImpl:(...args)=>net.fetch(...args)}):request.engine==='meoo'?synthesizeMeoo({...request,cookie:request.apiKey,fetchImpl:(...args)=>net.fetch(...args)}):synthesize302({...request,fetchImpl:(...args)=>net.fetch(...args)});
 const synthScheduler=new SynthesisScheduler({synthesize:rawSynthesize,store:persistentStore,concurrency:1,preemptActiveLow:true});
 const synthesize=(request,priority='high')=>synthScheduler.run(request,{priority});
 const diagnostic=metrics=>{try{fs.writeFileSync(path.join(app.getPath('userData'),'cache-diagnostics.json'),JSON.stringify(metrics),{mode:0o600});}catch{}};
 let notifyShelfTimer=null;
 const notifyPersistentChange=()=>{
  if(disposed||notifyShelfTimer)return;
  notifyShelfTimer=setTimeout(()=>{notifyShelfTimer=null;if(!disposed&&!scopeClearing)bookCache?.notify();},250);
  notifyShelfTimer.unref?.();
 };
 const persistForegroundPage=({url,chapter='',rawText,text,agent=false,fallback=false})=>{
  if(disposed||scopeClearing||!isBookURL(url)||typeof text!=='string'||!text.trim())return;
  const wc=view?.webContents,meta=wc&&!wc.isDestroyed()?bookMetadata(wc.getTitle?.()||''):null;
  void persistentStore.savePage({url,title:meta?.title||'',chapter,rawText:rawText||text,text,agent:agent===true,fallback:fallback===true}).then(()=>notifyPersistentChange(),()=>{});
 };
 const persistForegroundAudio=(request,data)=>{
  if(disposed||scopeClearing||!Buffer.isBuffer(data)||!data.length||!/^\/web\/reader\/[a-z0-9]+$/i.test(String(request?.book||'')))return;
  void persistentStore.writeAudio(request,data).then(()=>notifyPersistentChange(),()=>{});
 };
 async function formatForReading(request){try{const result=await formatter.format(request);if(result.agent===true)setReadingLayoutFallback(false);return result;}catch(error){cancelled(request.signal);if(error.name==='AbortError')throw error;const text=localFormat(layoutInput(request.text,{chapter:request.chapter||''}));setReadingLayoutFallback(true);status('正文 Agent 未完成，本页已使用本地无损排版。');return {text,agent:false,fallback:true};}}
 const formattedReadAhead=async function*(request){for await(const next of readAhead(request)){const result=await formatForReading({text:next.text,chapter:next.chapter||'',url:next.url,signal:request.signal,priority:'high'});persistForegroundPage({url:next.url,chapter:next.chapter||'',rawText:next.text,text:result.text,agent:result.agent===true,fallback:result.fallback===true});yield {...next,rawText:next.text,text:result.text,agent:result.agent===true,fallback:result.fallback===true};}};
 const service=new SpeechSession({cache,settings:{public:selectedSettings,getKey:()=>engineKey(settings.public().engine)},player,breezeVoice:()=>getVoice(breeze.voiceId),readAhead:formattedReadAhead,status,synthesize:async request=>{const data=await synthesize(request,'high');persistForegroundAudio(request,data);return data;},diagnostic,onLyrics:value=>{if(!win.isDestroyed())win.webContents.send('reader:lyrics',value);},onTimeline:value=>{if(!win.isDestroyed())win.webContents.send('reader:timeline',value);},onProgress:progress=>{if(!win.isDestroyed())win.webContents.send('reader:cache-state',progress);try{const safe=Object.fromEntries(['retainedSegments','readySegments','totalSegments','current','last','knownPages','readyPages','waiting','blocked','generatedSegments','duplicateGenerations','windowHistory','recentPlaybacks','lastPlayback'].filter(k=>Object.hasOwn(progress,k)).map(k=>[k,progress[k]]));fs.writeFileSync(path.join(app.getPath('userData'),'cache-progress.json'),JSON.stringify(safe),{mode:0o600});}catch{}}});
 let voiceRevision=0;
 function broadcastPrecache(state){
  state={...state,voiceRevision};
  if(!win.isDestroyed())win.webContents.send('reader:precache-state',state);
  if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.webContents.send('reader:precache-state',state);
 }
 bookCache=new BookCacheManager({
  dir:precacheDir,
  store:persistentStore,
  getVoiceConfig:()=>{
   const raw=selectedSettings();
   if(raw.engine==='system')return {engine:'system',model:'',voice:'',label:'系统语音'};
   const cfg=service.config();
   const label=cfg.engine==='breeze'?(cfg.voiceName||'本地 Breeze'):cfg.engine==='breeze-api'?`Breeze 云端 · ${cfg.voice}`:cfg.engine==='meoo'?`Meoo 云端 · ${cfg.voiceName||cfg.voice}`:`302 云端 · ${cfg.voice}`;
   return {engine:cfg.engine,model:cfg.model,voice:cfg.voice,label};
  },
  synthesize:request=>synthesize({...request,...(isCloudKeyEngine(request.engine)?{apiKey:engineKey(request.engine)}:{})},'low'),
  formatPage:request=>formatForReading({...request,priority:'low'}),
  crawlPages,
  isOnline:()=>typeof net.isOnline==='function'?net.isOnline():true,
  isWifi:()=>typeof net.isOnline==='function'?net.isOnline():true,
  onChange:broadcastPrecache,
  onPageCached:()=>automaticSync?.pageCached()
 });
 automaticSync=new MobileAutoSync({
  store:persistentStore,
  canRun:()=>!disposed&&!scopeClearing&&!mobileUpload,
  getVoices:book=>{
   const current=bookCache.currentVoiceConfig();
   const voices=new Map();
   const add=voice=>{
    if(voice?.model&&voice.voice){
     const identity={engine:voice.engine,model:voice.model,voice:voice.voice};
     voices.set(JSON.stringify(identity),identity);
    }
   };
   add(current);
   for(const task of bookCache.tasks||[])if(task.book===book)add(task);
   return [...voices.values()];
  },
  onStatus:value=>{
   if(settingsWindow&&!settingsWindow.isDestroyed())settingsWindow.webContents.send('reader:mobile-auto-status',value);
  }
 });
 automaticSync.configure(mobileSettings.autoConnection());
 const autoSyncSettings=()=>({ok:true,...mobileSettings.public(),library:mobileSettings.library,status:automaticSync.status()});
 const summary=()=>{const storeStats=persistentStore.stats(),version=typeof app.getVersion==='function'?app.getVersion():'';return {version:typeof version==='string'?version.slice(0,100):'',rate:getRate(),breeze:breeze.info(),breezeAPI:breezeAPI.public(),meoo:meoo.public(),cacheBytes:[...cache.entries.values()].filter(i=>!i.persisted).reduce((sum,item)=>sum+item.bytes,0)+storeStats.usedBytes};};
 async function sample(){
  if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-stopped');service.cancel();const config=service.config(),identity={book:'sample',text:SAMPLE,engine:config.engine,model:config.model,voice:config.voice};
  await cache.ensure(identity,signal=>synthesize({...identity,...(isCloudKeyEngine(config.engine)?{apiKey:engineKey(config.engine)}:{}),signal}));
  await player.play(await cache.read(identity),{rate:1});
 }
 function openSettings(section='speech'){
  if(section==='precache'){openPrecache();return;}
  const tab=['layout','cache'].includes(section)?section:'speech';
  if(settingsWindow&&!settingsWindow.isDestroyed()){settingsWindow.show();settingsWindow.focus();settingsWindow.webContents.send('reader:settings-tab',tab);return;}
  settingsWindow=new BrowserWindow({parent:win,width:960,height:760,minWidth:760,minHeight:640,title:'语音设置',backgroundColor:'#f6f4ef',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),webPreferences:{preload:path.join(__dirname,'settings-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  settingsWindow.webContents.on('will-navigate',event=>event.preventDefault());settingsWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  settingsWindow.on('closed',()=>settingsWindow=null);const owned=settingsWindow;void owned.loadFile(path.join(__dirname,'settings.html')).then(()=>{if(!owned.isDestroyed())owned.webContents.send('reader:settings-tab',tab);});
 }
 function openPrecache(){
  if(precacheWindow&&!precacheWindow.isDestroyed()){precacheWindow.show();precacheWindow.focus();return;}
  precacheWindow=new BrowserWindow({parent:win,width:1120,height:800,minWidth:880,minHeight:640,title:'预缓存 · 下载器',backgroundColor:'#f6f4ef',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),webPreferences:{preload:path.join(__dirname,'precache-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  precacheWindow.webContents.on('will-navigate',event=>event.preventDefault());precacheWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  precacheWindow.on('closed',()=>precacheWindow=null);const owned=precacheWindow;void owned.loadFile(path.join(__dirname,'precache.html')).then(()=>{if(!owned.isDestroyed())owned.webContents.send('reader:precache-state',bookCache.public());});
 }
 ipcMain.handle('reader:open-speech-settings',(event,section)=>{if(!trustedShell(event)&&!(trustedPrecache(event)&&['speech','layout','cache'].includes(section)))return false;openSettings(section);return true;});
 ipcMain.handle('reader:open-precache',event=>{if(!trustedShell(event)&&!trustedSettings(event))return false;openPrecache();return true;});
 ipcMain.handle('reader:catalog',async(event,url)=>{
  if(!trustedShell(event)||!isBookURL(url))return {ok:false,error:'目录请求无效。'};
  return readCatalog(url);
 });
 function readCatalog(url){
  const wc=view.webContents,current=wc&&!wc.isDestroyed()?wc.getURL():'';
  if(!isBookURL(current)||bookIdentity(current)!==bookIdentity(url))return {ok:false,error:'请先打开这本书以读取官方目录。'};
  const nonce=randomUUID();return new Promise(resolve=>{
   let done=false,capturing=false;const timer=setTimeout(()=>finish({ok:false,error:'官方目录暂不可用。'}),2500);
   function finish(value){if(done)return;done=true;clearTimeout(timer);ipcMain.removeListener('reader:catalog-response',reply);resolve(value);}
   async function reply(e,payload){if(done||capturing||payload?.nonce!==nonce||payload.url!==current||!trustedReader(e,payload)||wc.getURL()!==current)return;const result=payload.result,items=result?.chapters;if(result?.status!=='ready'||!Array.isArray(items)||!items.length||items.length>1500)return finish({ok:false,error:'官方目录暂不可用，请检查页面是否已加载或清除官方目录搜索。'});const chapters=[];for(const [index,item] of items.entries()){if(!item||item.index!==index||typeof item.title!=='string'||!item.title.trim()||item.title.length>200||![1,2,3].includes(item.level)||typeof item.selected!=='boolean'||typeof item.locked!=='boolean')return finish({ok:false,error:'官方目录结构已变化。'});chapters.push({index,title:item.title,level:item.level,selected:item.selected,locked:item.locked});}if(chapters.filter(item=>item.selected).length>1)return finish({ok:false,error:'官方目录状态不明确。'});capturing=true;clearTimeout(timer);if(!scopeClearing){precacheMutations++;try{await persistentStore.saveCatalog(current,chapters);}catch{}finally{precacheMutations--;}}if(wc.isDestroyed()||wc.getURL()!==current)return finish({ok:false,error:'书页已变化，请重新打开目录。'});finish({ok:true,token:nonce,url:current,chapters});}
   ipcMain.on('reader:catalog-response',reply);wc.send('reader:catalog-request',nonce);
  });
 }
 ipcMain.handle('reader:chapter-check',async(event,request)=>{
  if(!trustedShell(event)||!request||!isBookURL(request.url)||typeof request.token!=='string'||!/^[0-9a-f-]{36}$/i.test(request.token)||!Number.isSafeInteger(request.index)||request.index<0||request.index>=1500)return {ok:false,error:'章节请求无效。'};
  const wc=view.webContents,current=wc&&!wc.isDestroyed()?wc.getURL():'';if(current!==request.url)return {ok:false,error:'书页已变化，请重新打开目录。'};
  const nonce=randomUUID();return new Promise(resolve=>{
   let done=false;const timer=setTimeout(()=>finish({ok:false,error:'章节目录暂不可用。'}),2500);
   function finish(result){if(done)return;done=true;clearTimeout(timer);ipcMain.removeListener('reader:chapter-check-response',reply);resolve(result);}
   function reply(e,payload){if(payload?.nonce!==nonce||payload.url!==current||!trustedReader(e,payload)||wc.getURL()!==current)return;finish(payload.ok===true?{ok:true}:{ok:false,error:'目录已变化或章节不可访问，请重新打开目录。'});}
   ipcMain.on('reader:chapter-check-response',reply);wc.send('reader:chapter-check',{nonce,token:request.token,index:request.index});
  });
 });
 let chapterJumping=false;
 ipcMain.handle('reader:chapter-jump',async(event,request)=>{
  if(!trustedShell(event)||!request||!isBookURL(request.url)||typeof request.token!=='string'||!/^[0-9a-f-]{36}$/i.test(request.token)||!Number.isSafeInteger(request.index)||request.index<0||request.index>=1500)return {ok:false,error:'章节请求无效。'};
  return jumpChapter(request);
 });
 async function stepChapter(delta){
  const wc=view.webContents,url=wc&&!wc.isDestroyed()?wc.getURL():'';
  if(!isBookURL(url))throw new Error('请先在电脑上打开书页。');
  const catalog=await readCatalog(url);
  if(!catalog.ok)throw new Error(catalog.error);
  const selected=catalog.chapters.findIndex(item=>item.selected);
  if(selected<0)throw new Error('无法确认当前章节，请在电脑上打开目录确认。');
  const index=selected+(delta>0?1:-1);
  if(index<0)throw new Error('已经是第一章。');
  if(index>=catalog.chapters.length)throw new Error('已经是最后一章。');
  if(catalog.chapters[index].locked)throw new Error('该章节需要阅读权限，请在微信读书中处理。');
  const result=await jumpChapter({url:catalog.url,token:catalog.token,index});
  if(!result.ok)throw new Error(result.error);
 }
 function jumpChapter(request){
  const wc=view.webContents,current=wc&&!wc.isDestroyed()?wc.getURL():'';if(current!==request.url)return {ok:false,error:'书页已变化，请重新打开目录。'};if(chapterJumping)return {ok:false,error:'正在切换章节，请稍候。'};chapterJumping=true;
  const nonce=randomUUID();return new Promise(resolve=>{
   let done=false;const timer=setTimeout(()=>{if(!wc.isDestroyed())wc.send('reader:chapter-abort',nonce);finish({ok:false,error:'未能确认目标章节，请在微信读书中检查。'});},30000);
   function finish(result){if(done)return;done=true;chapterJumping=false;clearTimeout(timer);ipcMain.removeListener('reader:chapter-jump-response',reply);resolve(result);}
   function reply(e,payload){if(payload?.nonce!==nonce||!isBookURL(payload.url)||bookIdentity(payload.url)!==bookIdentity(current)||!trustedReader(e,payload)||wc.getURL()!==payload.url)return;finish(payload.result?.ok===true?{ok:true}:{ok:false,error:typeof payload.result?.error==='string'?payload.result.error.slice(0,200):'章节定位未完成。'});}
   ipcMain.on('reader:chapter-jump-response',reply);wc.send('reader:chapter-jump',{nonce,token:request.token,index:request.index});
  });
 }
 ipcMain.handle('reader:mobile-listen',async(event,request)=>{
  if(!trustedShell(event)||disposed)return {ok:false,error:'手机同步请求无效。'};
  if(request?.action==='get')return {...autoSyncSettings(),auto:automaticSync.status().enabled};
  if(request?.action==='copy'){
   if(!mobileAddress)return {ok:false,error:'请先同步书籍。'};
   clipboard.writeText(mobileAddress);return {ok:true};
  }
  if(request?.action!=='sync'||!['current','book'].includes(request.source)||!isBookURL(request.url)
   ||typeof request.title!=='string'||request.title.length>200)return {ok:false,error:'手机同步请求无效。'};
  if(automaticSync.status().enabled){
   automaticSync.schedule(0);
   if(mobileSettings.library){
    mobileAddress=mobileSettings.origin;
    return {ok:true,url:mobileAddress,library:true};
   }
   try{
    mobileAddress=await syncedMobileBookLink({...mobileSettings.autoConnection(),book:mobileBookID(bookIdentity(request.url))});
    const qr=makeQRCode(0,'M');qr.addData(mobileAddress);qr.make();
    return {ok:true,url:mobileAddress,qr:qr.createDataURL(6,24)};
   }catch(error){return {ok:false,error:error.message||'暂时无法获取手机续读地址。'};}
  }
  if(mobileUpload)return {ok:false,error:'另一项手机同步仍在进行。'};
  if(scopeClearing)return {ok:false,error:'正在清理缓存，请稍后重试。'};
  let position=null,config=bookCache.currentVoiceConfig();
  const handoff=request.source==='current';
  if(handoff){
   const panel=getPanel();
   if(!panel?.ready||panel.accessBlocked||panel.state!=='paused'||panel.url!==request.url||view.webContents.getURL()!==request.url)return {ok:false,error:'请暂停当前书页的朗读后再同步。'};
   position=service.mobilePlaybackPosition();
   if(!position||position.url!==request.url){
    position={url:panel.url,chapter:panel.chapter,text:panel.text,rawText:panel.text,index:panel.index,time:0,config};
   }else config=position.config;
  }
  const controller=new AbortController();
  mobileUpload=controller;
  precacheMutations++;
  try{
   const {manifest,resolveAudio}=buildMobileListenSource({store:persistentStore,url:request.url,title:request.title,config,position});
   const {origin,key}=mobileSettings.resolve(request.origin,request.key);
   const result=await publishMobileBook({origin,key,book:mobileBookID(bookIdentity(request.url)),manifest,resolveAudio,handoff,signal:controller.signal});
   mobileAddress=result.url;
   // A published book stays available if local preferences cannot be written.
   try{await mobileSettings.save(origin,key);}catch{}
   const qr=makeQRCode(0,'M');qr.addData(mobileAddress);qr.make();
   return {ok:true,url:mobileAddress,qr:qr.createDataURL(6,24)};
  }catch(error){return {ok:false,error:error.message||'手机同步未完成。'};}
  finally{precacheMutations--;mobileUpload=null;}
 });
 ipcMain.handle('reader:precache',async(event,request)=>{
  if((!trustedShell(event)&&!trustedPrecache(event))||!request||typeof request.action!=='string')return {ok:false,error:'预缓存请求无效。'};
  if(scopeClearing&&!['get','library','cache-chapters'].includes(request.action))return {ok:false,error:'正在清理缓存，请稍候。'};
  const mutating=!['get','library','cache-chapters','clear-scope'].includes(request.action);if(mutating)precacheMutations++;
  try{
   if(request.action==='get'){
    const wc=view?.webContents,url=wc&&!wc.isDestroyed()&&isBookURL(wc.getURL())?wc.getURL():'';
    const meta=wc&&!wc.isDestroyed()?bookMetadata(wc.getTitle?.()||''):null;
    const rawTitle=wc&&!wc.isDestroyed()?(wc.getTitle?.()||''):'';
    const parts=rawTitle.replace(/\s*[-—|]\s*微信读书.*$/u,'').split(/\s+-\s+/u);
    const panel=typeof getPanel==='function'?getPanel():null;
    const chapter=panel?.url===url&&panel.chapter?panel.chapter:(parts.length>2?parts.slice(1,-1).join(' '):'');
    return {ok:true,...bookCache.public(),voiceRevision,currentBook:url?{url,title:meta?.title||'',author:meta?.author||'',chapter}:null};
   }
   if(request.action==='library')return {ok:true,books:bookCache.library()};
   if(request.action==='cache-chapters'){if(!isBookURL(request.url))throw new Error('书籍链接无效。');return {ok:true,chapterEnqueue:trustedShell(event),chapters:persistentStore.chapters(request.url,bookCache.currentVoiceConfig()),savedCatalog:persistentStore.catalog(request.url)};}
   if(request.action==='clear-scope'){
    if(!trustedShell(event)||!isBookURL(request.url)||(request.chapter!==undefined&&(typeof request.chapter!=='string'||!request.chapter.trim()||request.chapter.length>200)))throw new Error('清理范围无效。');
    if(scopeClearing||precacheMutations||speechRequests||settingsMutations||bookCache.running||bookCache.tasks.some(task=>['queued','downloading'].includes(task.status))||service.session||synthScheduler.inFlight.size||cache.jobs.size||frontLayout||preflight)throw new Error('请先停止朗读并暂停正在进行的缓存任务。');
    scopeClearing=true;try{const removed=await persistentStore.clearScope({url:request.url,chapter:request.chapter});for(const [key,entry] of cache.entries)if(entry.persisted&&!persistentStore.entries.has(key))cache.entries.delete(key);broadcastPrecache(bookCache.public());return {ok:true,...removed};}finally{scopeClearing=false;}
   }
   if(request.action==='enqueue'){
    const panel=request.scope?.mode==='remainder'?getPanel?.():null;
    const input=panel?.ready&&panel.url===request.url&&view?.webContents?.getURL()===request.url
     ?{...request,anchorText:panel.text}:request;
    return {ok:true,...await bookCache.enqueue(input)};
   }
   if(request.action==='enqueue-chapter'){
    const {url,title,author,chapter}=request;
    if(!trustedShell(event)||!isBookURL(url)||typeof chapter!=='string'||!chapter.trim()||chapter.length>200)throw new Error('章节缓存请求无效。');
    const name=chapter.trim(),catalog=persistentStore.catalog(url);
    if(catalog?.chapters.filter(item=>item.title===name).length>1)throw new Error('目录中有同名章节，无法确认目标。');
    const target=persistentStore.chapters(url).find(item=>item.title===name)?.chapterURL;
    if(!target)throw new Error('本机没有该章节的唯一地址，请在微信读书中打开该章后重试。');
    return {ok:true,...await bookCache.enqueue({url:target,title,author,chapter:name,scope:{mode:'chapter',count:1},confirmCloudFee:request.confirmCloudFee===true},{verifyChapter:true})};
   }
   if(request.action==='pause')return {ok:true,...await bookCache.pauseTask(String(request.id||''))};
   if(request.action==='resume')return {ok:true,...await bookCache.resumeTask(String(request.id||''),{confirmCloudFee:request.confirmCloudFee===true})};
   if(request.action==='pause-all')return {ok:true,...await bookCache.pauseAll()};
   if(request.action==='resume-all')return {ok:true,...await bookCache.resumeAll()};
   if(request.action==='cancel')return {ok:true,...await bookCache.cancelTask(String(request.id||''))};
   if(request.action==='settings')return {ok:true,...await bookCache.updateSettings(request)};
   if(request.action==='clear'){service.cancel({forget:true});await cache.clear();const state=await bookCache.clearAll();notify();return {ok:true,...state};}
   if(request.action==='play-cached'){
    if(!trustedPrecache(event)||typeof request.id!=='string'||request.id.length>64)throw new Error('缓存任务请求无效。');
    const task=bookCache.tasks.find(item=>item.id===request.id),config=bookCache.currentVoiceConfig();
    if(!task||!isBookURL(task.url)||!(task.segmentsDone>0))throw new Error('该任务暂无可播放的缓存。');
    if(!config||config.engine!==task.engine||config.model!==task.model||config.voice!==task.voice)throw new Error('当前声音与此任务不同，请先切换到缓存时使用的声音。');
    const hasStartingAudio=page=>{
     if(!page||page.book!==task.book||(task.chapter&&page.chapter!==task.chapter))return false;
     const [first]=splitAudioText(page.text,config.engine==='breeze'?120:600);
     const audio=first&&persistentStore.getAudioMeta({book:task.book,text:first,...config});
     return Boolean(audio&&fs.existsSync(audio.file));
    };
    const start=persistentStore.pages.find(page=>page.url===task.url&&hasStartingAudio(page))
     ||persistentStore.pages.find(hasStartingAudio);
    if(!start)throw new Error('任务的起始章节暂无可播放的缓存，请等待音频生成。');
    await onOpenCachedBook(start.url,{listen:true,chapter:task.chapter});
    if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.blur();if(!win.isDestroyed())win.focus();
    return {ok:true};
   }
   if(request.action==='play'){
    if(!isBookURL(request.url))throw new Error('无效的缓存书籍链接。');
    await onOpenCachedBook(request.url);
    if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.blur();
    if(!win.isDestroyed())win.focus();
    return {ok:true};
   }
   return {ok:false,error:'不支持的预缓存操作。'};
  }catch(error){return {ok:false,code:error?.code||'',error:error.message||'预缓存操作未完成。'};}finally{if(mutating)precacheMutations--;}
 });
 ipcMain.handle('reader:seek-audio',(event,request)=>{
  if(!trustedShell(event))return {ok:false,error:'播放位置请求无效。'};
  try{service.seekTarget(request);if(view.webContents.isDestroyed()||view.webContents.getURL()!==service.session.url)throw new Error('书页已变化。');view.webContents.send('reader:panel-command',{action:'seek-audio',id:request.id,...(Object.hasOwn(request,'index')?{index:request.index}:{seconds:request.seconds})});return {ok:true};}catch(error){return {ok:false,error:error.message};}
 });
 ipcMain.handle('reader:retry-ahead',async(event,id)=>{
  if(!trustedShell(event)||scopeClearing||typeof id!=='string'||!id||id.length>100)return {ok:false,error:'缓存请求无效。'};
  if(view.webContents.isDestroyed()||view.webContents.getURL()!==service.session?.url)return {ok:false,error:'书页已变化。'};
  speechRequests++;try{await service.retryAhead(id);return {ok:true};}catch(error){return {ok:false,error:error.name==='AbortError'?'缓存重试已停止。':error.message};}finally{speechRequests--;}
 });
 ipcMain.handle('reader:quick-breeze-voice',async(event,request)=>{
  if(!trustedShell(event)||!request||!['list','select'].includes(request.action))return {ok:false,error:'声音请求无效。'};
  const wc=view.webContents,panel=getPanel(),url=wc&&!wc.isDestroyed()?wc.getURL():'';
  if(!isBookURL(url)||panel?.url!==url||panel.state!=='paused'||panel.engine!=='breeze'||settings.public().engine!=='breeze')return {ok:false,error:'请先暂停本地 Breeze 朗读。'};
  if(request.action==='list')return {ok:true,current:breeze.voiceId,voices:publicVoices()};
  let selected;try{selected=getVoice(request.id);}catch(error){return {ok:false,error:error.message};}
  if(selected.id===breeze.voiceId)return {ok:true,current:selected.id};
  if(scopeClearing||quickVoiceBusy||settingsMutations)return {ok:false,error:'设置正在更新，请稍候。'};
  quickVoiceBusy=true;settingsMutations++;let prepared=false;
  try{
   breeze.paths();const nonce=await prepareVoiceSettings();prepared=voicePrepareToken?.nonce===nonce&&voicePrepareToken.url===url;voicePrepareToken=null;
   const current=getPanel();if(!prepared||wc.isDestroyed()||wc.getURL()!==url||current?.url!==url||current.state!=='paused'||current.engine!=='breeze'||settings.public().engine!=='breeze')throw new Error('朗读状态已变化，请重新选择声音。');
   service.cancel();breeze.cancel();await breeze.configure(breeze.root,selected.id);service.cancel({forget:true});await cache.clear();notify({reason:'voice'});voiceRevision++;broadcastPrecache(bookCache.public());return {ok:true,current:selected.id};
  }catch(error){const current=getPanel();if(prepared&&!wc.isDestroyed()&&wc.getURL()===url&&current?.url===url&&current.state==='paused')notify({reason:'voice',saved:false});return {ok:false,error:error.message||'声音切换未完成。'};}finally{quickVoiceBusy=false;settingsMutations--;}
 });
 ipcMain.handle('reader:speech-settings',async(event,request)=>{
  if(!trustedSettings(event)||!request||typeof request.action!=='string')return {ok:false,error:'语音设置请求无效。'};
  const mutating=!['get','get-layout','get-mobile-auto'].includes(request.action);if(scopeClearing&&mutating)return {ok:false,error:'正在清理缓存，请稍候。'};if(quickVoiceBusy&&mutating)return {ok:false,error:'声音正在更新，请稍候。'};if(mutating)settingsMutations++;
  try{
   if(request.action==='get-mobile-auto')return autoSyncSettings();
   if(request.action==='save-mobile-auto'){
    if(typeof request.enabled!=='boolean')throw new Error('自动同步设置无效。');
    if(settingsMutations>1||mobileUpload)throw new Error('设置正在更新，请稍候。');
    if(request.enabled){
     const connection=mobileSettings.resolve(request.origin,request.key);
     const {library}=await verifyMobileAutoSync(connection);
     await mobileSettings.save(connection.origin,connection.key,{auto:true,library});
     automaticSync.configure(mobileSettings.autoConnection());
    }else{
     await mobileSettings.disableAuto();
     automaticSync.configure(null);
    }
    return autoSyncSettings();
   }
   if(request.action==='get-layout')return {ok:true,...layoutSettings.public(),readingFallback:readingLayoutFallback};
   if(request.action==='save-layout'){await layoutSettings.save(request);cancelLayout();formatter.reset();service.cancel({forget:true});notify();if(!layoutSettings.public().enabled)setReadingLayoutFallback(false);return {ok:true,...layoutSettings.public(),readingFallback:readingLayoutFallback};}
   if(request.action==='clear-layout-key'){await layoutSettings.clearKey();cancelLayout();formatter.reset();service.cancel({forget:true});notify();return {ok:true,...layoutSettings.public()};}
   if(request.action==='test-layout'){if(!layoutSettings.public().enabled)throw new Error('请先启用并保存正文 Agent。');const result=await formatter.format({text:'这是第一行，\n接着读下去。'});if(result.agent===true)setReadingLayoutFallback(false);return {ok:true,...result};}
   if(request.action==='check-breeze'){breeze.paths(request.breezeRoot);return {ok:true,breeze:{root:request.breezeRoot,ready:true,detail:'4bit 本地资源已就绪 · 空闲后卸载模型'}};}
   if(request.action==='check-breeze-api')return {ok:true,...await checkBreezeAPI({voice:breezeAPI.voice,apiKey:breezeAPI.getKey(),fetchImpl:(...args)=>net.fetch(...args)})};
   if(request.action==='check-meoo')return {ok:true,...await checkMeoo({model:meoo.model,voice:meoo.voice,cookie:meoo.getKey(),fetchImpl:(...args)=>net.fetch(...args)})};
   if(request.action==='get')return {ok:true,...settings.public(),...summary()};
   if(request.action==='prepare-voice')return {ok:true,prepareToken:await prepareVoiceSettings()};
   if(request.action==='save'){
    const supplied=typeof request.prepareToken==='string'&&request.prepareToken!=='';
    const prepared=supplied&&request.prepareToken===voicePrepareToken?.nonce&&view.webContents.getURL()===voicePrepareToken.url;voicePrepareToken=null;
    try{if(supplied&&!prepared)throw new Error('书页已变化，请重新保存声音设置。');validateConfig(request);if(request.rate!==undefined&&(!Number.isFinite(request.rate)||request.rate<.5||request.rate>2))throw new Error('语速设置无效。');if(request.engine==='breeze-api')voiceID(request.breezeAPIVoice===undefined?breezeAPI.voice:request.breezeAPIVoice);if(request.engine==='meoo')validateMeooConfig({model:request.meooModel===undefined?meoo.model:request.meooModel,voice:request.meooVoice===undefined?meoo.voice:request.meooVoice});if(request.engine==='breeze'){getVoice(request.breezeVoiceId===undefined?breeze.voiceId:request.breezeVoiceId);breeze.paths(request.breezeRoot);service.cancel();breeze.cancel();await breeze.configure(request.breezeRoot,request.breezeVoiceId);}if(request.engine==='breeze-api')await breezeAPI.save({voice:request.breezeAPIVoice,apiKey:request.breezeAPIKey});if(request.engine==='meoo')await meoo.save({model:request.meooModel,voice:request.meooVoice,cookie:request.meooCookie});await settings.save(request);if(request.rate!==undefined)await setRate(request.rate);service.cancel({forget:true});await cache.clear();notify(prepared?{reason:'voice'}:undefined);voiceRevision++;broadcastPrecache(bookCache.public());return {ok:true,...settings.public(),...summary()};}
    catch(error){if(prepared)notify({reason:'voice',saved:false});throw error;}
   }
   if(request.action==='clear-key'){if(request.engine==='breeze-api')await breezeAPI.clearKey();else if(request.engine==='meoo')await meoo.clearKey();else await settings.clearKey();service.cancel({forget:true});await cache.clear();notify();voiceRevision++;broadcastPrecache(bookCache.public());return {ok:true,...settings.public(),...summary()};}
   if(request.action==='clear-cache'){service.cancel({forget:true});await cache.clear();await bookCache.clearAll();notify();return {ok:true,...summary()};}
   if(request.action==='sample'){await sample();return {ok:true};}
   return {ok:false,error:'不支持的语音设置操作。'};
  }catch(error){return {ok:false,error:error.name==='AbortError'?(request.action==='test-layout'?'排版测试已停止。':'试听已停止。'):error.message};}finally{if(mutating)settingsMutations--;}
 });
 ipcMain.handle('reader:layout',async(event,request)=>{
  if(!trustedReader(event,request))return {ok:false,error:'当前页面不能使用正文整理服务。'};
  if(scopeClearing&&request.action==='format')return {ok:false,error:'正在清理缓存，请稍候。'};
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
  const mutating=request.action!=='status';if(scopeClearing&&mutating)return {ok:false,error:'正在清理缓存，请稍候。'};if(mutating)speechRequests++;
  try{
   switch(request.action){
    case 'status':return {ok:true,...selectedSettings(),breezeVoice:breeze.voicePublic(),rate:getRate(),...getPlaybackOptions(),continuation:service.continuationFor(request.url)};
    case 'prepare-turn':service.authorizeNavigation(request);if(!service.session?.cachedOnly&&bookCache.settings.autoNextChapter){const meta=bookMetadata(view.webContents.getTitle?.()||'');void bookCache.enqueue({url:request.url,title:meta?.title||'',author:meta?.author||'',scope:{mode:'chapter',count:1},autoTriggered:true}).catch(()=>{});}return {ok:true};
    case 'cached-page':return {ok:true,...service.cachedPage(request)};
    case 'peek-next':return {ok:true,...service.peekNext(request)};
    case 'wait-buffer':await service.waitBuffer(request);return {ok:true};
    case 'play-now':service.playNow(request);return {ok:true};
    case 'begin':{const begun=await service.begin(request);if(!service.session?.cachedOnly)persistForegroundPage({url:request.url,chapter:request.chapter||'',rawText:request.rawText||request.text,text:begun.text,agent:request.agent===true,fallback:request.fallback===true});return {ok:true,...begun};}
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
    case 'rate':service.checked(request);service.setRate(request.rate);return {ok:true};
    case 'cancel':cancelLayout();preflight?.abort();service.cancel();return {ok:true};
    case 'sample':await sample();return {ok:true};
    default:return {ok:false,error:'不支持的朗读操作。'};
   }
  }catch(error){return {ok:false,error:error.name==='AbortError'?'朗读已停止。':error.message};}finally{if(mutating)speechRequests--;}
 });
 const audioComplete=(event,result)=>{if(trustedShell(event))player.complete(result);};ipcMain.on('reader:audio-complete',audioComplete);
 const audioProgress=(event,result)=>{if(trustedShell(event))player.report(result);};ipcMain.on('reader:audio-progress',audioProgress);
 const stopOnNavigation=(_event,_url,isInPlace,isMainFrame)=>{if(isMainFrame&&!isInPlace){cancelLayout();if(!service.continuationFor(_url))service.cancel();}};view.webContents.on('did-start-navigation',stopOnNavigation);
 function clean(){automaticSync.dispose();mobileUpload?.abort();mobileAddress='';if(notifyShelfTimer){clearTimeout(notifyShelfTimer);notifyShelfTimer=null;}readerPool.dispose();precachePool.dispose();bookCache.dispose();synthScheduler.cancelAll();breeze.dispose();cancelLayout();formatter.cancelPending();preflight?.abort();service.cancel();for(const worker of backgroundWindows)if(!worker.isDestroyed())worker.destroy();try{fs.rmSync(cacheDir,{recursive:true,force:true});}catch{}}
 app.on('will-quit',clean);
 function dispose(){if(disposed)return;disposed=true;clean();if(settingsWindow&&!settingsWindow.isDestroyed())settingsWindow.destroy();if(precacheWindow&&!precacheWindow.isDestroyed())precacheWindow.destroy();app.removeListener('will-quit',clean);ipcMain.removeListener('reader:audio-complete',audioComplete);ipcMain.removeListener('reader:audio-progress',audioProgress);for(const channel of ['reader:open-speech-settings','reader:open-precache','reader:mobile-listen','reader:precache','reader:catalog','reader:chapter-check','reader:chapter-jump','reader:speech-settings','reader:speech','reader:layout','reader:seek-audio','reader:retry-ahead','reader:quick-breeze-voice'])ipcMain.removeHandler(channel);}
 return {openSettings,openPrecache,getPrecache:()=>bookCache.public(),stepChapter,setDesktopMuted,dispose,stop(){cancelLayout();preflight?.abort();if(!view.webContents.isDestroyed())view.webContents.send('reader:speech-stopped');service.cancel({forget:true});}};
}
module.exports={installSpeechHost};
