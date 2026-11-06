'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{setTimeout:delayTimer}=require('node:timers/promises');
const ORIGIN='https://api.breeze.blue/v1',MODEL='breeze-tts-2',DEFAULT_VOICE='voc_xeh3w54cqvnp';
function voiceID(voice){if(typeof voice!=='string'||!/^voc_[a-zA-Z0-9_-]{1,120}$/.test(voice))throw new Error('Breeze 云端音色 ID 无效。');return voice;}
function keyValid(key){if(typeof key!=='string'||!/^[\x21-\x7e]{1,512}$/.test(key))throw new Error('请填写有效的 Breeze 云端 API Key。');}
const aborted=signal=>{if(signal?.aborted)throw new DOMException('已取消','AbortError');};
async function bytes(response,limit,signal){
 if(!response.body)throw new Error('Breeze 云端响应为空。');const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){aborted(signal);const {done,value}=await reader.read();aborted(signal);if(done)break;size+=value.byteLength;if(size>limit)throw new Error('Breeze 云端响应过大，已停止接收。');chunks.push(Buffer.from(value));}return Buffer.concat(chunks,size);}catch(error){await reader.cancel().catch(()=>{});aborted(signal);if(error.message.includes('过大'))throw error;throw new Error('Breeze 云端音频接收未完成。');}
}
function connection({apiKey,signal,fetchImpl}){
 keyValid(apiKey);aborted(signal);const timeout=AbortSignal.timeout(120000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
 return {combined,async request(route,init={}){aborted(combined);let response;try{response=await fetchImpl(ORIGIN+route,{...init,method:init.method||'GET',redirect:'error',signal:combined,headers:{'xi-api-key':apiKey,...init.headers}});}catch{aborted(signal);throw new Error(timeout.aborted?'Breeze 云端请求超时。':'Breeze 云端网络请求失败，请检查连接。');}aborted(combined);if(!response.ok){await response.body?.cancel().catch(()=>{});throw new Error([401,403].includes(response.status)?'Breeze 云端密钥无效或没有音色权限。':[402,429].includes(response.status)?'Breeze 云端余额、额度不足或请求受限。':`Breeze 云端请求失败（HTTP ${response.status}）。`);}return response;}};
}
async function json(response,signal){try{return JSON.parse((await bytes(response,32768,signal)).toString('utf8'));}catch(error){if(error.name==='AbortError'||error.message.includes('过大'))throw error;throw new Error('Breeze 云端返回格式无效。');}}
async function synthesizeBreezeAPI({text,apiKey,voice,signal,fetchImpl=fetch,maxBytes=8*1024*1024,delay=signal=>delayTimer(1000,null,{signal})}){
 voiceID(voice);if(typeof text!=='string'||!text.trim()||[...text].length>600)throw new Error('待朗读文字为空或超过单段上限。');
 const {request,combined}=connection({apiKey,signal,fetchImpl});let response=await request(`/text-to-speech/${voice}?output_format=mp3&delivery=sync`,{method:'POST',headers:{'Content-Type':'application/json',Accept:'audio/mpeg'},body:JSON.stringify({text,model_id:MODEL})});
 if(response.status===202){
  const accepted=await json(response,combined),job=accepted.generation_job_id;if(typeof job!=='string'||!/^job_[a-zA-Z0-9_-]{1,120}$/.test(job))throw new Error('Breeze 云端生成任务无效。');
  let complete=false;for(let n=0;n<120;n++){await delay(combined);aborted(combined);const state=await json(await request('/generation-jobs/'+job),combined);if(state.generation_job_id!==job)throw new Error('Breeze 云端生成任务不匹配。');if(['completed','succeeded','ready'].includes(state.status)){complete=true;break;}if(!['queued','pending','running','processing'].includes(state.status))throw new Error('Breeze 云端生成任务未完成，请检查账户后重试。');}
  if(!complete)throw new Error('Breeze 云端生成超时，请稍后查询原任务。');response=await request('/generation-jobs/'+job+'/audio');
 }
 if(!/^(audio\/|application\/octet-stream)/i.test(response.headers.get('content-type')||'')){await response.body?.cancel().catch(()=>{});throw new Error('Breeze 云端未返回可播放的音频。');}
 const data=await bytes(response,maxBytes,combined);if(data.length<12||!(data.subarray(0,3).toString()==='ID3'||data[0]===255&&(data[1]&224)===224))throw new Error('Breeze 云端音频格式无效。');return data;
}
async function checkBreezeAPI({apiKey,voice,signal,fetchImpl=fetch}){voiceID(voice);const {request,combined}=connection({apiKey,signal,fetchImpl}),value=await json(await request('/voices/'+voice),combined);if(value.voice_id!==voice)throw new Error('Breeze 云端未找到指定音色。');return {voice,name:typeof value.name==='string'?value.name.slice(0,100):voice};}
class BreezeAPISettings{
 constructor({file,secure,env=process.env}){Object.assign(this,{file,secure,env,voice:DEFAULT_VOICE,encrypted:''});try{const data=JSON.parse(fs.readFileSync(file,'utf8'));if(typeof data.encryptedKey==='string'&&data.encryptedKey.length<4096)this.encrypted=data.encryptedKey;this.voice=voiceID(data.voice);}catch{}}
 getKey(){if(this.encrypted&&this.secure.isEncryptionAvailable())try{return this.secure.decryptString(Buffer.from(this.encrypted,'base64'));}catch{}return this.env.BREEZE_API_KEY||'';}
 public(){return {model:MODEL,voice:this.voice,hasKey:Boolean(this.getKey()),keyFromEnvironment:!this.encrypted&&Boolean(this.env.BREEZE_API_KEY)};}
 async save({voice=this.voice,apiKey}={}){voiceID(voice);let encrypted=this.encrypted;if(apiKey){keyValid(apiKey);if(!this.secure.isEncryptionAvailable())throw new Error('本机安全加密不可用，不能保存 Breeze 云端密钥。');encrypted=this.secure.encryptString(apiKey).toString('base64');}await this.persist(voice,encrypted);return this.public();}
 async clearKey(){await this.persist(this.voice,'');return this.public();}
 async persist(voice,encrypted){await fs.promises.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});const temp=this.file+'.'+randomUUID()+'.tmp';try{await fs.promises.writeFile(temp,JSON.stringify({voice,encryptedKey:encrypted}),{mode:0o600});await fs.promises.rename(temp,this.file);this.voice=voice;this.encrypted=encrypted;}finally{await fs.promises.rm(temp,{force:true});}}
}
module.exports={BreezeAPISettings,synthesizeBreezeAPI,checkBreezeAPI,voiceID};
