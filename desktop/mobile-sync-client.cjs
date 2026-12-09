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
  this.auto=false;
  this.library=false;
  try{
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));
   this.origin=syncOrigin(saved.origin);
   this.auto=saved.auto===true;
   this.library=saved.library===true;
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
 autoConnection(){
  const key=this.auto&&this.key();
  return key?{origin:this.origin,key}:null;
 }
 async save(value,key='',{auto=this.auto&&syncOrigin(value)===this.origin,library=auto&&this.library}={}){
  const resolved=this.resolve(value,key);
  const encrypted=this.secure?.isEncryptionAvailable()?this.secure.encryptString(resolved.key).toString('base64'):'';
  if(auto&&!encrypted)throw new Error('需要系统加密存储才能启用自动同步。');
  await this.write(resolved.origin,encrypted,auto,library);
 }
 async disableAuto(){
  if(this.auto)await this.write(this.origin,this.encrypted,false,this.library);
 }
 async write(origin,encrypted,auto,library){
  const temp=this.file+'.'+randomUUID()+'.tmp';
  try{
   await fsp.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
   await fsp.writeFile(temp,JSON.stringify({origin,encrypted,auto,library}),{mode:0o600});
   await fsp.rename(temp,this.file);
   this.origin=origin;
   this.encrypted=encrypted;
   this.auto=auto;
   this.library=library===true;
  }finally{await fsp.rm(temp,{force:true});}
 }
}

function mobileBookID(book){return createHash('sha256').update(book).digest('hex');}

async function audioHash(file,signal){
 const hash=createHash('sha256');
 for await(const bytes of fs.createReadStream(file,{signal}))hash.update(bytes);
 return hash.digest('hex');
}

async function publishMobileBook({origin,key,book,manifest,resolveAudio,handoff=false,sourceFingerprint,signal,knownAudio,onProgress=()=>{},fetchImpl=fetch}){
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
  throw Object.assign(new Error(`同步服务未接受内容（HTTP ${response.status}）。`),{status:response.status});
 }
 if(sourceFingerprint){
  const check=await request('/manifest',{method:'HEAD'});
  if(check.status!==404&&!check.ok)rejectStatus(check);
  if(check.ok&&check.headers.get('x-weread-snapshot')===sourceFingerprint)return {unchanged:true};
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
    const check=knownAudio?.has(digest)?{ok:true,status:200}:await request(resource,{method:'HEAD'});
    if(check.status===404){
     const response=await request(resource,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(stat.size)},body:fs.createReadStream(entry.file)});
     if(!response.ok)rejectStatus(response);
     await response.body?.cancel();
    }else if(!check.ok)rejectStatus(check);
    uploaded.set(digest,entry.ext);
    knownAudio?.add(digest);
   }
   segments.push({id,text,duration,ready:true,audioKey:digest,ext:uploaded.get(digest)});
   onProgress(++completed);
  }
  pages.push({id:page.id,chapter:page.chapter,...(page.bookPage?{bookPage:page.bookPage}:{}),segments});
 }
 const response=await request('/manifest',{
  method:'PUT',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({title:manifest.title,...(manifest.author?{author:manifest.author}:{}),pages,start:manifest.start,handoff:handoff===true,...(sourceFingerprint?{sourceFingerprint}:{})})
 });
 if(!response.ok){
  if(response.status===422)knownAudio?.clear();
  rejectStatus(response);
 }
 const result=await response.json().catch(()=>null);
 if(result?.ok!==true||typeof result.key!=='string'||!new RegExp('^'+book+'\\.[A-Za-z0-9_-]{43}$','u').test(result.key))throw new Error('同步服务返回的手机地址无效。');
 return {url:origin+'/#key='+result.key};
}

async function verifyMobileAutoSync({origin,key,fetchImpl=fetch}){
 let response;
 try{
  response=await fetchImpl(origin+'/api/sync/check',{
   headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(10000)
  });
 }catch{throw new Error('无法连接同步服务。请检查地址和网络后重试。');}
 if(response.status===401)throw new Error('同步密钥无效。');
 const data=response.ok?await response.json().catch(()=>null):null;
 if(typeof data?.autoSync!=='boolean')throw new Error('请更新同步服务器后重试。');
 return {library:data.autoSync};
}

async function syncedMobileBookLink({origin,key,book,fetchImpl=fetch}){
 const response=await fetchImpl(origin+'/api/sync/books/'+book+'/manifest',{
  headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(10000)
 });
 if(response.status===404)throw new Error('这本书还在等待同步，首批缓存上传后会生成地址。');
 const result=response.ok?await response.json().catch(()=>null):null;
 if(result?.ok!==true||typeof result.key!=='string'||!new RegExp('^'+book+'\\.[A-Za-z0-9_-]{43}$','u').test(result.key))throw new Error('暂时无法获取手机续读地址。');
 return origin+'/#key='+result.key;
}
module.exports={syncedMobileBookLink,verifyMobileAutoSync,MobileSyncSettings,mobileBookID,publishMobileBook,syncOrigin};
