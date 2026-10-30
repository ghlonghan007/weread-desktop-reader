'use strict';
const fs=require('node:fs/promises');const path=require('node:path');const {createHash,randomUUID}=require('node:crypto');
const abortError=()=>new DOMException('已取消','AbortError');
function cacheKey({book,text,model,voice}){return createHash('sha256').update(JSON.stringify(['302-v1-mp3',book,text,model,voice])).digest('hex');}
function splitAudioText(text){
 const lines=String(text).split(/\n+/u).map(x=>x.trim()).filter(Boolean),parts=[];let current='';
 for(const line of lines)for(const sentence of line.match(/[^。！？!?]+[。！？!?]*|[。！？!?]+/gu)||[]){
  for(let chars=[...sentence];chars.length;){const piece=chars.splice(0,600).join('');if([...current,...piece].length>600){parts.push(current);current='';}current+=piece;}
 }
 if(current)parts.push(current);return parts.filter(Boolean);
}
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
 constructor({dir,maxBytes=256*1024*1024}){this.dir=dir;this.maxBytes=maxBytes;this.entries=new Map();this.jobs=new Map();this.tail=Promise.resolve();this.epoch=0;this.controller=new AbortController();}
 async has(identity){return this.entries.has(cacheKey(identity));}
 async read(identity){const file=this.entries.get(cacheKey(identity))?.file;if(!file)throw new Error('音频尚未准备好。');return fs.readFile(file);}
 ensure(identity,generate){
  const key=cacheKey(identity),entry=this.entries.get(key);if(entry)return Promise.resolve(entry.file);if(this.jobs.has(key))return this.jobs.get(key);
  const epoch=this.epoch,signal=this.controller.signal;
  const job=this.tail.then(async()=>{
   if(epoch!==this.epoch||signal.aborted)throw abortError();
   const data=await generate(signal);if(epoch!==this.epoch||signal.aborted)throw abortError();
   if(!Buffer.isBuffer(data)||!data.length)throw new Error('音频未完成。');
   const used=[...this.entries.values()].reduce((sum,item)=>sum+item.bytes,0);if(used+data.length>this.maxBytes)throw new Error('缓存空间已满，已暂停生成后续音频。');
   await fs.mkdir(this.dir,{recursive:true,mode:0o700});
   const file=path.join(this.dir,key+'.mp3'),temp=file+'.'+randomUUID()+'.tmp';
   try{
    await fs.writeFile(temp,data,{mode:0o600});if(epoch!==this.epoch||signal.aborted)throw abortError();
    await fs.rename(temp,file);if(epoch!==this.epoch||signal.aborted){await fs.rm(file,{force:true});throw abortError();}
    this.entries.set(key,{file,bytes:data.length});return file;
   }finally{await fs.rm(temp,{force:true});}
  });
  this.jobs.set(key,job);this.tail=job.catch(()=>{});
  job.then(()=>{if(this.jobs.get(key)===job)this.jobs.delete(key);},()=>{if(this.jobs.get(key)===job)this.jobs.delete(key);});return job;
 }
 async retain(keys){const keep=new Set(keys);for(const [key,entry] of this.entries)if(!keep.has(key)){this.entries.delete(key);await fs.rm(entry.file,{force:true});}}
 async clear(){
  this.epoch++;this.controller.abort();this.controller=new AbortController();this.jobs.clear();this.entries.clear();
  await fs.rm(this.dir,{recursive:true,force:true});await fs.mkdir(this.dir,{recursive:true,mode:0o700});
 }
}
module.exports={RollingWindow,AudioCache,cacheKey,splitAudioText};
