'use strict';
const fs=require('node:fs/promises');const path=require('node:path');const {createHash,randomUUID}=require('node:crypto');
const abortError=()=>new DOMException('已取消','AbortError');
function cacheKey({book,text,model,voice,engine='302'}){return createHash('sha256').update(JSON.stringify(['v3-audio',engine,book,text,model,voice])).digest('hex');}
const {splitAudioText}=require('../extension/core.js');
const {audioDuration}=require('./audio-timeline.cjs');
class RollingWindow{
 constructor(){this.page=0;this.last=0;}
 enter(page){
  if(!Number.isSafeInteger(page)||page<1)throw new Error('Invalid page');
  this.page=page;if(!this.last||page>this.last||page<this.first)this.last=page+5;
  else if(page>=4&&((page-1)%3===0))this.last=page+6;
  this.first=Math.max(1,page-1);return {first:this.first,last:this.last};
 }
 missing(existing){const known=new Set(existing);return Array.from({length:Math.max(0,this.last-this.page)},(_,i)=>this.page+i+1).filter(n=>!known.has(n));}
}
class AudioCache{
 constructor({dir,maxBytes=256*1024*1024,persistentStore=null}){this.dir=dir;this.maxBytes=maxBytes;this.persistentStore=persistentStore;this.entries=new Map();this.jobs=new Map();this.queue=[];this.tail=Promise.resolve();this.epoch=0;this.controller=new AbortController();}
 async has(identity){return this.entries.has(cacheKey(identity))||Boolean(this.persistentStore?.hasAudio(identity));}
 async read(identity){const key=cacheKey(identity),entry=this.entries.get(key);if(entry?.file)return fs.readFile(entry.file);const fromStore=await this.persistentStore?.readAudio(identity);if(fromStore)return fromStore;throw new Error('音频尚未准备好。');}
 ensure(identity,generate){
  const key=cacheKey(identity),entry=this.entries.get(key);if(entry)return Promise.resolve(entry.file);
  const persisted=this.persistentStore?.getAudioMeta(identity);
  if(persisted){if((!persisted.book&&identity.book)||(identity.chapter&&!persisted.chapters?.includes(identity.chapter)))void this.persistentStore.tagAudio?.(identity).catch(()=>{});this.entries.set(key,{file:persisted.file,bytes:persisted.bytes,duration:persisted.duration,persisted:true});return Promise.resolve(persisted.file);}
  if(this.jobs.has(key))return this.jobs.get(key);
  const epoch=this.epoch,signal=this.controller.signal;
  const run=async()=>{
   if(epoch!==this.epoch||signal.aborted)throw abortError();
   const data=await generate(signal);if(epoch!==this.epoch||signal.aborted)throw abortError();
   if(!Buffer.isBuffer(data)||!data.length)throw new Error('音频未完成。');
   const duration=await audioDuration(data);if(epoch!==this.epoch||signal.aborted)throw abortError();
   const used=[...this.entries.values()].reduce((sum,item)=>sum+item.bytes,0);if(used+data.length>this.maxBytes)throw new Error('缓存空间已满，已暂停生成后续音频。');
   await fs.mkdir(this.dir,{recursive:true,mode:0o700});if(epoch!==this.epoch||signal.aborted)throw abortError();
   const extension=data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE'?'.wav':'.mp3';
   const file=path.join(this.dir,key+extension),temp=file+'.'+randomUUID()+'.tmp';
   try{
    await fs.writeFile(temp,data,{mode:0o600});if(epoch!==this.epoch||signal.aborted)throw abortError();
    await fs.rename(temp,file);if(epoch!==this.epoch||signal.aborted){await fs.rm(file,{force:true});throw abortError();}
    this.entries.set(key,{file,bytes:data.length,duration});return file;
   }finally{await fs.rm(temp,{force:true});}
  };
  let resolve,reject;const job=new Promise((yes,no)=>{resolve=yes;reject=no;});
  this.queue.push({key,run:()=>run().then(resolve,reject)});
  this.jobs.set(key,job);this.tail=this.tail.then(()=>this.queue.shift()?.run()).catch(()=>{});
  job.then(()=>{if(this.jobs.get(key)===job)this.jobs.delete(key);},()=>{if(this.jobs.get(key)===job)this.jobs.delete(key);});return job;
 }
 prioritize(identity){const key=cacheKey(identity),index=this.queue.findIndex(job=>job.key===key);if(index>0)this.queue.unshift(this.queue.splice(index,1)[0]);}
 async retain(keys){const keep=new Set(keys);for(const [key,entry] of this.entries)if(!keep.has(key)){this.entries.delete(key);if(!entry.persisted)await fs.rm(entry.file,{force:true});}}
 cancelPending(){this.epoch++;this.controller.abort();this.controller=new AbortController();this.jobs.clear();}
 async clear(){
  this.cancelPending();this.entries.clear();
  await fs.rm(this.dir,{recursive:true,force:true});await fs.mkdir(this.dir,{recursive:true,mode:0o700});
 }
}
module.exports={RollingWindow,AudioCache,cacheKey,splitAudioText};
