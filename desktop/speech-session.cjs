'use strict';
const {RollingWindow,cacheKey,splitAudioText}=require('./audio-cache.cjs');const {synthesize302}=require('./cloud-speech.cjs');const {isBookURL,bookIdentity}=require('./policy.cjs');const {samePageText}=require('../extension/core.js');
const cancelled=()=>new DOMException('已取消','AbortError');
const {randomUUID}=require('node:crypto');const {pageTime,locateTime,validDuration}=require('./audio-timeline.cjs');
const {getVoice}=require('./breeze-voices.cjs');
class SpeechSession{
 constructor({cache,settings,player,readAhead,status=()=>{},diagnostic=()=>{},onProgress=()=>{},onTimeline=()=>{},onLyrics=()=>{},breezeVoice=()=>getVoice(),synthesize=synthesize302}){Object.assign(this,{cache,settings,player,readAhead,status,diagnostic,onProgress,onTimeline,onLyrics,breezeVoice,synthesize});this.session=null;this.background=Promise.resolve();this.prepared=null;}
 config(){const config=this.settings.public();if(config.engine==='breeze'){const voice=this.breezeVoice();return {...config,model:'Breeze-TTS-2-4bit',voice:voice.cacheVoice,voiceName:voice.name};}if(!['302','breeze-api','meoo'].includes(config.engine)||!config.hasKey)throw new Error(config.engine==='breeze-api'?'请先在语音设置中填写 Breeze 云端 API Key。':config.engine==='meoo'?'请先在语音设置中填写 Meoo Cookie。':'请先在语音设置中填写 302 API Key 并选择 302。');return config;}
 signature(config){return JSON.stringify([config.engine,config.model,config.voice]);}
 cancel({forget=false}={}){const s=this.session;if(s){this.prepared=forget?null:{book:s.book,signature:s.signature,pages:[...s.pages.values()].slice(-10)};s.controller.abort();}if(forget)this.prepared=null;this.session=null;this.cache.cancelPending();this.player.stop();this.notify();}
 progress(){const s=this.session;if(!s)return {retainedSegments:this.cache.entries.size,current:0,last:0,knownPages:0,readyPages:[],readySegments:0,totalSegments:0,waiting:false,blocked:false};const pages=[...s.pages.values()].filter(p=>p.number>=s.current&&p.number<=s.window.last);const identities=pages.flatMap(p=>p.identities);return {readySegments:identities.filter(i=>this.cache.entries.has(cacheKey(i))).length,totalSegments:identities.length,current:s.current,last:s.window.last,knownPages:pages.length,readyPages:pages.filter(p=>p.identities.every(i=>this.cache.entries.has(cacheKey(i)))).map(p=>p.number),waiting:s.waiting===true,blocked:s.blocked,error:s.error||'',generatedSegments:s.generated,duplicateGenerations:s.duplicateGenerations||0,windowHistory:s.windowHistory||[],recentPlaybacks:s.recentPlaybacks||[],lastPlayback:s.lastPlayback||null};}
 notify(){this.onProgress(this.progress());this.notifyTimeline();}
 notifyTimeline(){this.onTimeline(this.timeline());const lyrics=this.lyrics(),signature=JSON.stringify(lyrics);if(signature!==this.lastLyrics){this.lastLyrics=signature;this.onLyrics(lyrics);}}
 durations(){const s=this.session,page=s?.pages.get(s.current);return page?page.identities.map(i=>this.cache.entries.get(cacheKey(i))?.duration||null):[];}
 timeline(){const s=this.session,p=s?.playback;if(!p)return null;const times=pageTime(this.durations(),p.index,p.time);return {id:p.id,page:s.current,index:p.index,...times,active:p.active,paused:this.player.paused===true,canSeek:p.active&&!s.waiting&&!s.navigation&&times.available>0};}
 audioProgress({meta,time,duration}){const s=this.session,p=s?.playback;if(!p||meta?.pageId!==p.id||meta.attempt!==s.playAttempt||meta.index!==p.index||!validDuration(duration)||!Number.isFinite(time)||time<0||time>duration)return;const identity=s.pages.get(s.current)?.identities[p.index],entry=identity&&this.cache.entries.get(cacheKey(identity));if(entry)entry.duration=duration;p.time=time;this.notifyTimeline();}
 lyrics(){
  const s=this.session,p=s?.playback,page=s?.pages.get(s.current);if(!p||!page)return null;
  let start=0;
  const cues=page.identities.map((identity,index)=>{
   const entry=this.cache.entries.get(cacheKey(identity)),duration=validDuration(entry?.duration)?entry.duration:null;
   const cue={index,text:identity.text,start,duration,ready:Boolean(entry)};
   start=start!==null&&duration!==null?start+duration:null;return cue;
  });
  return {id:p.id,page:s.current,index:p.index,active:p.active,paused:this.player.paused===true,canSelect:p.active&&!s.waiting&&!s.navigation,cues};
 }
 seekTarget(request={}){
  const {id,seconds}=request,s=this.session,p=s?.playback;
  if(!p||p.id!==id||!p.active||s.waiting||s.navigation)throw new Error('本页播放已变化，无法跳转。');
  if(Object.hasOwn(request,'index')){
   const index=request.index,page=s.pages.get(s.current);
   if(Object.hasOwn(request,'seconds')||!Number.isSafeInteger(index)||index<0||index>=page.identities.length)throw new Error('正文段落位置无效。');
   return {index,offset:0};
  }
  return locateTime(this.durations(),seconds);
 }
 seek(request){const s=this.checked(request),target=this.seekTarget(request);this.cache.prioritize(s.pages.get(s.current).identities[target.index]);s.playAttempt++;this.player.interrupt();Object.assign(s.playback,{index:target.index,time:target.offset});this.notifyTimeline();return target;}
 cachedPage({url,text}){
  if(!isBookURL(url)||typeof text!=='string'||!text.trim()||text.length>50000)return {matched:false};
  const config=this.config(),signature=this.signature(config),book=bookIdentity(url),sources=[this.session,this.prepared].filter(x=>x&&x.book===book&&x.signature===signature);
  for(const source of sources){const pages=source.pages instanceof Map?[...source.pages.values()]:source.pages;const found=pages.find(p=>samePageText(p.rawText||p.text,text));if(found)return {matched:true,text:found.text,rawText:found.rawText||found.text,agent:found.agent===true,fallback:found.fallback===true};}
  const persisted=this.cache.persistentStore?.findPage({url,text});
  if(persisted)return {matched:true,text:persisted.text,rawText:persisted.rawText||persisted.text,agent:persisted.agent===true,fallback:persisted.fallback===true};
  return {matched:false};
 }
 peekNext({url,text}){const s=this.session;if(!s||!isBookURL(url)||bookIdentity(url)!==s.book||typeof text!=='string'||text.length>50000)return {matched:false};const found=s.pages.get(s.current+1);return found&&samePageText(found.rawText||found.text,text)?{known:true,matched:true,text:found.text,agent:found.agent===true,fallback:found.fallback===true}: {known:Boolean(found),matched:false};}
 async begin({url,text,rawText=text,token,continuous=false,prebuffer=false,agent=false,fallback=false}){
  const config=this.config();
  if(typeof rawText!=='string'||!rawText.trim()||rawText.length>50000)throw new Error('原始书页文字无效。');
  if(!isBookURL(url)||typeof text!=='string'||!text.trim()||text.length>50000||!Number.isSafeInteger(token)||token<0)throw new Error('当前书页或朗读请求无效。');
  const book=bookIdentity(url),signature=this.signature(config);let s=this.session,number=s?.current+1,expected=continuous&&s?.pages.get(number);
  if(!s||!continuous||s.book!==book||s.signature!==signature||(expected&&!samePageText(expected.rawText||expected.text,rawText))){
   const differentBook=s&&s.book!==book;this.cancel();if(differentBook)await this.cache.clear();
   s={book,signature,config,controller:new AbortController(),window:new RollingWindow(),pages:new Map(),current:0,blocked:false,generated:0,generatedKeys:new Set(),windowHistory:[],recentPlaybacks:[],failures:new Map()};this.session=s;number=1;expected=null;
   const saved=this.prepared;if(saved?.book===book&&saved.signature===signature){const found=saved.pages.find(p=>samePageText(p.rawText||p.text,rawText));if(found)for(const p of saved.pages)if(p.number>=found.number&&p.number<=found.number+5)s.pages.set(p.number-found.number+1,{...p,number:p.number-found.number+1});expected=s.pages.get(1);}
  }
  s.current=number;s.token=token;s.url=url;s.navigation=null;s.playAttempt=(s.playAttempt||0)+1;s.playback={id:randomUUID(),index:0,time:0,active:false};s.window.enter(number);s.windowHistory.push({page:number,last:s.window.last});s.windowHistory=s.windowHistory.slice(-20);this.player.resume();
  const page=expected?{...expected,number,url,rawText}:{...this.page(s,number,text,url,rawText),agent:agent===true,fallback:fallback===true};s.pages.set(number,page);s.waiting=prebuffer===true&&!continuous&&!page.identities.every(identity=>this.cache.entries.has(cacheKey(identity)));
  for(const [n] of s.pages)if(n<s.window.first||n>s.window.last)s.pages.delete(n);
  await this.cache.retain([...s.pages.values()].flatMap(p=>p.identities.map(cacheKey)));
  if(this.session!==s)throw cancelled();
  for(const prepared of [...s.pages.values()].filter(p=>p.number>=number).sort((a,b)=>a.number-b.number))for(const identity of prepared.identities)this.ensure(s,identity,prepared.number).catch(()=>{});
  if(s.running&&s.current>s.scanFurthest){s.scanRestart=true;s.scanController?.abort();}if(continuous&&s.blocked&&s.scanRetryPage!==s.current){s.scanRetryPage=s.current;s.blocked=false;s.error='';}this.notify();this.refill(s);return {count:page.identities.length,page:number,last:s.window.last,text:page.text,buffering:s.waiting};
 }
 page(s,number,text,url,rawText=text){return {number,text,url,rawText,identities:splitAudioText(text,s.config.engine==='breeze'?120:600).map(part=>({book:s.book,text:part,engine:s.config.engine,model:s.config.model,voice:s.config.voice}))};}
 ensure(s,identity,number){const key=cacheKey(identity);if(s.failures.has(key))return Promise.reject(s.failures.get(key));const job=this.cache.ensure(identity,signal=>{
  if(this.session!==s||s.controller.signal.aborted||number<s.window.first||number>s.window.last)throw cancelled();if(s.generationError)throw s.generationError;if(s.generatedKeys.has(key))s.duplicateGenerations=(s.duplicateGenerations||0)+1;s.generatedKeys.add(key);if(s.generatedKeys.size>4096)s.generatedKeys.delete(s.generatedKeys.values().next().value);s.generated++;this.notify();
  return this.synthesize({...identity,...(['302','breeze-api','meoo'].includes(s.config.engine)?{apiKey:this.settings.getKey()}:{}),signal:AbortSignal.any([signal,s.controller.signal])});
 });job.then(()=>{if(this.session===s)this.notify();},error=>{if(error.name!=='AbortError'&&this.session===s){s.failures.set(key,error);s.generationError=error;this.notify();}});return job;}
 checked({url,token}){const s=this.session;if(!s||s.url!==url||s.token!==token)throw new Error('朗读作业已变化。');return s;}
 authorizeNavigation(request){const s=this.checked(request);if(request.auto!==true)throw new Error('自动翻页授权无效。');s.navigation={auto:true,prebuffer:request.prebuffer!==false,expiresAt:Date.now()+30000};}
 continuationFor(url){const s=this.session;return s?.navigation&&s.navigation.expiresAt>Date.now()&&isBookURL(url)&&bookIdentity(url)===s.book?{auto:true,prebuffer:s.navigation.prebuffer}:null;}
 async waitBuffer(request){const s=this.checked(request);if(!s.waiting)return;let abort,release;try{await Promise.race([this.waitForPrefetch(),new Promise((resolve,reject)=>{release=()=>resolve();abort=()=>reject(cancelled());s.releaseBuffer=release;s.controller.signal.addEventListener('abort',abort,{once:true});if(s.controller.signal.aborted)abort();})]);if(this.session!==s)throw cancelled();const current=s.pages.get(s.current);for(const i of current.identities)if(s.failures.has(cacheKey(i)))throw s.failures.get(cacheKey(i));}finally{s.controller.signal.removeEventListener('abort',abort);if(s.releaseBuffer===release)s.releaseBuffer=null;if(this.session===s){s.waiting=false;this.notify();}}}
 playNow(request){const s=this.checked(request);s.waiting=false;s.releaseBuffer?.();this.notify();}
 async speak({url,token,index,rate=1,offset=0}){
  const s=this.session,page=s?.pages.get(s.current);
  if(!s||s.url!==url||s.token!==token||!Number.isSafeInteger(index)||index<0||index>=page.identities.length||!Number.isFinite(rate)||rate<.5||rate>2||!Number.isFinite(offset)||offset<0||offset>3600)throw new Error('朗读作业已变化，请重新检查本页。');
  if(offset>0){const duration=this.cache.entries.get(cacheKey(page.identities[index]))?.duration;if(!validDuration(duration)||offset>=duration)throw new Error('该位置的音频尚未缓存。');}
  const attempt=++s.playAttempt,playback=s.playback;Object.assign(playback,{index,time:offset,active:true});this.notifyTimeline();
  const identity=page.identities[index],hit=this.cache.entries.has(cacheKey(identity)),started=Date.now();await this.ensure(s,identity,s.current);
  if(this.session!==s||s.token!==token||attempt!==s.playAttempt)throw cancelled();const data=await this.cache.read(identity);if(this.session!==s||s.token!==token||attempt!==s.playAttempt)throw cancelled();
  if(index===0){s.lastPlayback={page:s.current,hit,waitMs:Date.now()-started,turnGapMs:s.lastEndedAt?Date.now()-s.lastEndedAt:null};s.recentPlaybacks.push(s.lastPlayback);s.recentPlaybacks=s.recentPlaybacks.slice(-20);this.notify();}
  await this.player.play(data,{rate,offset,meta:{pageId:playback.id,index,attempt}});if(this.session!==s||s.token!==token||attempt!==s.playAttempt)throw cancelled();s.lastEndedAt=Date.now();playback.time=this.cache.entries.get(cacheKey(identity))?.duration||playback.time;if(index===page.identities.length-1)playback.active=false;this.notifyTimeline();
 }
 pause(){this.player.pause();this.notifyTimeline();}
 resume(){this.player.resume();this.notifyTimeline();}
 refill(s){
  if(!this.readAhead||s.running||s.blocked||this.session!==s||!s.window.missing([...s.pages.keys()]).length)return;
  let page=s.current;while(s.pages.has(page+1)&&page<s.window.last)page++;const last=s.window.last,anchor=s.pages.get(page),controller=new AbortController(),signal=AbortSignal.any([s.controller.signal,controller.signal]);s.running=true;s.scanController=controller;s.scanFurthest=page;s.scanRestart=false;
  const background=(async()=>{
   const jobs=[];
   try{
    for await(const next of this.readAhead({page,last,url:anchor.url,text:anchor.rawText||anchor.text,signal,ownerSignal:s.controller.signal})){
     if(this.session!==s||signal.aborted)throw cancelled();
     if(!Number.isSafeInteger(next.number)||next.number<=page||next.number>last||typeof next.text!=='string'||!next.text.trim()||next.text.length>50000||!isBookURL(next.url)||bookIdentity(next.url)!==s.book||(next.rawText!==undefined&&(typeof next.rawText!=='string'||!next.rawText.trim()||next.rawText.length>50000)))throw new Error('后台书页不匹配。');
     if(next.number<s.window.first)continue;const future={...this.page(s,next.number,next.text,next.url,next.rawText||next.text),agent:next.agent===true,fallback:next.fallback===true};s.pages.set(next.number,future);s.scanFurthest=next.number;this.notify();
     for(const identity of future.identities)jobs.push(this.ensure(s,identity,next.number).catch(error=>{if(error.name!=='AbortError'&&this.session===s){s.blocked=true;s.error='后续音频生成已停止：'+error.message;this.status(s.error);this.notify();}}));
    }
    await Promise.all(jobs);
   }catch(error){if(error.name!=='AbortError'&&!signal.aborted&&this.session===s){s.blocked=true;s.error='后续页预取已停止：'+error.message;if(error.diagnostics)this.diagnostic(error.diagnostics);this.status(s.error);this.notify();}}
   finally{if(this.session===s&&s.scanController===controller){s.running=false;s.scanController=null;this.notify();if(!s.blocked&&(s.scanRestart||s.window.last>last))this.refill(s);}}
  })();this.background=background;
 }
 async waitForPrefetch(){let pending;do{pending=this.background;await pending;await this.cache.tail;}while(pending!==this.background);}
}
module.exports={SpeechSession};
