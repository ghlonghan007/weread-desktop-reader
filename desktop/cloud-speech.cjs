'use strict';
const fs=require('node:fs');const path=require('node:path');const {randomUUID}=require('node:crypto');
const DEFAULTS=Object.freeze({engine:'system',model:'doubao',voice:'zh_male_beijingxiaoye_emo_v2_mars_bigtts'});
function validateConfig(config){
 if(!config||!['system','302','breeze','breeze-api','meoo'].includes(config.engine)||!['model','voice'].every(k=>typeof config[k]==='string'&&/^[a-zA-Z0-9_.:-]{1,150}$/.test(config[k])))throw new Error('模型或音色设置无效。');
 return {engine:config.engine,model:config.model,voice:config.voice};
}
function aborted(signal){if(signal?.aborted)throw new DOMException('已取消','AbortError');}
async function synthesize302({text,apiKey,model,voice,signal,fetchImpl=fetch,maxBytes=8*1024*1024}){
 validateConfig({engine:'302',model,voice});
 if(typeof apiKey!=='string'||!apiKey)throw new Error('请先在语音设置中填写 302 API Key。');
 if(!/^[\x21-\x7e]{1,512}$/.test(apiKey))throw new Error('API Key 格式无效，请粘贴完整密钥，勿包含中文或空格。');
 if(typeof text!=='string'||!text.trim()||[...text].length>600)throw new Error('待朗读文字为空或超过单段上限。');
 aborted(signal);
 const timeout=AbortSignal.timeout(120000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
 if(model==='gemini-3.8-flash-tts')return synthesizeGemini({text,apiKey,model,voice,signal,combined,timeout,fetchImpl,maxBytes});
 let response;
 try{response=await fetchImpl('https://api.302.ai/302/audio/speech',{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json',Accept:'audio/mpeg'},body:JSON.stringify({model,voice,input:text,response_format:'mp3',stream_format:'audio'}),signal:combined});}
 catch{aborted(signal);throw new Error(timeout.aborted?'302 合成超时，可稍后重试。':'302 网络请求失败，请检查连接后重试。');}
 aborted(signal);
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw new Error([401,403].includes(response.status)?'302 密钥无效或没有该模型的权限。':[402,429].includes(response.status)?'302 余额、额度不足或请求受限，请检查账户。':`302 合成失败（HTTP ${response.status}），可稍后重试。`);}
 const type=response.headers.get('content-type')||'';
 if(!/^(audio\/|application\/octet-stream)/i.test(type)||!response.body){await response.body?.cancel().catch(()=>{});throw new Error('302 未返回可播放的音频，请检查模型和音色。');}
 const reader=response.body.getReader(),chunks=[];let length=0;
 try{
  while(true){aborted(signal);const {done,value}=await reader.read();aborted(signal);if(done)break;length+=value.byteLength;if(length>maxBytes)throw new Error('302 音频响应过大，已停止接收。');chunks.push(Buffer.from(value));}
 }catch(error){await reader.cancel().catch(()=>{});aborted(signal);if(error.message.includes('过大'))throw error;throw new Error('302 音频接收未完成，请重试。');}
 const data=Buffer.concat(chunks,length);
 if(data.length<12||!(data.subarray(0,3).toString()==='ID3'||(data[0]===0xff&&(data[1]&0xe0)===0xe0)))throw new Error('302 返回的 MP3 音频为空或格式无效。');
 return data;
}
async function synthesizeGemini({text,apiKey,model,voice,signal,combined,timeout,fetchImpl,maxBytes}){
 async function request(url,options){
  try{return await fetchImpl(url,{...options,redirect:'error',signal:combined});}
  catch{aborted(signal);throw new Error(timeout.aborted?'302 Gemini 合成超时，可稍后重试。':'302 Gemini 网络请求失败，请检查连接后重试。');}
 }
 async function bytes(response,limit){
  aborted(signal);
  if(!response.ok){await response.body?.cancel().catch(()=>{});throw new Error([401,403].includes(response.status)?'302 密钥无效或没有该模型的权限。':[402,429].includes(response.status)?'302 余额、额度不足或请求受限，请检查账户。':`302 Gemini 请求失败（HTTP ${response.status}）。`);}
  if(!response.body)throw new Error('302 Gemini 未返回音频。');
  const reader=response.body.getReader(),parts=[];let size=0;
  try{while(true){aborted(signal);const {done,value}=await reader.read();aborted(signal);if(done)break;size+=value.byteLength;if(size>limit)throw new Error('Gemini 音频响应过大。');parts.push(Buffer.from(value));}}
  catch(error){await reader.cancel().catch(()=>{});aborted(signal);if(error.message.includes('过大'))throw error;throw new Error('Gemini 音频接收未完成。');}
  return Buffer.concat(parts,size);
 }
 const response=await request('https://api.302.ai/google/v1/models/gemini-3.8-flash-tts',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({model,contents:[{role:'user',parts:[{text}]}],generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}})});
 const encoded=await bytes(response,Math.ceil(maxBytes*4/3)+65536);let result;
 try{result=JSON.parse(encoded.toString('utf8'));}catch{throw new Error('302 Gemini 返回格式无效。');}
 const candidate=result?.candidates?.[0],parts=candidate?.content?.parts;
 if(candidate?.finishReason!=='STOP'||!Array.isArray(parts))throw new Error('Gemini 未生成完整音频，请检查模型权限或稍后重试。');
 const audio=parts.filter(part=>part?.inlineData?.data).map(part=>part.inlineData);
 if(audio.length!==1||typeof audio[0].data!=='string')throw new Error('Gemini 未返回完整的单段音频。');
 let data,mime=audio[0].mimeType||'';const value=audio[0].data;
 if(/^https?:\/\//i.test(value)){
  let url;try{url=new URL(value);}catch{throw new Error('Gemini 音频下载地址无效。');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['file.302.ai','file.302ai.cn'].includes(url.hostname))throw new Error('Gemini 音频下载地址不在支持的官方范围内。');
  // Never forward the provider credential to an audio CDN.
  const download=await request(url.href,{method:'GET',headers:{Accept:'audio/*'}});data=await bytes(download,maxBytes);
  if(!/^(audio\/|application\/octet-stream)/i.test(download.headers.get('content-type')||''))throw new Error('Gemini 下载结果不是音频。');
 }else{
  if(value.length>Math.ceil(maxBytes/3)*4||value.length%4===1||!/^[a-zA-Z0-9+/]*={0,2}$/.test(value))throw new Error('Gemini 音频编码无效或过大。');
  data=Buffer.from(value,'base64');
 }
 if(data.length>maxBytes)throw new Error('Gemini 音频响应过大。');
 if(data.length>44&&data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE')return data;
 if(data.length>12&&(data.subarray(0,3).toString()==='ID3'||(data[0]===0xff&&(data[1]&0xe0)===0xe0)))return data;
 if(/^audio\/(L16|pcm)(?:;|$)/i.test(mime)&&data.length>0&&data.length%2===0&&data.length+44<=maxBytes){
  const rate=Number(mime.match(/rate=(\d+)/i)?.[1]||24000);if(![16000,22050,24000,44100,48000].includes(rate))throw new Error('Gemini 音频采样率不受支持。');
  const header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(36+data.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(data.length,40);return Buffer.concat([header,data]);
 }
 throw new Error('Gemini 音频格式无效。');
}
class SpeechSettings{
 constructor({file,secure,env=process.env}){
  this.file=file;this.secure=secure;this.env=env;this.config={...DEFAULTS};this.encrypted='';
  try{
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(typeof data?.encryptedKey==='string'&&data.encryptedKey.length<4096)this.encrypted=data.encryptedKey;
   // An unsupported engine must not discard a separately saved credential.
   try{this.config=validateConfig(data);}catch{}
  }catch{}
 }
 getKey(){
  if(this.encrypted&&this.secure.isEncryptionAvailable())try{return this.secure.decryptString(Buffer.from(this.encrypted,'base64'));}catch{}
  return this.env.WEREAD_302_API_KEY||'';
 }
 public(){return {...this.config,hasKey:Boolean(this.getKey()),keyFromEnvironment:!this.encrypted&&Boolean(this.env.WEREAD_302_API_KEY)};}
 async save(request){
  const config=validateConfig(request);let encrypted=this.encrypted;
  if(request.apiKey){
   if(typeof request.apiKey!=='string'||!/^[\x21-\x7e]{1,512}$/.test(request.apiKey))throw new Error('API Key 格式无效，请粘贴完整密钥，勿包含中文或空格。');
   if(!this.secure.isEncryptionAvailable())throw new Error('本机安全加密不可用，不能保存密钥。可使用 WEREAD_302_API_KEY 环境变量。');
   encrypted=this.secure.encryptString(request.apiKey).toString('base64');
  }
  await this.persist(config,encrypted);return this.public();
 }
 async clearKey(){await this.persist(this.config,'');return this.public();}
 async persist(config,encrypted){
  await fs.promises.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
  const temp=this.file+'.'+randomUUID()+'.tmp';
  try{await fs.promises.writeFile(temp,JSON.stringify({...config,encryptedKey:encrypted}),{mode:0o600});await fs.promises.rename(temp,this.file);this.config=config;this.encrypted=encrypted;}
  finally{await fs.promises.rm(temp,{force:true});}
 }
}
module.exports={synthesize302,SpeechSettings,DEFAULTS,validateConfig};
