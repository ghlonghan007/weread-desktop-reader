'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{setTimeout:delayTimer}=require('node:timers/promises');

const ORIGIN='https://meoo.com/api/v1/ai-studio';
const DEFAULT_MODEL='qwen-audio-3.0-tts-plus';
const DEFAULT_VOICE='female-warm';

const MEOO_MODELS=Object.freeze([
 Object.freeze({
  id:'qwen-audio-3.0-tts-plus',
  label:'Qwen TTS 3.0 Plus',
  defaultVoice:'female-warm',
  voices:Object.freeze([
   Object.freeze({id:'female-warm',name:'温暖女声',description:'龙安灵心 · 知心温暖音'}),
   Object.freeze({id:'male-bright',name:'开朗男声',description:'龙安鲁风 · 明亮开朗音'})
  ])
 }),
 Object.freeze({
  id:'qwen-audio-3.0-tts-flash',
  label:'Qwen TTS 3.0 Flash',
  defaultVoice:'female-natural',
  voices:Object.freeze([
   Object.freeze({id:'female-natural',name:'自然女声',description:'龙安风悦 · 自然亲切音'}),
   Object.freeze({id:'female-proud',name:'御姐音',description:'龙安元妃 · 高傲妃子音'}),
   Object.freeze({id:'female-sweet',name:'甜美女声',description:'龙安灵希 · 可爱甜美音'}),
   Object.freeze({id:'female-lively',name:'活泼女声',description:'龙安小昕 · 亲切活泼音'}),
   Object.freeze({id:'female',name:'标准女声',description:'龙安欢'}),
   Object.freeze({id:'boy',name:'男童声',description:'龙杰力豆 · 天真男童'}),
   Object.freeze({id:'girl',name:'女童声',description:'龙泡泡 · 软糯可爱音'}),
   Object.freeze({id:'boy-playful',name:'顽皮男童',description:'龙火火 · 顽皮少年音'}),
   Object.freeze({id:'male-sichuan',name:'四川男声',description:'龙川叔 · 川普大叔音'}),
   Object.freeze({id:'english-female',name:'英文女声',description:'LoongMary · 温暖英音'}),
   Object.freeze({id:'english-male',name:'英文男声',description:'LoongJohn · 沉稳亲切美音'})
  ])
 })
]);

function publicMeooModels(){
 return MEOO_MODELS.map(m=>({id:m.id,label:m.label,defaultVoice:m.defaultVoice,voices:m.voices.map(v=>({...v}))}));
}

function meooVoiceName(model,voice){
 const m=MEOO_MODELS.find(item=>item.id===model);
 const v=m?.voices.find(item=>item.id===voice);
 return v?v.name:(typeof voice==='string'?voice:'');
}

function validateMeooConfig({model=DEFAULT_MODEL,voice=DEFAULT_VOICE}={}){
 if(typeof model!=='string'||!/^[a-zA-Z0-9_.:-]{1,120}$/.test(model)||typeof voice!=='string'||!/^[a-zA-Z0-9_.:-]{1,120}$/.test(voice)){
  throw new Error('Meoo 模型或音色 ID 无效。');
 }
 const known=MEOO_MODELS.find(item=>item.id===model);
 if(known&&!known.voices.some(v=>v.id===voice)){
  throw new Error('Meoo 模型与音色不匹配，请重新选择音色。');
 }
 return {model,voice,voiceName:meooVoiceName(model,voice)};
}

function parseCookieInput(raw){
 if(typeof raw!=='string')throw new Error('请填写有效的 Meoo Cookie。');
 let text=raw.replace(/\\\r?\n\s*/g,' ').trim();
 if(!text)throw new Error('请填写有效的 Meoo Cookie。');
 if(/^curl\b/i.test(text)||/(?:^|\s)(?:-b|--cookie|-H|--header)\s/.test(text)){
  const flagMatch=text.match(/(?:^|\s)(?:-b|--cookie)\s+(?:'([^'\r\n]+)'|"([^"\r\n]+)"|([^\s'"\r\n]+))/);
  const headerMatch=text.match(/(?:^|\s)(?:-H|--header)\s+(?:'cookie:\s*([^'\r\n]+)'|"cookie:\s*([^"\r\n]+)")/i);
  const extracted=flagMatch?.[1]||flagMatch?.[2]||flagMatch?.[3]||headerMatch?.[1]||headerMatch?.[2];
  if(!extracted)throw new Error('未能从命令中提取有效的 Meoo Cookie。');
  text=extracted.trim();
 }
 if((text.startsWith("'")&&text.endsWith("'"))||(text.startsWith('"')&&text.endsWith('"'))){
  text=text.slice(1,-1).trim();
 }
 text=text.replace(/^cookie:\s*/i,'').trim();
 if(!/^[\x20-\x7e]{1,16384}$/.test(text)||!/[a-zA-Z0-9_.-]+=/.test(text)){
  throw new Error('Meoo Cookie 格式无效，请粘贴完整 Cookie 或 curl 命令（勿包含换行或中文）。');
 }
 return text;
}

const aborted=signal=>{if(signal?.aborted)throw new DOMException('已取消','AbortError');};

async function readBytes(response,limit,signal){
 if(!response.body)throw new Error('Meoo 响应为空。');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  for(;;){
   aborted(signal);
   const {done,value}=await reader.read();
   aborted(signal);
   if(done)break;
   size+=value.byteLength;
   if(size>limit)throw new Error('Meoo 音频响应过大，已停止接收。');
   chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks,size);
 }catch(error){
  await reader.cancel().catch(()=>{});
  aborted(signal);
  if(error.message.includes('过大'))throw error;
  throw new Error('Meoo 响应接收未完成。');
 }
}

async function parseJSON(response,signal){
 const buf=await readBytes(response,262144,signal);
 try{return JSON.parse(buf.toString('utf8'));}
 catch{throw new Error('Meoo 返回格式无效。');}
}

function classifyError(status,payload){
 const code=String(payload?.errCode||payload?.error?.code||'');
 if([401,403].includes(status)||['NEED_LOGIN','UNAUTHORIZED'].includes(code)){
  return new Error('Meoo 登录已失效或未登录，请在语音设置中更新 Cookie。');
 }
 if([402,429].includes(status)||/CREDIT|QUOTA|BALANCE|LIMIT/i.test(code)){
  return new Error('Meoo 账户积分不足或请求受限，请检查账户。');
 }
 return new Error(`Meoo 请求失败${status?`（HTTP ${status}）`:''}，请稍后重试。`);
}

function createConnection({cookie,signal,fetchImpl}){
 const cleanCookie=parseCookieInput(cookie);
 aborted(signal);
 const timeout=AbortSignal.timeout(120000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
 const commonHeaders={
  Accept:'application/json, */*',
  'Accept-Language':'zh-CN,zh;q=0.9,en;q=0.8',
  'bx-v':'2.5.37',
  'Cache-Control':'no-cache',
  Pragma:'no-cache',
  Origin:'https://meoo.com',
  Referer:'https://meoo.com/assets?tab=generated',
  'User-Agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  Cookie:cleanCookie
 };
 return {
  combined,
  timeout,
  async requestJSON(route,init={}){
   aborted(combined);
   let response;
   try{
    // credentials:'omit' prevents Electron net.fetch's session CookieStore from overwriting our manual Cookie header with __meoo_visit_id__.
    response=await fetchImpl(ORIGIN+route,{
     ...init,
     method:init.method||'GET',
     credentials:'omit',
     redirect:'error',
     signal:combined,
     headers:{...commonHeaders,...init.headers}
    });
   }catch(err){
    if(err?.name==='AbortError')aborted(signal);
    aborted(signal);
    throw new Error(timeout.aborted?'Meoo 请求超时，可稍后重试。':'Meoo 网络请求失败，请检查连接。');
   }
   aborted(combined);
   if(!response.ok){
    let payload=null;
    try{payload=await parseJSON(response,combined);}catch{await response.body?.cancel().catch(()=>{});}
    aborted(signal);
    throw classifyError(response.status,payload);
   }
   const payload=await parseJSON(response,combined);
   if(payload?.success===false)throw classifyError(response.status,payload);
   return payload;
  }
 };
}

function validateAudioURL(raw){
 if(typeof raw!=='string'||!raw)throw new Error('Meoo 未返回音频下载地址。');
 let url;
 try{url=new URL(raw);}catch{throw new Error('Meoo 音频下载地址无效。');}
 const host=url.hostname.toLowerCase();
 const allowed=host==='g.cdn.meoo.host'||host.endsWith('.meoo.host')||host==='meoo.com'||host.endsWith('.meoo.com');
 if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed){
  throw new Error('Meoo 音频下载地址不在受信任的官方范围内。');
 }
 return url.href;
}

function validAudioBuffer(data){
 if(data.length>=12&&(data.subarray(0,3).toString()==='ID3'||(data[0]===0xff&&(data[1]&0xe0)===0xe0)))return true;
 if(data.length>44&&data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE')return true;
 return false;
}

async function synthesizeMeoo({text,cookie,model=DEFAULT_MODEL,voice=DEFAULT_VOICE,signal,fetchImpl=fetch,maxBytes=8*1024*1024,delay=s=>delayTimer(800,null,{signal:s})}){
 validateMeooConfig({model,voice});
 if(typeof text!=='string'||!text.trim()||[...text].length>600){
  throw new Error('待朗读文字为空或超过单段上限。');
 }
 const {requestJSON,combined,timeout}=createConnection({cookie,signal,fetchImpl});
 const created=await requestJSON('/tasks',{
  method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify({
   kind:'speech',
   mode:'audio-speech',
   model,
   texts:{text},
   params:{voice,format:'mp3'},
   media:[]
  })
 });
 let task=created?.data;
 const id=task?.id!==undefined?String(task.id):'';
 if(!/^[a-zA-Z0-9_-]{1,120}$/.test(id))throw new Error('Meoo 生成任务 ID 无效。');

 if(task.status!=='succeeded'){
  let done=false;
  for(let attempt=0;attempt<120;attempt++){
   await delay(combined);
   aborted(combined);
   const polled=await requestJSON('/tasks/'+encodeURIComponent(id));
   const next=polled?.data;
   if(!next||String(next.id)!==id)throw new Error('Meoo 生成任务状态不匹配。');
   if(next.status==='succeeded'){task=next;done=true;break;}
   if(!['pending','queued','running','processing'].includes(next.status)){
    throw new Error('Meoo 语音生成失败，请检查音色或账户额度后重试。');
   }
  }
  if(!done)throw new Error('Meoo 语音生成超时，请稍后重试。');
 }

 const audioHref=validateAudioURL(Array.isArray(task?.resultUrls)?task.resultUrls[0]:'');
 // Never forward session cookies to the audio CDN.
 let download;
 try{
  download=await fetchImpl(audioHref,{method:'GET',credentials:'omit',redirect:'error',signal:combined,headers:{Accept:'audio/mpeg,audio/*'}});
 }catch{
  aborted(signal);
  throw new Error(timeout.aborted?'Meoo 音频下载超时。':'Meoo 音频下载失败，请检查网络连接。');
 }
 aborted(combined);
 if(!download.ok){
  await download.body?.cancel().catch(()=>{});
  throw new Error(`Meoo 音频下载失败（HTTP ${download.status}）。`);
 }
 if(!/^(audio\/|application\/octet-stream)/i.test(download.headers.get('content-type')||'')){
  await download.body?.cancel().catch(()=>{});
  throw new Error('Meoo 未返回可播放的音频。');
 }
 const data=await readBytes(download,maxBytes,combined);
 if(!validAudioBuffer(data))throw new Error('Meoo 返回的音频为空或格式无效。');
 return data;
}

async function checkMeoo({cookie,model=DEFAULT_MODEL,voice=DEFAULT_VOICE,signal,fetchImpl=fetch}){
 const cfg=validateMeooConfig({model,voice});
 const {requestJSON}=createConnection({cookie,signal,fetchImpl});
 await requestJSON('/assets/counts');
 const cap=await requestJSON('/capabilities');
 const kinds=cap?.data?.kinds||cap?.kinds;
 if(Array.isArray(kinds)){
  const speech=kinds.find(k=>k.kind==='speech');
  const foundModel=speech?.models?.find(m=>m.id===cfg.model);
  if(!foundModel)throw new Error('Meoo 当前未开放所选语音模型。');
  const voiceParam=foundModel.inputProfiles?.['audio-speech']?.params?.find(p=>p.key==='voice');
  const foundVoice=voiceParam?.options?.find(o=>o.value===cfg.voice);
  if(voiceParam?.options&&!foundVoice)throw new Error('Meoo 所选模型不支持当前音色。');
  return {model:cfg.model,voice:cfg.voice,name:`${foundModel.label||cfg.model} · ${foundVoice?.label||cfg.voiceName}`};
 }
 return {model:cfg.model,voice:cfg.voice,name:`${cfg.model} · ${cfg.voiceName}`};
}

class MeooSettings{
 constructor({file,secure,env=process.env}){
  Object.assign(this,{file,secure,env,model:DEFAULT_MODEL,voice:DEFAULT_VOICE,encrypted:''});
  try{
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(typeof data?.encryptedCookie==='string'&&data.encryptedCookie.length<32768)this.encrypted=data.encryptedCookie;
   const valid=validateMeooConfig({model:data?.model,voice:data?.voice});
   this.model=valid.model;this.voice=valid.voice;
  }catch{}
 }
 getKey(){
  if(this.encrypted&&this.secure.isEncryptionAvailable()){
   try{return parseCookieInput(this.secure.decryptString(Buffer.from(this.encrypted,'base64')));}catch{}
  }
  if(this.env.MEOO_COOKIE){
   try{return parseCookieInput(this.env.MEOO_COOKIE);}catch{}
  }
  return '';
 }
 public(){
  const key=this.getKey();
  return {
   model:this.model,
   voice:this.voice,
   voiceName:meooVoiceName(this.model,this.voice),
   hasKey:Boolean(key),
   keyFromEnvironment:!this.encrypted&&Boolean(key),
   models:publicMeooModels()
  };
 }
 async save({model=this.model,voice=this.voice,cookie}={}){
  const valid=validateMeooConfig({model,voice});
  let encrypted=this.encrypted;
  if(cookie){
   const clean=parseCookieInput(cookie);
   if(!this.secure.isEncryptionAvailable()){
    throw new Error('本机安全加密不可用，不能保存 Meoo Cookie。可使用 MEOO_COOKIE 环境变量。');
   }
   encrypted=this.secure.encryptString(clean).toString('base64');
  }
  await this.persist(valid.model,valid.voice,encrypted);
  return this.public();
 }
 async clearKey(){
  await this.persist(this.model,this.voice,'');
  return this.public();
 }
 async persist(model,voice,encrypted){
  await fs.promises.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
  const temp=this.file+'.'+randomUUID()+'.tmp';
  try{
   await fs.promises.writeFile(temp,JSON.stringify({model,voice,encryptedCookie:encrypted}),{mode:0o600});
   await fs.promises.rename(temp,this.file);
   this.model=model;this.voice=voice;this.encrypted=encrypted;
  }finally{
   await fs.promises.rm(temp,{force:true});
  }
 }
}

module.exports={
 MEOO_MODELS,
 DEFAULT_MODEL,
 DEFAULT_VOICE,
 publicMeooModels,
 meooVoiceName,
 validateMeooConfig,
 parseCookieInput,
 synthesizeMeoo,
 checkMeoo,
 MeooSettings
};
