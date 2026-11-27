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
function catalogEntries(items){if(!Array.isArray(items)||!items.length||items.length>1500)throw new Error('章节目录无效。');return items.map((item,index)=>{if(!item||item.index!==index||typeof item.title!=='string'||!item.title.trim()||item.title.length>200||![1,2,3].includes(item.level))throw new Error('章节目录无效。');return {title:item.title.trim(),level:item.level};});}
function validateScope(scope){
 if(!scope||typeof scope!=='object')return {mode:'chapter',count:1};
 const mode=['chapter','chapters','pages','remainder','book'].includes(scope.mode)?scope.mode:'chapter';
 const max=mode==='pages'?60:mode==='chapters'?10:1;
 const raw=Number(scope.count);
 const count=['chapter','remainder','book'].includes(mode)?1:(Number.isSafeInteger(raw)&&raw>=1&&raw<=max?raw:(mode==='pages'?10:3));
 return {mode,count};
}
function scopeLabel(scope,chapter=''){
 if(scope.mode==='book')return '整本缓存';
 if(scope.mode==='remainder')return '从当前页到书末';
 if(scope.mode==='pages')return `后 ${scope.count} 页`;
 if(scope.mode==='chapters')return scope.count===1?(chapter||'本章'):`连续 ${scope.count} 章`;
 return chapter||'本章';
}

class PersistentAudioStore{
 constructor({dir,getCapBytes=()=>5*GB,onChange=()=>{}}={}){
  this.dir=dir;this.getCapBytes=getCapBytes;this.onChange=onChange;this.audioDir=path.join(dir,'audio');this.pagesFile=path.join(dir,'pages.json');this.indexFile=path.join(dir,'audio-index.json');this.catalogFile=path.join(dir,'catalogs.json');
  this.entries=new Map();this.pages=[];this.catalogs=new Map();this.tail=Promise.resolve();this.mutationTail=Promise.resolve();
  this.#loadSync();
 }
 #loadSync(){
  try{
   const raw=JSON.parse(fs.readFileSync(this.indexFile,'utf8'));
   for(const item of Array.isArray(raw)?raw:[]){
    if(!item||typeof item.key!=='string'||!/^[a-f0-9]{64}$/.test(item.key)||typeof item.ext!== 'string'||!['.mp3','.wav'].includes(item.ext))continue;
    const file=path.join(this.audioDir,item.key+item.ext);
    try{const st=fs.statSync(file);if(st.isFile()&&st.size>0)this.entries.set(item.key,{file,ext:item.ext,bytes:st.size,duration:Number.isFinite(item.duration)&&item.duration>0?item.duration:null,savedAt:Number.isFinite(item.savedAt)?item.savedAt:Date.now(),book:typeof item.book==='string'&&/^\/web\/reader\/[a-z0-9]+$/i.test(item.book)?item.book:'',chapters:Array.isArray(item.chapters)?item.chapters.filter(x=>typeof x==='string'&&x.length<=200).slice(0,100):[]});}catch{}
   }
  }catch{}
  try{
   const raw=JSON.parse(fs.readFileSync(this.pagesFile,'utf8'));
   for(const page of Array.isArray(raw)?raw:[]){
    if(!page||!isBookURL(page.url)||typeof page.text!=='string'||!page.text.trim()||page.text.length>50000)continue;
    const rawText=typeof page.rawText==='string'&&page.rawText.trim()&&page.rawText.length<=50000?page.rawText:page.text;
    this.pages.push({book:bookIdentity(page.url),url:cleanURL(page.url),chapter:shortText(page.chapter,200),title:shortText(page.title,200),rawText,text:page.text,bytes:Buffer.byteLength(page.text,'utf8')+Buffer.byteLength(rawText,'utf8'),agent:page.agent===true,fallback:page.fallback===true,...(Number.isSafeInteger(page.bookPage)&&page.bookPage>0?{bookPage:page.bookPage}:{}),savedAt:Number.isFinite(page.savedAt)?page.savedAt:Date.now()});
   }
  }catch{}
  try{const raw=JSON.parse(fs.readFileSync(this.catalogFile,'utf8'));for(const item of Array.isArray(raw)?raw.slice(-20):[]){try{const url=cleanURL(item.url),chapters=catalogEntries(item.chapters.map((chapter,index)=>({...chapter,index})));this.catalogs.set(bookIdentity(url),{url,chapters,savedAt:Number.isFinite(item.savedAt)?item.savedAt:0});}catch{}}}catch{}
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
  const key=cacheKey(identity),entry=this.entries.get(key);if(!entry)return null;
  try{return await fsp.readFile(entry.file);}catch{if(this.entries.get(key)===entry)this.entries.delete(key);return null;}
 }
 writeAudio(identity,data,options={}){return this.#mutate(()=>this.#writeAudio(identity,data,options));}
 tagAudio(identity){return this.#mutate(()=>this.#tagAudio(identity));}
 async #tagAudio(identity){
  const key=cacheKey(identity),existing=this.entries.get(key);if(!existing)return null;
  let changed=false;const chapter=shortText(identity.chapter,200);
  if(!existing.book&&typeof identity.book==='string'&&/^\/web\/reader\/[a-z0-9]+$/i.test(identity.book)){existing.book=identity.book;changed=true;}
  if(chapter&&!existing.chapters?.includes(chapter)){existing.chapters=[...(existing.chapters||[]),chapter].slice(0,100);changed=true;}
  if(changed){await this.#saveIndex();this.onChange();}
  return existing;
 }
 async #writeAudio(identity,data,{duration=null}={}){
  if(!Buffer.isBuffer(data)||!data.length)throw new Error('音频数据为空。');
  const key=cacheKey(identity),existing=this.entries.get(key);
  if(existing)return this.#tagAudio(identity);
  const {usedBytes,capBytes}=this.stats();
  if(usedBytes+data.length>capBytes)throw new Error('本地预缓存已达上限，请清理缓存或调高上限。');
  const resolvedDuration=Number.isFinite(duration)&&duration>0?duration:await audioDuration(data);
  const ext=data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE'?'.wav':'.mp3';
  await fsp.mkdir(this.audioDir,{recursive:true,mode:0o700});
  const file=path.join(this.audioDir,key+ext),temp=file+'.'+randomUUID()+'.tmp';
  try{await fsp.writeFile(temp,data,{mode:0o600});await fsp.rename(temp,file);}finally{await fsp.rm(temp,{force:true});}
  const chapter=shortText(identity.chapter,200),book=typeof identity.book==='string'&&/^\/web\/reader\/[a-z0-9]+$/i.test(identity.book)?identity.book:'';
  const entry={file,ext,bytes:data.length,duration:resolvedDuration,savedAt:Date.now(),book,chapters:chapter?[chapter]:[]};
  this.entries.set(key,entry);await this.#saveIndex();this.onChange();return entry;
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
 savePage(page){return this.#mutate(()=>this.#savePage(page));}
 async #savePage({url,title='',chapter='',rawText,text,agent=false,fallback=false}){
  const href=cleanURL(url);
  if(typeof text!=='string'||!text.trim()||text.length>50000)throw new Error('书页正文无效。');
  const raw=typeof rawText==='string'&&rawText.trim()&&rawText.length<=50000?rawText:text;
  const bytes=Buffer.byteLength(text,'utf8')+Buffer.byteLength(raw,'utf8');
  const existingIndex=this.pages.findIndex(p=>p.book===bookIdentity(href)&&samePageText(p.rawText,raw));
  const next={book:bookIdentity(href),url:href,title:shortText(title,200),chapter:shortText(chapter,200),rawText:raw,text,bytes,agent:agent===true,fallback:fallback===true,savedAt:Date.now()};
  if(existingIndex>=0){const order=this.pages[existingIndex].bookPage;if(order)next.bookPage=order;this.pages.splice(existingIndex,1,next);}
  else{
   const {usedBytes,capBytes}=this.stats();
   if(usedBytes+bytes>capBytes)throw new Error('本地预缓存已达上限，请清理缓存或调高上限。');
   this.pages.push(next);
  }
  await this.#savePages();this.onChange();return next;
 }
 recordBookPage(page,number){
  return this.#mutate(async()=>{
   const current=this.findPage({url:page.url,text:page.rawText||page.text});
   if(!current||current.bookPage===number)return;
   for(const other of this.pages){
    if(other.book===current.book&&other.bookPage===number)delete other.bookPage;
   }
   current.bookPage=number;
   await this.#savePages();
  });
 }
 chapters(url,config=null){
  const book=bookIdentity(cleanURL(url)),groups=new Map(),urlTitles=new Map();
  for(const page of this.pages){
   if(page.book!==book||!page.chapter)continue;
   let group=groups.get(page.chapter);
   if(!group){
    group={title:page.chapter,pages:0,audioSegments:0,urls:new Set(),...(config?{knownKeys:new Set(),currentSegments:0}:{})};
    groups.set(page.chapter,group);
   }
   group.pages++;
   if(/^\/web\/reader\/[a-z0-9]{23,24}k[a-f0-9]+$/i.test(new URL(page.url).pathname)){
    group.urls.add(page.url);
    if(!urlTitles.has(page.url))urlTitles.set(page.url,new Set());
    urlTitles.get(page.url).add(page.chapter);
   }
   if(!config)continue;
   for(const text of splitAudioText(page.text,config.engine==='breeze'?120:600)){
    const key=cacheKey({book,text,engine:config.engine,model:config.model,voice:config.voice});
    if(group.knownKeys.has(key))continue;
    group.knownKeys.add(key);
    const entry=this.entries.get(key);
    if(entry&&fs.existsSync(entry.file))group.currentSegments++;
   }
  }
  for(const entry of this.entries.values()){if(entry.book!==book||!fs.existsSync(entry.file))continue;for(const name of entry.chapters||[]){const group=groups.get(name);if(group)group.audioSegments++;}}
  return [...groups.values()].map(({knownKeys,urls,...group})=>{
   const chapterURL=urls.size===1?[...urls][0]:'';
   return {...group,...(knownKeys?{knownSegments:knownKeys.size}:{}),...(chapterURL&&urlTitles.get(chapterURL)?.size===1?{chapterURL}:{})};
  });
 }
 catalog(url){const entry=this.catalogs.get(bookIdentity(cleanURL(url)));return entry?{chapters:entry.chapters.map((item,index)=>({...item,index})),savedAt:entry.savedAt}:null;}
 saveCatalog(url,items){return this.#mutate(async()=>{const href=cleanURL(url),chapters=catalogEntries(items),book=bookIdentity(href);this.catalogs.delete(book);this.catalogs.set(book,{url:href,chapters,savedAt:Date.now()});while(this.catalogs.size>20)this.catalogs.delete(this.catalogs.keys().next().value);await this.#saveCatalogs();});}
 clearScope(scope={}){return this.#mutate(()=>this.#clearScope(scope));}
 async #clearScope({url,chapter}={}){
  const href=cleanURL(url),book=bookIdentity(href);
  if(chapter!==undefined&&(typeof chapter!=='string'||!chapter.trim()||chapter.length>200))throw new Error('章节范围无效。');
  const selected=chapter===undefined?null:chapter.trim();await this.tail;
  let removedAudio=0,removedPages=0;
  for(const [key,entry] of this.entries){
   if(entry.book!==book)continue;
   if(selected!==null){if(!entry.chapters?.includes(selected))continue;const remaining=entry.chapters.filter(value=>value!==selected);if(remaining.length){entry.chapters=remaining;continue;}}
   await fsp.rm(entry.file,{force:true});this.entries.delete(key);removedAudio++;
  }
  this.pages=this.pages.filter(page=>{const remove=page.book===book&&(selected===null||page.chapter===selected);if(remove)removedPages++;return !remove;});
  if(selected===null&&this.catalogs.delete(book))await this.#saveCatalogs();await this.#saveIndex();await this.#savePages();return {removedAudio,removedPages};
 }
 clear(){return this.#mutate(()=>this.#clear());}
 async #clear(){
  this.entries.clear();this.pages=[];this.catalogs.clear();
  await fsp.rm(this.audioDir,{recursive:true,force:true});
  await fsp.rm(this.pagesFile,{force:true});
  await fsp.rm(this.indexFile,{force:true});
  await fsp.rm(this.catalogFile,{force:true});
  await fsp.mkdir(this.audioDir,{recursive:true,mode:0o700});
 }
 #mutate(fn){const job=this.mutationTail.then(fn);this.mutationTail=job.catch(()=>{});return job;}
 #enqueue(fn){const job=this.tail.then(fn);this.tail=job.catch(()=>{});return job;}
 #saveIndex(){
  const snapshot=[...this.entries.entries()].map(([key,v])=>({key,ext:v.ext,bytes:v.bytes,duration:v.duration,savedAt:v.savedAt,book:v.book||'',chapters:v.chapters||[]}));
  return this.#enqueue(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.indexFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.indexFile);}finally{await fsp.rm(temp,{force:true});}});
 }
 #savePages(){
  const snapshot=this.pages.map(p=>({url:p.url,title:p.title,chapter:p.chapter,rawText:p.rawText,text:p.text,agent:p.agent,fallback:p.fallback,savedAt:p.savedAt}));
  return this.#enqueue(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.pagesFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.pagesFile);}finally{await fsp.rm(temp,{force:true});}});
 }
 #saveCatalogs(){const snapshot=[...this.catalogs.values()];return this.#enqueue(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.catalogFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.catalogFile);}finally{await fsp.rm(temp,{force:true});}});}
}

class SynthesisScheduler{
 constructor({synthesize,store=null,concurrency=1,preemptActiveLow=false}){
  this.synthesize=synthesize;
  this.store=store;
  this.concurrency=Math.max(1,concurrency|0);
  this.preemptActiveLow=Boolean(preemptActiveLow);
  this.active=0;
  this.activeItems=new Set();
  this.queue=[];
  this.inFlight=new Map();
 }
 run(request,{priority='high',preempt=this.preemptActiveLow}={}){
  const signal=request?.signal;
  if(signal?.aborted)return Promise.reject(abortError());
  const key=cacheKey(request);
  if(this.store?.hasAudio(request)){
   return this.store.readAudio(request).then(buf=>{if(signal?.aborted)throw abortError();if(buf)return buf;return this.#schedule(key,request,priority,preempt);});
  }
  return this.#schedule(key,request,priority,preempt);
 }
 #schedule(key,request,priority,preempt){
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
    preemptable:request?.preemptable===true,
    controller,
    requeue:false,
    execute:async()=>{
     if(controller.signal.aborted)throw abortError();
     if(this.store?.hasAudio(request)){
      const existing=await this.store.readAudio(request);
      if(existing)return existing;
     }
     const attemptController=new AbortController();
     const activeRecord={item,attemptController,preempted:false};
     this.activeItems.add(activeRecord);
     try{
      const combined=AbortSignal.any([controller.signal,attemptController.signal]);
      return await this.synthesize({...request,signal:combined});
     }catch(err){
      if(!controller.signal.aborted&&activeRecord.preempted&&flight.consumers.size>0&&err?.name==='AbortError'){
       item.requeue=true;
       return undefined;
      }
      throw err;
     }finally{
      this.activeItems.delete(activeRecord);
     }
    }
   };
   owned.item=item;
   owned.promise=new Promise((resolve,reject)=>{
    item.resolve=resolve;item.reject=reject;
    if(item.priority==='high'){
     const firstLow=this.queue.findIndex(x=>x.priority==='low');
     if(firstLow>=0)this.queue.splice(firstLow,0,item);
     else this.queue.push(item);
     if(preempt&&this.active>=this.concurrency){
      for(const activeRecord of this.activeItems){
       if(activeRecord.item.priority==='low'&&activeRecord.item.preemptable&&!activeRecord.preempted){
        activeRecord.preempted=true;
        activeRecord.attemptController.abort();
        break;
       }
      }
     }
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
   item.requeue=false;
   this.active++;
   Promise.resolve().then(item.execute).then(data=>{
    if(item.requeue&&!item.controller.signal.aborted){
     item.requeue=false;
     const insertLow=this.queue.findIndex(x=>x.priority==='low');
     if(insertLow>=0)this.queue.splice(insertLow,0,item);
     else this.queue.push(item);
     return;
    }
    item.resolve(data);
   },err=>item.reject(err)).finally(()=>{this.active--;this.#pump();});
  }
 }
 cancelAll(){
  for(const activeRecord of this.activeItems)activeRecord.preempted=false;
  for(const flight of this.inFlight.values())flight.controller.abort();
  this.inFlight.clear();
  for(const item of this.queue.splice(0))item.reject(abortError());
 }
}

class BookCacheManager{
 constructor({dir,store,getVoiceConfig,synthesize,formatPage,crawlPages,isOnline=()=>true,isWifi=()=>true,onChange=()=>{},onPageCached=()=>{}}){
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
  this.onPageCached=onPageCached;
  this.tasks=[];
  this.running=null;
  this.disposed=false;
  this.tail=Promise.resolve();
  this.saveTimer=null;
  this.lastSavedAt=0;
  this.#loadTasksSync();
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
    const cpPages=Number.isSafeInteger(item.checkpointPagesDone)&&item.checkpointPagesDone>=0?item.checkpointPagesDone:0;
    const cpSegs=Number.isSafeInteger(item.checkpointSegmentsDone)&&item.checkpointSegmentsDone>=0?item.checkpointSegmentsDone:0;
    const cpAudio=Number.isFinite(item.checkpointAudioBytes)&&item.checkpointAudioBytes>=0?item.checkpointAudioBytes:0;
    const cpChapters=Number.isSafeInteger(item.checkpointChapters)&&item.checkpointChapters>=0?item.checkpointChapters:0;
    this.tasks.push({
     id:item.id.slice(0,64),
     book:bookIdentity(item.url),
     url:cleanURL(item.url),
     title:shortText(item.title,200)||'未命名书籍',
     author:shortText(item.author,150),
     chapter:shortText(item.chapter,200),
     verifyChapter:item.verifyChapter===true,
     scope:validateScope(item.scope),
     anchorText:typeof item.anchorText==='string'&&item.anchorText.length<=50000?item.anchorText:'',
     resumeUrl:isBookURL(item.resumeUrl)?cleanURL(item.resumeUrl):'',
     resumeAnchorText:typeof item.resumeAnchorText==='string'&&item.resumeAnchorText.length<=50000?item.resumeAnchorText:'',
     checkpointPagesDone:cpPages,
     checkpointSegmentsDone:cpSegs,
     checkpointAudioBytes:cpAudio,
     checkpointChapters:cpChapters,
     engine:['breeze','breeze-api','302','meoo'].includes(item.engine)?item.engine:'breeze',
     model:shortText(item.model,150),
     voice:shortText(item.voice,150),
     voiceLabel:shortText(item.voiceLabel,150),
     status:status==='downloading'?'paused':status,
     crawling:false,targetKnown:false,
     pagesFormatted:Math.max(cpPages,Number.isSafeInteger(item.pagesFormatted)&&item.pagesFormatted>=0?item.pagesFormatted:(Number.isSafeInteger(item.pagesDone)&&item.pagesDone>=0?item.pagesDone:0)),
     pagesDone:Math.max(cpPages,Number.isSafeInteger(item.pagesDone)&&item.pagesDone>=0?item.pagesDone:0),
     pagesTotal:Number.isSafeInteger(item.pagesTotal)&&item.pagesTotal>=0?item.pagesTotal:0,
     segmentsDone:Math.max(cpSegs,Number.isSafeInteger(item.segmentsDone)&&item.segmentsDone>=0?item.segmentsDone:0),
     segmentsTotal:Math.max(cpSegs,Number.isSafeInteger(item.segmentsTotal)&&item.segmentsTotal>=0?item.segmentsTotal:0),
     audioBytes:Math.max(cpAudio,Number.isFinite(item.audioBytes)&&item.audioBytes>=0?item.audioBytes:0),
     bps:0,
     etaSeconds:null,
     error:shortText(item.error,300),
     createdAt:Number.isFinite(item.createdAt)?item.createdAt:Date.now(),
     updatedAt:Number.isFinite(item.updatedAt)?item.updatedAt:Date.now()
    });
   }
  }catch{}
 }
 currentVoiceConfig(){try{const c=this.getVoiceConfig();return c&&['302','breeze','breeze-api','meoo'].includes(c.engine)&&typeof c.model==='string'&&c.model&&typeof c.voice==='string'&&c.voice?{engine:c.engine,model:c.model,voice:c.voice}:null;}catch{return null;}}
 library(){
  const books=new Map();
  for(const [key,entry] of this.store.entries){
   if(!entry.book||!fs.existsSync(entry.file))continue;
   const namedPage=this.store.pages.find(p=>p.book===entry.book&&p.title&&p.title!=='当前书页')||this.store.pages.find(p=>p.book===entry.book&&p.title);
   const taskMeta=this.tasks.find(t=>t.book===entry.book&&t.title&&t.title!=='当前书页');
   const page=namedPage||(taskMeta?{url:taskMeta.url,title:taskMeta.title,author:taskMeta.author}:null);
   if(!page)continue;
   const old=books.get(entry.book),keys=old?.keys||new Set();keys.add(key);
   books.set(entry.book,{keys,url:page.url,title:page.title,author:old?.author||taskMeta?.author||''});
  }
  for(const task of this.tasks){
   if(!isBookURL(task.url)||!task.book||!task.model||!task.voice)continue;
   const keys=new Set(),limit=task.engine==='breeze'?120:600;
   for(const page of this.store.pages){if(page.book!==task.book)continue;for(const text of splitAudioText(page.text,limit)){const identity={book:task.book,text,engine:task.engine,model:task.model,voice:task.voice},key=cacheKey(identity),entry=this.store.entries.get(key);if(entry&&fs.existsSync(entry.file))keys.add(key);}}
   if(!keys.size)continue;
   const old=books.get(task.book),all=old?.keys||new Set();for(const key of keys)all.add(key);
   books.set(task.book,{keys:all,url:task.url,title:task.title,author:task.author||''});
  }
  const config=this.currentVoiceConfig(),matching=new Map();
  if(config)for(const page of this.store.pages){if(!books.has(page.book))continue;let keys=matching.get(page.book);if(!keys){keys=new Set();matching.set(page.book,keys);}for(const text of splitAudioText(page.text,config.engine==='breeze'?120:600)){const key=cacheKey({book:page.book,text,...config}),entry=this.store.entries.get(key);if(entry&&fs.existsSync(entry.file))keys.add(key);}}
  return [...books.entries()].map(([book,{keys,url,title,author}])=>({url,title,author,segments:keys.size,currentSegments:config?(matching.get(book)?.size||0):null}));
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
    const progressKnown=t.status==='completed'||(t.targetKnown===true&&total>0);
    const progress=t.status==='completed'?100:progressKnown?Math.min(99,Math.floor(done*100/total)):null;
    return {
     id:t.id,url:t.url,book:t.book,title:t.title,author:t.author,chapter:t.chapter,
     scope:t.scope,scopeText:scopeLabel(t.scope,t.chapter),
     engine:t.engine,voiceLabel:t.voiceLabel,
     status:t.status,progress,progressKnown,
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
 async enqueue({url,title='',author='',chapter='',anchorText='',scope,confirmCloudFee=false,autoTriggered=false}={}, {verifyChapter=false}={}){
  const normalizedScope=validateScope(scope);
  const selected=cleanURL(url);
  const href=normalizedScope.mode==='book'?'https://weread.qq.com'+bookIdentity(selected):selected;
  const voiceConfig=this.getVoiceConfig();
  if(voiceConfig.engine==='system')throw new Error('系统语音实时播报无需预缓存，请先切换到本地 Breeze 或 302 云端。');
  if(['302','breeze-api','meoo'].includes(voiceConfig.engine)&&!this.settings.cloudFeeConfirmed){
   if(confirmCloudFee===true){this.settings.cloudFeeConfirmed=true;await this.#saveSettings();}
   else if(autoTriggered)return this.public();
   else{const err=new Error('云端语音按用量扣费：预缓存会提前合成语音并计费，请先确认启用云端预缓存。');err.code='CLOUD_FEE_CONFIRM_REQUIRED';throw err;}
  }
  const book=bookIdentity(href);
  const cleanChapter=normalizedScope.mode==='book'?'':shortText(chapter,200);
  const duplicate=this.tasks.find(t=>['queued','downloading'].includes(t.status)&&t.book===book&&(normalizedScope.mode==='book'||(t.url===href&&t.chapter===cleanChapter))&&t.verifyChapter===verifyChapter&&t.scope.mode===normalizedScope.mode&&t.scope.count===normalizedScope.count&&t.engine===voiceConfig.engine&&t.model===voiceConfig.model&&t.voice===voiceConfig.voice);
  if(duplicate)return this.public();
  const task={
   id:randomUUID(),
   book,url:href,
   title:shortText(title,200)||'当前书页',
   author:shortText(author,150),
   chapter:cleanChapter,
   verifyChapter,
   scope:normalizedScope,
   anchorText:normalizedScope.mode!=='book'&&typeof anchorText==='string'&&anchorText.length<=50000?anchorText:'',
   resumeUrl:'',resumeAnchorText:'',checkpointPagesDone:0,checkpointSegmentsDone:0,checkpointAudioBytes:0,checkpointChapters:0,
   engine:voiceConfig.engine,
   model:voiceConfig.model,
   voice:voiceConfig.voice,
   voiceLabel:voiceConfig.label||voiceConfig.voice,
   status:'queued',
   crawling:false,targetKnown:false,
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
  if(['paused','failed'].includes(task.status)){task.status='queued';task.targetKnown=false;task.error='';task.bps=0;task.etaSeconds=null;task.updatedAt=Date.now();}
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
   task.status='queued';task.targetKnown=false;task.error='';task.updatedAt=Date.now();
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
  if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=null;}
  if(this.running)this.running.controller.abort();
 }
 #markProgressDirty(){
  if(this.disposed)return;
  const now=Date.now();
  if(now-this.lastSavedAt>=500){
   if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=null;}
   this.lastSavedAt=now;
   void this.#saveTasks();
   return;
  }
  if(!this.saveTimer){
   this.saveTimer=setTimeout(()=>{
    this.saveTimer=null;
    this.lastSavedAt=Date.now();
    if(!this.disposed)void this.#saveTasks();
   },500);
   this.saveTimer.unref?.();
  }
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
  const hasCheckpoint=next.checkpointPagesDone>0&&Boolean(next.resumeUrl)&&Boolean(next.resumeAnchorText);
  const basePages=hasCheckpoint?next.checkpointPagesDone:0;
  const baseSegs=hasCheckpoint?next.checkpointSegmentsDone:0;
  const baseAudioBytes=hasCheckpoint?next.checkpointAudioBytes:0;
  const baseChapters=hasCheckpoint?next.checkpointChapters:0;
  next.status='downloading';next.crawling=true;next.targetKnown=false;next.error='';next.bps=0;next.etaSeconds=null;
  next.pagesFormatted=basePages;next.pagesDone=basePages;next.segmentsDone=baseSegs;next.segmentsTotal=baseSegs;next.audioBytes=baseAudioBytes;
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
    const remainingPages=next.scope.mode==='pages'?Math.max(0,next.scope.count-basePages):undefined;
    if(!(remainingPages===0)){
     for await(const rawPage of this.crawlPages({
      url:hasCheckpoint&&!next.verifyChapter?next.resumeUrl:next.url,
      anchorText:hasCheckpoint?next.resumeAnchorText:next.anchorText,
      skipAnchor:hasCheckpoint,initialChapters:hasCheckpoint?Math.max(1,baseChapters):1,
      maxRemainingPages:remainingPages,scope:next.scope,signal:controller.signal,
      ...(next.verifyChapter?{expectedChapter:next.chapter}:{})
     })){
      if(controller.signal.aborted||firstError)throw firstError||abortError();
      while(pageQueue.length>=60&&!controller.signal.aborted&&!firstError){
       await waitSignal(fn=>{wakeProducer=fn;});
      }
      if(controller.signal.aborted||firstError)throw firstError||abortError();
      if(!next.chapter&&rawPage.chapter)next.chapter=shortText(rawPage.chapter,200);
      if((!next.title||next.title==='当前书页'||next.title==='当前书籍')&&rawPage.title)next.title=shortText(rawPage.title,200);
      let formatted=this.store.findPage({url:rawPage.url,text:rawPage.text});
      if(!formatted){
       const layout=await this.formatPage({text:rawPage.text,chapter:rawPage.chapter||'',url:rawPage.url,signal:controller.signal,priority:'low'});
       if(controller.signal.aborted||firstError)throw firstError||abortError();
       formatted=await this.store.savePage({url:rawPage.url,title:next.title,chapter:rawPage.chapter||next.chapter,rawText:rawPage.text,text:layout.text,agent:layout.agent===true,fallback:layout.fallback===true});
      }
      const maxLen=next.engine==='breeze'?120:600;
      const parts=splitAudioText(formatted.text,maxLen);
      const audioChapter=next.verifyChapter?next.chapter:formatted.chapter||next.chapter;
      const identities=parts.map(part=>({book:next.book,chapter:audioChapter,text:part,engine:next.engine,model:next.model,voice:next.voice}));
      next.pagesFormatted++;
      next.pagesTotal=next.scope.mode==='pages'?Math.max(next.scope.count,next.pagesFormatted):Math.max(next.pagesTotal||0,next.pagesFormatted);
      next.segmentsTotal+=identities.length;
      next.updatedAt=Date.now();
      pageQueue.push({
       url:next.verifyChapter?cleanURL(rawPage.url):formatted.url,
       rawText:next.verifyChapter?rawPage.text:formatted.rawText,
       identities,formatted,chaptersSeen:rawPage.chaptersSeen||Math.max(1,baseChapters)
      });
      this.#markProgressDirty();
      this.notify();
      signalWake();
     }
    }
    if(controller.signal.aborted||firstError)throw firstError||abortError();
    if(next.pagesFormatted===0)throw new Error('未读取到可缓存的正文页。');
    next.pagesTotal=next.pagesFormatted;next.targetKnown=true;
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
       const audio=await this.synthesize({...identity,preemptable:next.engine==='breeze',signal:controller.signal});
       if(controller.signal.aborted||firstError)throw firstError||abortError();
       entry=await this.store.writeAudio(identity,audio);
       bytesGenerated+=entry.bytes;
       synthesizedSegments++;
       const elapsed=Math.max(0.2,(Date.now()-startedAt)/1000);
       next.bps=Math.round(bytesGenerated/elapsed);
       const segAvg=(Date.now()-startedAt)/Math.max(1,synthesizedSegments)/1000;
       const remaining=Math.max(0,next.segmentsTotal-(next.segmentsDone+1));
       next.etaSeconds=Math.round(segAvg*remaining);
      }else{
       await this.store.tagAudio(identity);
      }
      next.audioBytes+=entry.bytes;
      next.segmentsDone++;
      next.updatedAt=Date.now();
      this.#markProgressDirty();
      this.notify();
     }
     if(next.scope.mode==='book')await this.store.recordBookPage(item.formatted,next.pagesDone+1);
     next.pagesDone++;
     next.checkpointPagesDone=next.pagesDone;
     next.checkpointSegmentsDone=next.segmentsDone;
     next.checkpointAudioBytes=next.audioBytes;
     next.checkpointChapters=item.chaptersSeen||next.checkpointChapters||1;
     next.resumeUrl=item.url;
     next.resumeAnchorText=item.rawText;
     next.updatedAt=Date.now();
     this.#markProgressDirty();
     this.notify();
     this.onPageCached();
    }
   }catch(err){
    if(!firstError&&err?.name!=='AbortError'&&!controller.signal.aborted)firstError=err;
    controller.abort();
    throw err;
   }
  };

  try{
   const results=await Promise.allSettled([producer(),consumer()]);
   const rejected=results.find(result=>result.status==='rejected');if(rejected)throw firstError||rejected.reason;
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
   if(this.saveTimer){clearTimeout(this.saveTimer);this.saveTimer=null;}
   if(this.running?.id===next.id)this.running=null;
   this.lastSavedAt=Date.now();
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
  const snapshot=this.tasks.map(({bps,etaSeconds,crawling,targetKnown,...rest})=>rest);
  return this.#enqueueSave(async()=>{await fsp.mkdir(this.dir,{recursive:true,mode:0o700});const temp=this.tasksFile+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify(snapshot),{mode:0o600});await fsp.rename(temp,this.tasksFile);}finally{await fsp.rm(temp,{force:true});}});
 }
}

function createBookCrawler({open,inspect,advance,retreat,close,delay=(signal)=>new Promise((resolve,reject)=>{
 const timer=setTimeout(done,300);function done(){signal?.removeEventListener('abort',cancel);resolve();}function cancel(){clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(abortError());}signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
}),settle=async signal=>{for(let tick=0;tick<5;tick++)await delay(signal);}}){
 return async function*({url,anchorText='',skipAnchor=false,initialChapters=1,maxRemainingPages,scope,signal,expectedChapter=''}){
  const normalizedScope=validateScope(scope);
  const wholeBook=normalizedScope.mode==='book';
  const toEnd=wholeBook||normalizedScope.mode==='remainder';
  const scopeMaxPages=toEnd?Infinity:normalizedScope.mode==='pages'?normalizedScope.count:normalizedScope.mode==='chapters'?Math.min(180,normalizedScope.count*45):60;
  const maxPages=Number.isSafeInteger(maxRemainingPages)&&maxRemainingPages>=0?Math.min(scopeMaxPages,maxRemainingPages):scopeMaxPages;
  const limitsChapters=normalizedScope.mode==='chapter'||normalizedScope.mode==='chapters';
  const maxChapters=normalizedScope.mode==='chapters'?normalizedScope.count:1;
  const book=bookIdentity(url);
  const targetURL=expectedChapter?cleanURL(url):'';
  function verifyTarget(state){
   if(expectedChapter&&(state.chapter!==expectedChapter||cleanURL(state.url)!==targetURL))throw new Error('未能确认目标章节，已停止缓存。');
  }
  let worker;
  try{
   if(signal?.aborted||maxPages<=0)return;
   worker=await open(url,signal,signal);
   async function step(move=advance){await settle(signal);if(signal?.aborted)throw abortError();await move(worker,signal);}
   async function stable(oldText,oldMeta=null){
    let previous='',same=0,titlePrev='',titleSame=0;
    for(let attempt=0;attempt<40;attempt++){
     if(signal?.aborted)throw abortError();
     const state=await inspect(worker,signal);
     if(signal?.aborted)throw abortError();
     if(state.status==='blocked')throw new Error('需要登录、验证或阅读权限，已停止缓存 — 不自动购买、不绕过限制。');
     if(state.status==='obscured')throw new Error('后台目录遮挡正文，已停止缓存。');
     if(!isBookURL(state.url)||bookIdentity(state.url)!==book)throw new Error('后台已离开当前书籍位置，已停止缓存。');
     if(state.status==='ready'&&typeof state.text==='string'&&state.text.trim()){
      const key=state.hash||state.url+'|'+state.text;
      same=key===previous?same+1:0;previous=key;titleSame=0;titlePrev='';
      if(same>=2&&(!oldText||!samePageText(state.text,oldText)))return state;
     }else if(state.status==='unsupported'&&state.navigation?.titleOnly===true&&(state.nextFound===true||(wholeBook&&(state.navigation?.previousFound||state.navigation?.bookEnd)))){
      const key=state.hash||('titleOnly|'+(state.chapter||'')+'|'+state.url);
      titleSame=key===titlePrev?titleSame+1:0;titlePrev=key;same=0;previous='';
      if(titleSame>=2&&(!oldMeta?.skipPage||oldMeta.key!==key))return {...state,skipPage:true,key};
     }else{
      same=0;previous='';titleSame=0;titlePrev='';
     }
     await delay(signal);
    }
    throw new Error('书页识别超时或未稳定加载，已停止缓存。');
   }
   async function ensureBodyPage(state,curChapter,curSeen,lastBodyText=''){
    let cur=state,chapter=curChapter||(cur.chapter||''),seen=curSeen,bodyText=lastBodyText,dividers=0;
    while(cur.skipPage){
     if(toEnd&&dividers>=6&&cur.nextFound)throw new Error('连续书页没有可识别正文，缓存已停止。');
     if(!cur.nextFound)verifyEnd(cur);
     if(dividers>=6||!cur.nextFound)return {done:true,current:cur,chapter,chaptersSeen:seen};
     const isNextChapter=cur.navigation?.nextChapter===true;
     if(limitsChapters&&isNextChapter&&seen>=maxChapters)return {done:true,current:cur,chapter,chaptersSeen:seen};
     dividers++;
     await step();
     const next=await stable(bodyText,cur);
     if(!chapter&&next.chapter)chapter=next.chapter;
     else if((next.chapter&&chapter&&next.chapter!==chapter)||isNextChapter){
      if(limitsChapters&&seen>=maxChapters)return {done:true,current:next,chapter,chaptersSeen:seen};
      seen++;chapter=next.chapter||chapter;
     }
     if(next.status==='ready'&&next.text)bodyText=next.text;
     cur=next;
    }
    return {done:false,current:cur,chapter:chapter||cur.chapter||'',chaptersSeen:seen};
   }
   function verifyEnd(state){
    if(wholeBook&&state.navigation?.bookEnd!==true)throw new Error('无法确认已到书末，已保留缓存进度。');
   }
   async function stepToNextBody(fromState,curChapter,curSeen){
    if(!fromState.nextFound){verifyEnd(fromState);return {done:true,current:fromState,chapter:curChapter,chaptersSeen:curSeen};}
    const isNextChapter=fromState.navigation?.nextChapter===true;
    if(limitsChapters&&isNextChapter&&curSeen>=maxChapters)return {done:true,current:fromState,chapter:curChapter,chaptersSeen:curSeen};
    await step();
    const afterStep=await stable(fromState.text);
    let nextSeen=curSeen,nextChapter=curChapter;
    if((afterStep.chapter&&nextChapter&&afterStep.chapter!==nextChapter)||isNextChapter){
     if(limitsChapters&&nextSeen>=maxChapters)return {done:true,current:afterStep,chapter:nextChapter,chaptersSeen:nextSeen};
     nextSeen++;nextChapter=afterStep.chapter||nextChapter;
    }
    return ensureBodyPage(afterStep,nextChapter,nextSeen,fromState.text);
   }
   let chaptersSeen=Math.max(1,initialChapters|0),pagesYielded=0;
   let initial=await stable();
   if(wholeBook&&!skipAnchor){
    const visited=new Set();
    while(initial.navigation?.bookStart!==true){
     if(!initial.navigation?.previousFound||!retreat)throw new Error('无法确认书首，请在微信读书打开书首后重试。');
     const id=initial.hash||initial.url+'|'+initial.text;
     if(visited.has(id))throw new Error('无法继续回到书首，请在微信读书打开书首后重试。');
     visited.add(id);
     await step(retreat);
     initial=await stable(initial.text,initial);
    }
   }
   const initReady=await ensureBodyPage(initial,'',chaptersSeen,'');
   if(initReady.done){
    if(wholeBook&&skipAnchor)throw new Error('未能确认原书页，请打开目标页后重试。');
    if(expectedChapter)throw new Error('未能确认目标章节的可读正文，已停止缓存。');
    return;
   }
   let current=initReady.current,startChapter=initReady.chapter||current.chapter||'';
   verifyTarget(current);
   chaptersSeen=initReady.chaptersSeen;
   const seekLimit=toEnd||expectedChapter?scopeMaxPages:skipAnchor?16:32;
   let anchorMatched=false;
   if(anchorText&&anchorText.trim()){
    for(let seek=0;!samePageText(current.text,anchorText)&&seek<seekLimit&&current.nextFound;seek++){
     if(expectedChapter&&current.navigation?.nextChapter===true)break;
     await step();
     const seeked=await ensureBodyPage(await stable(current.text),current.chapter||startChapter,chaptersSeen,current.text);
     if(seeked.done){if(expectedChapter||toEnd)break;return;}
     current=seeked.current;startChapter=current.chapter||startChapter;
     verifyTarget(current);
    }
    anchorMatched=samePageText(current.text,anchorText);
   }
   if(toEnd&&anchorText.trim()&&!anchorMatched)throw new Error('未能确认原书页，请打开目标页后重试。');
   if(expectedChapter&&skipAnchor&&!anchorMatched)throw new Error('未能确认目标章节的原检查点，已停止缓存。');
   startChapter=current.chapter||startChapter;
   if(skipAnchor&&anchorMatched){
    const moved=await stepToNextBody(current,startChapter,chaptersSeen);
    if(moved.done)return;
    current=moved.current;chaptersSeen=moved.chaptersSeen;startChapter=moved.chapter||current.chapter||startChapter;
   }
   while(pagesYielded<maxPages){
    if(signal?.aborted)throw abortError();
    verifyTarget(current);
    yield {url:current.url,text:current.text,chapter:current.chapter||'',title:current.title||'',chaptersSeen};
    pagesYielded++;
    if(pagesYielded>=maxPages)break;
    if(!current.nextFound){verifyEnd(current);break;}
    const moved=await stepToNextBody(current,startChapter,chaptersSeen);
    if(moved.done)break;
    current=moved.current;chaptersSeen=moved.chaptersSeen;startChapter=moved.chapter||current.chapter||startChapter;
   }
  }finally{if(worker)await close(worker);}
 };
}

module.exports={GB,CAP_STEPS_GB,DEFAULT_SETTINGS,PersistentAudioStore,SynthesisScheduler,BookCacheManager,createBookCrawler,validateScope,scopeLabel};
