'use strict';
const {RollingWindow,cacheKey,splitAudioText}=require('./audio-cache.cjs');const {synthesize302}=require('./cloud-speech.cjs');const {isBookURL}=require('./policy.cjs');
const cancelled=()=>new DOMException('已取消','AbortError');
const normalized=text=>text.replace(/\s+/gu,'');
class SpeechSession{
 constructor({cache,settings,player,readAhead,status=()=>{},diagnostic=()=>{},synthesize=synthesize302}){Object.assign(this,{cache,settings,player,readAhead,status,diagnostic,synthesize});this.session=null;this.background=Promise.resolve();}
 config(){const config=this.settings.public();if(config.engine==='breeze')return {...config,model:'Breeze-TTS-2-4bit',voice:'narration-seed42-v1'};if(config.engine!=='302'||!config.hasKey)throw new Error('请先在语音设置中填写 302 API Key 并选择 302。');return config;}
 cancel(){if(this.session)this.session.controller.abort();this.session=null;this.cache.cancelPending();this.player.stop();}
 async begin({url,text,rawText=text,token,continuous=false}){
  const config=this.config();
  if(typeof rawText!=='string'||!rawText.trim()||rawText.length>50000)throw new Error('原始书页文字无效。');
  if(!isBookURL(url)||typeof text!=='string'||!text.trim()||text.length>50000||!Number.isSafeInteger(token)||token<0)throw new Error('当前书页或朗读请求无效。');
  const book=new URL(url).pathname,signature=JSON.stringify([config.engine,config.model,config.voice]);let s=this.session;
  if(!s||!continuous||s.book!==book||s.signature!==signature){
   const differentBook=s&&s.book!==book;this.cancel();if(differentBook)await this.cache.clear();
   s={book,signature,config,controller:new AbortController(),window:new RollingWindow(),pages:new Map(),current:0,blocked:false};this.session=s;
  }
  let number=s.current+1;const expected=s.pages.get(number);
  if(continuous&&expected&&normalized(expected.rawText||expected.text)!==normalized(rawText)){
   this.cancel();s={book,signature,config,controller:new AbortController(),window:new RollingWindow(),pages:new Map(),current:0,blocked:false};this.session=s;number=1;
   this.status('后台页与当前正文不一致，已重新建立缓存窗口。');
  }
  s.current=number;s.token=token;s.url=url;s.window.enter(number);this.player.resume();
  const page=this.page(s,number,text,url,rawText);s.pages.set(number,page);
  for(const [n] of s.pages)if(n<s.window.first||n>s.window.last)s.pages.delete(n);
  await this.cache.retain([...s.pages.values()].flatMap(p=>p.identities.map(cacheKey)));
  if(this.session!==s)throw cancelled();
  // Queue the entire current page before future pages so first playback has priority.
  for(const identity of page.identities)this.ensure(s,identity,number).catch(()=>{});
  this.refill(s);return {count:page.identities.length,page:number,last:s.window.last};
 }
 page(s,number,text,url,rawText=text){return {number,text,url,rawText,identities:splitAudioText(text,s.config.engine==='breeze'?120:600).map(part=>({book:s.book,text:part,engine:s.config.engine,model:s.config.model,voice:s.config.voice}))};}
 ensure(s,identity,number){return this.cache.ensure(identity,signal=>{
  if(this.session!==s||s.controller.signal.aborted||number<s.window.first||number>s.window.last)throw cancelled();
  return this.synthesize({...identity,...(s.config.engine==='302'?{apiKey:this.settings.getKey()}:{}),signal:AbortSignal.any([signal,s.controller.signal])});
 });}
 async speak({url,token,index,rate=1}){
  const s=this.session,page=s?.pages.get(s.current);
  if(!s||s.url!==url||s.token!==token||!Number.isSafeInteger(index)||index<0||index>=page.identities.length||!Number.isFinite(rate)||rate<.5||rate>2)throw new Error('朗读作业已变化，请重新检查本页。');
  const identity=page.identities[index];await this.ensure(s,identity,s.current);
  if(this.session!==s||s.token!==token)throw cancelled();const data=await this.cache.read(identity);
  if(this.session!==s||s.token!==token)throw cancelled();
  await this.player.play(data,{rate});if(this.session!==s||s.token!==token)throw cancelled();
 }
 pause(){this.player.pause();}
 resume(){this.player.resume();}
 refill(s){
  if(!this.readAhead||s.running||s.blocked||this.session!==s||!s.window.missing([...s.pages.keys()]).length)return;
  s.running=true;const page=s.current,last=s.window.last,anchor=s.pages.get(page);
  const background=(async()=>{
   const jobs=[];
   try{
    for await(const next of this.readAhead({page,last,url:anchor.url,text:anchor.rawText||anchor.text,signal:s.controller.signal})){
     if(this.session!==s||s.controller.signal.aborted)throw cancelled();
     if(!Number.isSafeInteger(next.number)||next.number<=page||next.number>last||typeof next.text!=='string'||!next.text.trim()||next.text.length>50000||!isBookURL(next.url)||new URL(next.url).pathname!==s.book||(next.rawText!==undefined&&(typeof next.rawText!=='string'||!next.rawText.trim()||next.rawText.length>50000)))throw new Error('后台书页不匹配。');
     if(next.number<s.window.first)continue;
     const future=this.page(s,next.number,next.text,next.url,next.rawText||next.text);s.pages.set(next.number,future);
     for(const identity of future.identities)jobs.push(this.ensure(s,identity,next.number).then(()=>{if(this.session===s)this.status(`${s.config.engine==='breeze'?'Breeze':'302'}：已准备第 ${next.number} 页音频，目标至第 ${s.window.last} 页。`);},error=>{if(error.name!=='AbortError'&&this.session===s){s.blocked=true;this.status('后续音频生成已停止：'+error.message);}}));
    }
    await Promise.all(jobs);
   }catch(error){if(error.name!=='AbortError'&&this.session===s){s.blocked=true;if(error.diagnostics)this.diagnostic(error.diagnostics);this.status('后续页预取已停止：'+error.message);}}
   finally{s.running=false;if(this.session===s&&!s.blocked&&s.window.last>last)this.refill(s);}
  })();this.background=background;
 }
 async waitForPrefetch(){let pending;do{pending=this.background;await pending;await this.cache.tail;}while(pending!==this.background);}
}
module.exports={SpeechSession};
