'use strict';
const fs=require('node:fs');
const fsp=fs.promises;
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');

function syncOrigin(value){
 if(typeof value!=='string'||value.length>1024)throw new Error('请填写同步服务地址。');
 let url;
 try{url=new URL(value.trim());}catch{throw new Error('同步服务地址无效。');}
 const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 if(url.protocol!=='https:'&&!(loopback&&url.protocol==='http:'))throw new Error('同步服务必须使用 HTTPS，本机测试可用 HTTP。');
 if(url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('请填写同步服务的根地址。');
 return url.origin;
}

function validAdminKey(key){return typeof key==='string'&&/^[A-Za-z0-9_.~-]{24,512}$/u.test(key);}

class MobileSyncSettings{
 constructor({file,secure}){
  this.file=file;
  this.secure=secure;
  this.origin='';
  this.encrypted='';
  try{
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));
   this.origin=syncOrigin(saved.origin);
   if(typeof saved.encrypted==='string'&&saved.encrypted.length<4096)this.encrypted=saved.encrypted;
  }catch{}
 }
 key(){
  try{
   if(this.encrypted&&this.secure?.isEncryptionAvailable()){
    const key=this.secure.decryptString(Buffer.from(this.encrypted,'base64'));
    if(validAdminKey(key))return key;
   }
  }catch{}
  return '';
 }
 public(){return {origin:this.origin,hasKey:Boolean(this.key())};}
 resolve(value,key=''){
  const origin=syncOrigin(value);
  const selected=key||(origin===this.origin?this.key():'');
  if(!validAdminKey(selected))throw new Error('请填写此服务的同步密钥。');
  return {origin,key:selected};
 }
 async save(value,key=''){
  const resolved=this.resolve(value,key);
  const encrypted=this.secure?.isEncryptionAvailable()?this.secure.encryptString(resolved.key).toString('base64'):'';
  const temp=this.file+'.'+randomUUID()+'.tmp';
  try{
   await fsp.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
   await fsp.writeFile(temp,JSON.stringify({origin:resolved.origin,encrypted}),{mode:0o600});
   await fsp.rename(temp,this.file);
   this.origin=resolved.origin;
   this.encrypted=encrypted;
  }finally{await fsp.rm(temp,{force:true});}
 }
}

function mobileBookID(book){return createHash('sha256').update(book).digest('hex');}

async function audioHash(file,signal){
 const hash=createHash('sha256');
 for await(const bytes of fs.createReadStream(file,{signal}))hash.update(bytes);
 return hash.digest('hex');
}

async function publishMobileBook({origin,key,book,manifest,resolveAudio,handoff=false,signal,onProgress=()=>{},fetchImpl=fetch}){
 origin=syncOrigin(origin);
 if(!validAdminKey(key)||!/^[a-f0-9]{64}$/u.test(book))throw new Error('手机同步配置无效。');
 const prefix=origin+'/api/sync/books/'+book;
 async function request(resource,{headers,method,body}){
  try{
   const timeout=AbortSignal.timeout(resource==='/manifest'?630_000:90_000);
   return await fetchImpl(prefix+resource,{
    method,headers:{Authorization:'Bearer '+key,...headers},body,redirect:'error',
    ...(body instanceof fs.ReadStream?{duplex:'half'}:{}),
    signal:signal?AbortSignal.any([signal,timeout]):timeout
   });
  }catch{
   if(signal?.aborted)throw new Error('手机同步已取消。');
   throw new Error('无法连接同步服务。请检查地址和网络后重试。');
  }
 }
 function rejectStatus(response){
  if(response.status===401||response.status===403)throw new Error('同步密钥无效。');
  if(response.status===413)throw new Error('内容超过同步服务的容量限制。');
  throw new Error(`同步服务未接受内容（HTTP ${response.status}）。`);
 }
 const uploaded=new Map(),paths=new Map(),pages=[];
 let completed=0;
 for(const [pageIndex,page] of manifest.pages.entries()){
  const segments=[];
  for(const [segmentIndex,segment] of page.segments.entries()){
   const {id,text,duration}=segment;
   const entry=segment.ready?resolveAudio(pageIndex,segmentIndex):null;
   if(!entry||!['.mp3','.wav'].includes(entry.ext)){
    segments.push({id,text,duration:null,ready:false});
    continue;
   }
   const stat=await fsp.stat(entry.file).catch(()=>null);
   if(!stat?.isFile()||stat.size<=0)throw new Error('缓存音频已变化。请重新同步。');
   let digest=paths.get(entry.file);
   if(!digest){
    digest=await audioHash(entry.file,signal);
    paths.set(entry.file,digest);
   }
   if(!uploaded.has(digest)){
    const resource='/audio/'+digest;
    const check=await request(resource,{method:'HEAD'});
    if(check.status===404){
     const response=await request(resource,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(stat.size)},body:fs.createReadStream(entry.file)});
     if(!response.ok)rejectStatus(response);
     await response.body?.cancel();
    }else if(!check.ok)rejectStatus(check);
    uploaded.set(digest,entry.ext);
   }
   segments.push({id,text,duration,ready:true,audioKey:digest,ext:uploaded.get(digest)});
   onProgress(++completed);
  }
  pages.push({id:page.id,chapter:page.chapter,segments});
 }
 const response=await request('/manifest',{
  method:'PUT',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({title:manifest.title,pages,start:manifest.start,handoff:handoff===true})
 });
 if(!response.ok)rejectStatus(response);
 const result=await response.json().catch(()=>null);
 if(result?.ok!==true||typeof result.key!=='string'||!new RegExp('^'+book+'\\.[A-Za-z0-9_-]{43}$','u').test(result.key))throw new Error('同步服务返回的手机地址无效。');
 return {url:origin+'/#key='+result.key};
}

module.exports={MobileSyncSettings,mobileBookID,publishMobileBook,syncOrigin};
