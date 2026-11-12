'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),{randomUUID}=require('node:crypto');
const {cacheKey,splitAudioText}=require('./audio-cache.cjs');
const {audioDuration}=require('./audio-timeline.cjs');
const {isBookURL,bookIdentity}=require('./policy.cjs');
const {samePageText}=require('../extension/core.js');

const GB=1024*1024*1024;
const CAP_STEPS_GB=Object.freeze([1,2,3,5,8,10]);
const DEFAULT_SETTINGS=Object.freeze({wifiOnly:true,autoNextChapter:true,capBytes:5*GB,cloudFeeConfirmed:false});
const abortError=()=>new DOMException('已取消','AbortError');

function cleanURL(value){
 if(!isBookURL(value))throw new Error('请输入有效的微信读书书页 HTTPS 链接。');
 const u=new URL(value);u.search='';u.hash='';return u.href;
}
function shortText(value,max=200){return typeof value==='string'?value.trim().slice(0,max):'';}
function validateScope(scope){
 if(!scope||typeof scope!=='object')return {mode:'chapter',count:1};
 const mode=['chapter','chapters','pages'].includes(scope.mode)?scope.mode:'chapter';
 const max=mode==='pages'?60:mode==='chapters'?10:1;
 const raw=Number(scope.count);
 const count=mode==='chapter'?1:(Number.isSafeInteger(raw)&&raw>=1&&raw<=max?raw:(mode==='pages'?10:3));
 return {mode,count};
}
function scopeLabel(scope,chapter=''){
 if(scope.mode==='pages')return `后 ${scope.count} 页`;
 if(scope.mode==='chapters')return scope.count===1?(chapter||'本章'):`连续 ${scope.count} 章`;
 return chapter||'本章';
}

class PersistentAudioStore{
 constructor({dir,getCapBytes=()=>5*GB}={}){
  this.dir=dir;this.getCapBytes=getCapBytes;this.audioDir=path.join(dir,'audio');this.pagesFile=path.join(dir,'pages.json');this.indexFile=path.join(dir,'audio-index.json');
  this.entries=new Map();this.pages=[];this.tail=Promise.resolve();
  this.#loadSync();
 }
 #loadSync(){
  try{
   const raw=JSON.parse(fs.readFileSync(this.indexFile,'utf8'));
   for(const item of Array.isArray(raw)?raw:[]){
    if(!item||typeof item.key!=='string'||!/^[a-f0-9]{64}$/.test(item.key)||typeof item.ext!== 'string'||!['.mp3','.wav'].includes(item.ext))continue;
    const file=path.join(this.audioDir,item.key+item.ext);
    try{const st=fs.statSync(file);if(st.isFile()&&st.size>0)this.entries.set(item.key,{file,ext:item.ext,bytes:st.size,duration:Number.isFinite(item.duration)&&item.duration>0?item.duration:null,savedAt:Number.isFinite(item.savedAt)?item.savedAt:Date.now()});}catch{}
   }
  }catch{}
  try{
   const raw=JSON.parse(fs.readFileSync(this.pagesFile,'utf8'));
   for(const page of Array.isArray(raw)?raw:[]){
    if(!page||!isBookURL(page.url)||typeof page.text!=='string'||!page.text.trim()||page.text.length>50000)continue;
    const rawText=typeof page.rawText==='string'&&page.rawText.trim()&&page.rawText.length<=50000?page.rawText:page.text;
    this.pages.push({book:bookIdentity(page.url),url:cleanURL(page.url),chapter:shortText(page.chapter,200),title:shortText(page.title,200),rawText,text:page.text,bytes:Buffer.byteLength(page.text,'utf8')+Buffer.byteLength(rawText,'utf8'),agent:page.agent===true,fallback:page.fallback===true,savedAt:Number.isFinite(page.savedAt)?page.savedAt:Date.now()});
   }
   this.pages=this.pages.slice(-1500);
  }catch{}
 }
 stats(){
  const audioBytes=[...this.entries.values()].reduce((sum,item)=>sum+item.bytes,0);
  const textBytes=this.pages.reduce((sum,item)=>sum+item.bytes,0);
  const capBytes=this.getCapBytes();
  const usedBytes=audioBytes+textBytes;
  return {audioBytes,textBytes,usedBytes,capBytes,freeBytes:Math.max(0,capBytes-usedBytes),audioCount:this.entries.size,pageCount:this.pages.length};
 }
 hasAudio(identity){return this.entries.has(cacheKey(identity));}
 getAudioMeta(identity){return this.entries.get(cacheKey(identity))||null;}
 async readAudio(identity){
  const entry=this.entries.get(cacheKey(identity));if(!entry)return null;
  try{return await fsp.readFile(entry.file);}catch{this.entries.delete(cacheKey(identity));return null;}
 }
 async writeAudio(identity,data,{duration=null}={}){
  if(!Buffer.isBuffer(data)||!data.length)throw new Error('音频数据为空。');
  const key=cacheKey(identity),existing=this.entries.get(key);
  if(existing)return existing;
  const {usedBytes,capBytes}=this.stats();
  if(usedBytes+data.length>capBytes)throw new Error('本地预缓存已达上限，请清理缓存或调高上限。');
  const resolvedDuration=Number.isFinite(duration)&&duration>0?duration:await audioDuration(data);
  const ext=data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE'?'.wav':'.mp3';
  await fsp.mkdir(this.audioDir,{recursive:true,mode:0o700});
  const file=path.join(this.audioDir,key+ext),temp=file+'.'+randomUUID()+'.tmp';
  try{await fsp.writeFile(temp,data,{mode:0o600});await fsp.rename(temp,file);}finally{await fsp.rm(temp,{force:true});}
  const entry={file,ext,bytes:data.length,duration:resolvedDuration,savedAt:Date.now()};
  this.entries.set(key,entry);await this.#saveIndex();return entry;
 }
 findPage({url,text}){
  if(!isBookURL(url)||typeof text!=='string'||!text.trim()||text.length>50000)return null;
  const book=bookIdentity(url);
  for(let i=this.pages.length-1;i>=0;i--){
   const page=this.pages[i];
   if(page.book===book&&(samePageText(page.rawText,text)||samePageText(page.text,text)))return page;
  }
  return null;
 }
 async savePage({url,title='',chapter='',rawText,text,agent=false,fallback=false}){
  const href=cleanURL(url);
  if(typeof text!=='string'||!text.trim()||text.length>50000)throw new Error('书页正文无效。');
  const raw=typeof rawText==='string'&&rawText.trim()&&rawText.length<=50000?rawText:text;
  const bytes=Buffer.byteLength(text,'utf8')+Buffer.byteLength(raw,'utf8');
  const existingIndex=this.pages.findIndex(p=>p.book===bookIdentity(href)&&samePageText(p.rawText,raw));
  const next={book:bookIdentity(href),url:href,title:shortText(title,200),chapter:shortText(chapter,200),rawText:raw,text,bytes,agent:agent===true,fallback:fallback===true,savedAt:Date.now()};
  if(existingIndex>=0)this.pages.splice(existingIndex,1,next);
  else{
   const {usedBytes,capBytes}=this.stats();
   if(usedBytes+bytes>capBytes)throw new Error('本地预缓存已达上限，请清理缓存或调高上限。');
   this.pages.push(next);if(this.pages.length>1500)this.pages.shift();
  }
  await this.#savePages();return next;
 }
 async clear(){
  this.entries.clear();this.pages=[];
  await fsp.rm(this.audioDir,{recursive:true,force:true});
  await fsp.rm(this.pagesFile,{force:true});
  await fsp.rm(this.indexFile,{force:true});
  await fsp.mkdir(this.audioDir,{recursive:true,mode:0o700});
 }
 #enqueue(fn){const job=this.tail.then(fn);this.tail=job.catch(()=>{});return job;}
 #saveIndex(){
  const snapshot=[...this.entries.entries()].map(([key,v])=>({key,ext:v.ext,bytes:v.bytes,duration:v.duration,savedAt:v.savedAt}));
  return this.#enqueue(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.indexFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.indexFile);}finally{await fsp.rm(temp,{force:true});}});
 }
 #savePages(){
  const snapshot=this.pages.map(p=>({url:p.url,title:p.title,chapter:p.chapter,rawText:p.rawText,text:p.text,agent:p.agent,fallback:p.fallback,savedAt:p.savedAt}));
  return this.#enqueue(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.pagesFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.pagesFile);}finally{await fsp.rm(temp,{force:true});}});
 }
}

class SynthesisScheduler{
 constructor({synthesize,store=null,concurrency=1}){
  this.synthesize=synthesize;
  this.store=store;
  this.concurrency=Math.max(1,concurrency|0);
  this.active=0;
  this.queue=[];
  this.inFlight=new Map();
 }
 run(request,{priority='high'}={}){
  const signal=request?.signal;
  if(signal?.aborted)return Promise.reject(abortError());
  const key=cacheKey(request);
  if(this.store?.hasAudio(request)){
   return this.store.readAudio(request).then(buf=>{if(signal?.aborted)throw abortError();if(buf)return buf;return this.#schedule(key,request,priority);});
  }
  return this.#schedule(key,request,priority);
 }
 #schedule(key,request,priority){
  const signal=request?.signal;
  if(signal?.aborted)return Promise.reject(abortError());
  let flight=this.inFlight.get(key);
  if(flight&&!flight.controller.signal.aborted){
   if(priority!=='low'&&flight.item&&flight.item.priority==='low'){
    flight.item.priority='high';
    const idx=this.queue.indexOf(flight.item);
    if(idx>0){
     const insertAt=this.queue.findIndex(x=>x.priority==='low');
     if(insertAt>=0&&insertAt<idx){this.queue.splice(idx,1);this.queue.splice(insertAt,0,flight.item);}
    }
   }
  }else{
   const controller=new AbortController();
   const owned={key,controller,consumers:new Set(),item:null,promise:null};
   const item={
    key,
    priority:priority==='low'?'low':'high',
    execute:async()=>{
     if(controller.signal.aborted)throw abortError();
     if(this.store?.hasAudio(request)){
      const existing=await this.store.readAudio(request);
      if(existing)return existing;
     }
     return this.synthesize({...request,signal:controller.signal});
    }
   };
   owned.item=item;
   owned.promise=new Promise((resolve,reject)=>{
    item.resolve=resolve;item.reject=reject;
    if(item.priority==='high'){
     const firstLow=this.queue.findIndex(x=>x.priority==='low');
     if(firstLow>=0)this.queue.splice(firstLow,0,item);
     else this.queue.push(item);
    }else{
     this.queue.push(item);
    }
    this.#pump();
   }).finally(()=>{if(this.inFlight.get(key)===owned)this.inFlight.delete(key);});
   owned.promise.catch(()=>{});
   this.inFlight.set(key,owned);
   flight=owned;
  }
  return new Promise((resolve,reject)=>{
   const consumer={};
   flight.consumers.add(consumer);
   const cleanup=()=>{signal?.removeEventListener('abort',onAbort);flight.consumers.delete(consumer);};
   const onAbort=()=>{
    cleanup();
    if(!flight.consumers.size){
     flight.controller.abort();
     const qIdx=this.queue.indexOf(flight.item);
     if(qIdx>=0){this.queue.splice(qIdx,1);flight.item.reject(abortError());}
    }
    reject(abortError());
   };
   signal?.addEventListener('abort',onAbort,{once:true});
   flight.promise.then(data=>{cleanup();if(signal?.aborted)return reject(abortError());resolve(data);},err=>{cleanup();reject(err);});
   if(signal?.aborted)onAbort();
  });
 }
 #pump(){
  while(this.active<this.concurrency&&this.queue.length){
   const highIdx=this.queue.findIndex(x=>x.priority==='high');
   const item=this.queue.splice(highIdx>=0?highIdx:0,1)[0];
   this.active++;
   Promise.resolve().then(item.execute).then(item.resolve,item.reject).finally(()=>{this.active--;this.#pump();});
  }
 }
 cancelAll(){
  for(const flight of this.inFlight.values())flight.controller.abort();
  this.inFlight.clear();
  for(const item of this.queue.splice(0))item.reject(abortError());
 }
}

class BookCacheManager{
 constructor({dir,store,getVoiceConfig,synthesize,formatPage,crawlPages,isOnline=()=>true,isWifi=()=>true,onChange=()=>{}}){
  this.dir=dir;
  this.settingsFile=path.join(dir,'settings.json');
  this.tasksFile=path.join(dir,'tasks.json');
  this.settings={...DEFAULT_SETTINGS};
  this.#loadSettingsSync();
  this.store=store||new PersistentAudioStore({dir,getCapBytes:()=>this.settings.capBytes});
  this.getVoiceConfig=getVoiceConfig;
  this.synthesize=synthesize;
  this.formatPage=formatPage||(async({text})=>({text,agent:false,fallback:false}));
  this.crawlPages=crawlPages;
  this.isOnline=isOnline;
  this.isWifi=isWifi;
  this.onChange=onChange;
  this.tasks=[];
  this.#loadTasksSync();
  this.running=null;
  this.disposed=false;
  this.tail=Promise.resolve();
 }
 #loadSettingsSync(){
  try{
   const raw=JSON.parse(fs.readFileSync(this.settingsFile,'utf8'));
   if(typeof raw?.wifiOnly==='boolean')this.settings.wifiOnly=raw.wifiOnly;
   if(typeof raw?.autoNextChapter==='boolean')this.settings.autoNextChapter=raw.autoNextChapter;
   if(typeof raw?.cloudFeeConfirmed==='boolean')this.settings.cloudFeeConfirmed=raw.cloudFeeConfirmed;
   if(Number.isFinite(raw?.capBytes)&&CAP_STEPS_GB.some(g=>g*GB===raw.capBytes))this.settings.capBytes=raw.capBytes;
  }catch{}
 }
 #loadTasksSync(){
  try{
   const raw=JSON.parse(fs.readFileSync(this.tasksFile,'utf8'));
   for(const item of Array.isArray(raw)?raw.slice(0,40):[]){
    if(!item||typeof item.id!=='string'||!isBookURL(item.url)||typeof item.title!=='string')continue;
    const status=['queued','downloading','paused','completed','failed'].includes(item.status)?item.status:'paused';
    this.tasks.push({
     id:item.id.slice(0,64),
     book:bookIdentity(item.url),
     url:cleanURL(item.url),
     title:shortText(item.title,200)||'未命名书籍',
     author:shortText(item.author,150),
     chapter:shortText(item.chapter,200),
     scope:validateScope(item.scope),
     anchorText:typeof item.anchorText==='string'&&item.anchorText.length<=50000?item.anchorText:'',
     engine:['breeze','breeze-api','302','meoo'].includes(item.engine)?item.engine:'breeze',
     model:shortText(item.model,150),
     voice:shortText(item.voice,150),
     voiceLabel:shortText(item.voiceLabel,150),
     status:status==='downloading'?'paused':status,
     crawling:false,
     pagesFormatted:Number.isSafeInteger(item.pagesFormatted)&&item.pagesFormatted>=0?item.pagesFormatted:(Number.isSafeInteger(item.pagesDone)&&item.pagesDone>=0?item.pagesDone:0),
     pagesDone:Number.isSafeInteger(item.pagesDone)&&item.pagesDone>=0?item.pagesDone:0,
     pagesTotal:Number.isSafeInteger(item.pagesTotal)&&item.pagesTotal>=0?item.pagesTotal:0,
     segmentsDone:Number.isSafeInteger(item.segmentsDone)&&item.segmentsDone>=0?item.segmentsDone:0,
     segmentsTotal:Number.isSafeInteger(item.segmentsTotal)&&item.segmentsTotal>=0?item.segmentsTotal:0,
     audioBytes:Number.isFinite(item.audioBytes)&&item.audioBytes>=0?item.audioBytes:0,
     bps:0,
     etaSeconds:null,
     error:shortText(item.error,300),
     createdAt:Number.isFinite(item.createdAt)?item.createdAt:Date.now(),
     updatedAt:Number.isFinite(item.updatedAt)?item.updatedAt:Date.now()
    });
   }
  }catch{}
 }
 public(){
  const storage=this.store.stats();
  const activeCount=this.tasks.filter(t=>t.status==='downloading').length;
  const queuedCount=this.tasks.filter(t=>t.status==='queued').length;
  const pausedCount=this.tasks.filter(t=>t.status==='paused').length;
  const failedTask=this.tasks.find(t=>t.status==='failed'&&t.error)||null;
  return {
   settings:{...this.settings,capGB:Math.round(this.settings.capBytes/GB)},
   network:{online:Boolean(this.isOnline()),wifi:Boolean(this.isWifi())},
   storage,
   counts:{active:activeCount,queued:queuedCount,paused:pausedCount,total:this.tasks.length},
   latestFailure:failedTask?{id:failedTask.id,title:failedTask.title,chapter:failedTask.chapter,error:failedTask.error}:null,
   tasks:this.tasks.map(t=>{
    const total=t.segmentsTotal||t.pagesTotal||0;
    const done=t.segmentsTotal?t.segmentsDone:t.pagesDone;
    const progress=t.status==='completed'?100:(total>0?Math.min(99,Math.round(done*100/total)):0);
    return {
     id:t.id,url:t.url,book:t.book,title:t.title,author:t.author,chapter:t.chapter,
     scope:t.scope,scopeText:scopeLabel(t.scope,t.chapter),
     engine:t.engine,voiceLabel:t.voiceLabel,
     status:t.status,progress,
     crawling:Boolean(t.crawling),
     pagesFormatted:t.pagesFormatted||0,
     pagesDone:t.pagesDone,pagesTotal:t.pagesTotal,
     segmentsDone:t.segmentsDone,segmentsTotal:t.segmentsTotal,
     audioBytes:t.audioBytes,bps:t.bps,etaSeconds:t.etaSeconds,
     error:t.error,updatedAt:t.updatedAt
    };
   })
  };
 }
 notify(){if(!this.disposed)this.onChange(this.public());}
 async updateSettings(patch={}){
  if(typeof patch.wifiOnly==='boolean')this.settings.wifiOnly=patch.wifiOnly;
  if(typeof patch.autoNextChapter==='boolean')this.settings.autoNextChapter=patch.autoNextChapter;
  if(typeof patch.cloudFeeConfirmed==='boolean')this.settings.cloudFeeConfirmed=patch.cloudFeeConfirmed;
  if(patch.capStep==='down'||patch.capStep==='up'){
   const currentGB=Math.round(this.settings.capBytes/GB);
   const idx=CAP_STEPS_GB.indexOf(currentGB);
   const nextIdx=patch.capStep==='down'?Math.max(0,(idx<0?3:idx)-1):Math.min(CAP_STEPS_GB.length-1,(idx<0?3:idx)+1);
   this.settings.capBytes=CAP_STEPS_GB[nextIdx]*GB;
  }else if(Number.isFinite(patch.capGB)&&CAP_STEPS_GB.includes(patch.capGB)){
   this.settings.capBytes=patch.capGB*GB;
  }
  await this.#saveSettings();
  this.notify();
  void this.#pump();
  return this.public();
 }
 async enqueue({url,title='',author='',chapter='',anchorText='',scope,confirmCloudFee=false,autoTriggered=false}={}){
  const href=cleanURL(url);
  const voiceConfig=this.getVoiceConfig();
  if(voiceConfig.engine==='system')throw new Error('系统语音实时播报无需预缓存，请先切换到本地 Breeze 或 302 云端。');
  if(['302','breeze-api','meoo'].includes(voiceConfig.engine)&&!this.settings.cloudFeeConfirmed){
   if(confirmCloudFee===true){this.settings.cloudFeeConfirmed=true;await this.#saveSettings();}
   else if(autoTriggered)return this.public();
   else{const err=new Error('云端语音按用量扣费：预缓存会提前合成语音并计费，请先确认启用云端预缓存。');err.code='CLOUD_FEE_CONFIRM_REQUIRED';throw err;}
  }
  const normalizedScope=validateScope(scope);
  const book=bookIdentity(href);
  const cleanChapter=shortText(chapter,200);
  const duplicate=this.tasks.find(t=>['queued','downloading'].includes(t.status)&&t.book===book&&t.url===href&&t.chapter===cleanChapter&&t.scope.mode===normalizedScope.mode&&t.scope.count===normalizedScope.count&&t.engine===voiceConfig.engine&&t.voice===voiceConfig.voice);
  if(duplicate)return this.public();
  const task={
   id:randomUUID(),
   book,url:href,
   title:shortText(title,200)||'当前书页',
   author:shortText(author,150),
   chapter:cleanChapter,
   scope:normalizedScope,
   anchorText:typeof anchorText==='string'&&anchorText.length<=50000?anchorText:'',
   engine:voiceConfig.engine,
   model:voiceConfig.model,
   voice:voiceConfig.voice,
   voiceLabel:voiceConfig.label||voiceConfig.voice,
   status:'queued',
   crawling:false,
   pagesFormatted:0,
   pagesDone:0,pagesTotal:normalizedScope.mode==='pages'?normalizedScope.count:0,
   segmentsDone:0,segmentsTotal:0,
   audioBytes:0,bps:0,etaSeconds:null,error:'',
   createdAt:Date.now(),updatedAt:Date.now()
  };
  this.tasks.unshift(task);
  if(this.tasks.length>40)this.tasks=this.tasks.slice(0,40);
  await this.#saveTasks();
  this.notify();
  void this.#pump();
  return this.public();
 }
 async pauseTask(id){
  const task=this.tasks.find(t=>t.id===id);if(!task)throw new Error('未找到对应缓存任务。');
  if(task.status==='downloading'&&this.running?.id===id){task.status='paused';task.bps=0;task.etaSeconds=null;task.updatedAt=Date.now();this.running.controller.abort();}
  else if(task.status==='queued'){task.status='paused';task.updatedAt=Date.now();}
  await this.#saveTasks();this.notify();void this.#pump();return this.public();
 }
 async resumeTask(id,{confirmCloudFee=false}={}){
  const task=this.tasks.find(t=>t.id===id);if(!task)throw new Error('未找到对应缓存任务。');
  if(['302','breeze-api','meoo'].includes(task.engine)&&!this.settings.cloudFeeConfirmed){
   if(confirmCloudFee===true){this.settings.cloudFeeConfirmed=true;await this.#saveSettings();}
   else{const err=new Error('云端语音按用量扣费：请先确认启用云端预缓存。');err.code='CLOUD_FEE_CONFIRM_REQUIRED';throw err;}
  }
  if(['paused','failed'].includes(task.status)){task.status='queued';task.error='';task.bps=0;task.etaSeconds=null;task.updatedAt=Date.now();}
  await this.#saveTasks();this.notify();void this.#pump();return this.public();
 }
 async pauseAll(){
  for(const task of this.tasks)if(['queued','downloading'].includes(task.status)){task.status='paused';task.bps=0;task.etaSeconds=null;task.updatedAt=Date.now();}
  if(this.running)this.running.controller.abort();
  await this.#saveTasks();this.notify();return this.public();
 }
 async resumeAll(){
  for(const task of this.tasks)if(task.status==='paused'){
   if(['302','breeze-api','meoo'].includes(task.engine)&&!this.settings.cloudFeeConfirmed)continue;
   task.status='queued';task.error='';task.updatedAt=Date.now();
  }
  await this.#saveTasks();this.notify();void this.#pump();return this.public();
 }
 async cancelTask(id){
  const idx=this.tasks.findIndex(t=>t.id===id);if(idx<0)return this.public();
  const [removed]=this.tasks.splice(idx,1);
  if(this.running?.id===removed.id)this.running.controller.abort();
  await this.#saveTasks();this.notify();void this.#pump();return this.public();
 }
 async clearAll(){
  for(const task of this.tasks)if(['queued','downloading'].includes(task.status))task.status='paused';
  if(this.running)this.running.controller.abort();
  this.tasks=[];
  await this.store.clear();
  await this.#saveTasks();
  this.notify();
  return this.public();
 }
 dispose(){
  this.disposed=true;
  if(this.running)this.running.controller.abort();
 }
 async #pump(){
  if(this.disposed||this.running)return;
  const next=this.tasks.find(t=>t.status==='queued');
  if(!next)return;
  if(this.settings.wifiOnly&&['302','breeze-api','meoo'].includes(next.engine)&&(!this.isOnline()||!this.isWifi())){
   next.status='paused';next.crawling=false;next.error='已开启仅 Wi-Fi 下载，当前网络未满足条件，任务已暂停。';next.updatedAt=Date.now();
   await this.#saveTasks();this.notify();return;
  }
  const controller=new AbortController();
  this.running={id:next.id,controller};
  next.status='downloading';next.crawling=true;next.error='';next.bps=0;next.etaSeconds=null;
  next.pagesFormatted=0;next.pagesDone=0;next.segmentsDone=0;next.segmentsTotal=0;next.audioBytes=0;
  next.updatedAt=Date.now();
  await this.#saveTasks();this.notify();
  const startedAt=Date.now();let bytesGenerated=0,synthesizedSegments=0,firstError=null;
  const pageQueue=[];
  let crawlFinished=false,wakeConsumer=null,wakeProducer=null;
  const signalWake=()=>{if(wakeConsumer){const fn=wakeConsumer;wakeConsumer=null;fn();}if(wakeProducer){const fn=wakeProducer;wakeProducer=null;fn();}};
  const onAbort=()=>signalWake();
  controller.signal.addEventListener('abort',onAbort,{once:true});

  const waitSignal=setter=>new Promise((resolve,reject)=>{
   if(controller.signal.aborted||firstError)return reject(firstError||abortError());
   setter(()=>{
    if(controller.signal.aborted&&!firstError)reject(abortError());
    else if(firstError)reject(firstError);
    else resolve();
   });
  });

  const producer=async()=>{
   try{
    for await(const rawPage of this.crawlPages({url:next.url,anchorText:next.anchorText,scope:next.scope,signal:controller.signal})){
     if(controller.signal.aborted||firstError)throw firstError||abortError();
     while(pageQueue.length>=25&&!controller.signal.aborted&&!firstError){
      await waitSignal(fn=>{wakeProducer=fn;});
     }
     if(controller.signal.aborted||firstError)throw firstError||abortError();
     if(!next.chapter&&rawPage.chapter)next.chapter=shortText(rawPage.chapter,200);
     if((!next.title||next.title==='当前书页')&&rawPage.title)next.title=shortText(rawPage.title,200);
     let formatted=this.store.findPage({url:rawPage.url,text:rawPage.text});
     if(!formatted){
      const layout=await this.formatPage({text:rawPage.text,chapter:rawPage.chapter||'',url:rawPage.url,signal:controller.signal,priority:'low'});
      if(controller.signal.aborted||firstError)throw firstError||abortError();
      formatted=await this.store.savePage({url:rawPage.url,title:next.title,chapter:rawPage.chapter||next.chapter,rawText:rawPage.text,text:layout.text,agent:layout.agent===true,fallback:layout.fallback===true});
     }
     const maxLen=next.engine==='breeze'?120:600;
     const parts=splitAudioText(formatted.text,maxLen);
     const identities=parts.map(part=>({book:next.book,text:part,engine:next.engine,model:next.model,voice:next.voice}));
     next.pagesFormatted++;
     next.pagesTotal=Math.max(next.pagesTotal,next.pagesFormatted);
     next.segmentsTotal+=identities.length;
     next.updatedAt=Date.now();
     pageQueue.push({page:formatted,identities});
     this.notify();
     signalWake();
    }
    if(next.pagesFormatted===0)throw new Error('未读取到可缓存的正文页。');
    next.pagesTotal=next.pagesFormatted;
   }catch(err){
    if(!firstError&&err?.name!=='AbortError'&&!controller.signal.aborted)firstError=err;
    controller.abort();
    throw err;
   }finally{
    crawlFinished=true;
    next.crawling=false;
    this.notify();
    signalWake();
   }
  };

  const consumer=async()=>{
   try{
    while(true){
     if(controller.signal.aborted||firstError)throw firstError||abortError();
     if(!pageQueue.length){
      if(crawlFinished)break;
      await waitSignal(fn=>{wakeConsumer=fn;});
      continue;
     }
     const item=pageQueue.shift();
     signalWake();
     for(const identity of item.identities){
      if(controller.signal.aborted||firstError)throw firstError||abortError();
      let entry=this.store.getAudioMeta(identity);
      if(!entry){
       const audio=await this.synthesize({...identity,signal:controller.signal});
       if(controller.signal.aborted||firstError)throw firstError||abortError();
       entry=await this.store.writeAudio(identity,audio);
       bytesGenerated+=entry.bytes;
       synthesizedSegments++;
       const elapsed=Math.max(0.2,(Date.now()-startedAt)/1000);
       next.bps=Math.round(bytesGenerated/elapsed);
       const segAvg=(Date.now()-startedAt)/Math.max(1,synthesizedSegments)/1000;
       const remaining=Math.max(0,next.segmentsTotal-(next.segmentsDone+1));
       next.etaSeconds=Math.round(segAvg*remaining);
      }
      next.audioBytes+=entry.bytes;
      next.segmentsDone++;
      next.updatedAt=Date.now();
      this.notify();
     }
     next.pagesDone++;
     next.updatedAt=Date.now();
     this.notify();
    }
   }catch(err){
    if(!firstError&&err?.name!=='AbortError'&&!controller.signal.aborted)firstError=err;
    controller.abort();
    throw err;
   }
  };

  try{
   await Promise.all([producer(),consumer()]);
   next.status='completed';next.crawling=false;next.bps=0;next.etaSeconds=0;next.error='';next.updatedAt=Date.now();
  }catch(error){
   const actual=firstError||error;
   next.crawling=false;next.bps=0;next.etaSeconds=null;next.updatedAt=Date.now();
   if(!firstError&&(actual?.name==='AbortError'||controller.signal.aborted)){
    if(next.status==='downloading')next.status='paused';
   }else{
    next.status='failed';
    next.error=shortText(actual?.message||'预缓存任务已停止。',280);
   }
  }finally{
   controller.signal.removeEventListener('abort',onAbort);
   if(this.running?.id===next.id)this.running=null;
   await this.#saveTasks();
   this.notify();
   if(!this.disposed)queueMicrotask(()=>void this.#pump());
  }
 }
 #enqueueSave(fn){const job=this.tail.then(fn);this.tail=job.catch(()=>{});return job;}
 #saveSettings(){
  const content=JSON.stringify(this.settings);
  return this.#enqueueSave(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.settingsFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,content,{mode:0o600});await fsp.rename(temp,this.settingsFile);}finally{await fsp.rm(temp,{force:true});}});
 }
 #saveTasks(){
  const snapshot=this.tasks.map(({bps,etaSeconds,crawling,...rest})=>rest);
  return this.#enqueueSave(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.tasksFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.tasksFile);}finally{await fsp.rm(temp,{force:true});}});
 }
}

function createBookCrawler({open,inspect,advance,close,delay=(signal)=>new Promise((resolve,reject)=>{
 const timer=setTimeout(done,300);function done(){signal?.removeEventListener('abort',cancel);resolve();}function cancel(){clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(abortError());}signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
}),settle=async signal=>{for(let tick=0;tick<5;tick++)await delay(signal);}}){
 return async function*({url,anchorText='',scope,signal}){
  const normalizedScope=validateScope(scope);
  const maxPages=normalizedScope.mode==='pages'?normalizedScope.count:normalizedScope.mode==='chapters'?Math.min(180,normalizedScope.count*45):60;
  const maxChapters=normalizedScope.mode==='chapters'?normalizedScope.count:1;
  const book=bookIdentity(url);
  let worker;
  try{
   if(signal?.aborted)throw abortError();
   worker=await open(url,signal,signal);
   async function step(){await settle(signal);if(signal?.aborted)throw abortError();await advance(worker,signal);}
   async function stable(oldText){
    let previous='',same=0;
    for(let attempt=0;attempt<40;attempt++){
     if(signal?.aborted)throw abortError();
     const state=await inspect(worker,signal);
     if(signal?.aborted)throw abortError();
     if(state.status==='blocked')throw new Error('需要登录、验证或阅读权限，已停止缓存 — 不自动购买、不绕过限制。');
     if(!isBookURL(state.url)||bookIdentity(state.url)!==book)throw new Error('后台已离开当前书籍位置，已停止缓存。');
     if(state.status==='ready'&&typeof state.text==='string'&&state.text.trim()){
      const key=state.hash||state.url+'|'+state.text;
      same=key===previous?same+1:0;previous=key;
      if(same>=2&&(!oldText||!samePageText(state.text,oldText)))return state;
     }
     await delay(signal);
    }
    throw new Error('书页识别超时或未稳定加载，已停止缓存。');
   }
   let current=await stable();
   if(anchorText&&anchorText.trim()){
    for(let seek=0;!samePageText(current.text,anchorText)&&seek<32&&current.nextFound;seek++){
     await step();current=await stable(current.text);
    }
   }
   let startChapter=current.chapter||'',chaptersSeen=1,pagesYielded=0;
   while(pagesYielded<maxPages){
    if(signal?.aborted)throw abortError();
    yield {url:current.url,text:current.text,chapter:current.chapter||'',title:current.title||''};
    pagesYielded++;
    if(pagesYielded>=maxPages||!current.nextFound)break;
    const isNextChapter=current.navigation?.nextChapter===true;
    if(normalizedScope.mode!=='pages'&&isNextChapter&&chaptersSeen>=maxChapters)break;
    await step();
    const next=await stable(current.text);
    if((next.chapter&&startChapter&&next.chapter!==startChapter)||isNextChapter){
     if(normalizedScope.mode!=='pages'&&chaptersSeen>=maxChapters)break;
     chaptersSeen++;startChapter=next.chapter||startChapter;
    }
    current=next;
   }
  }finally{if(worker)await close(worker);}
 };
}

module.exports={GB,CAP_STEPS_GB,DEFAULT_SETTINGS,PersistentAudioStore,SynthesisScheduler,BookCacheManager,createBookCrawler,validateScope,scopeLabel};
