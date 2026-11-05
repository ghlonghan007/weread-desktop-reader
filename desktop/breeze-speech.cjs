'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os'),{spawn}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const STREAM_HASH='252c9a6089597737d038434c8310223a2778a073cd4a67feb91ce8ef275c2209';
const {DEFAULT_ID,getVoice,voiceFromKey,publicVoices}=require('./breeze-voices.cjs');
const abort=()=>new DOMException('已取消','AbortError');
class BreezeSpeech{
 constructor({file,workerPath,spawnImpl=spawn,timeoutMs=180000,killGraceMs=500,platform=process.platform,arch=process.arch,streamHash=STREAM_HASH,tempRoot=os.tmpdir(),status=()=>{}}){Object.assign(this,{file,workerPath,spawnImpl,timeoutMs,killGraceMs,platform,arch,streamHash,tempRoot,status});this.root='';this.voiceId=DEFAULT_ID;this.tail=Promise.resolve();this.epoch=0;this.active=null;this.disposed=false;this.lastMetrics=null;try{const saved=JSON.parse(fs.readFileSync(file,'utf8'));this.root=saved.root||'';this.voiceId=getVoice(saved.voiceId).id;}catch{}}
 paths(root=this.root){
  if(this.platform!=='darwin'||this.arch!=='arm64')throw new Error('本地 Breeze 暂只支持 Apple 芯片 Mac。');
  if(typeof root!=='string'||!path.isAbsolute(root)||root.length>4096||root.includes('\0'))throw new Error('请选择已安装的 Breeze 本地资源目录。');
  const python=path.join(root,'breeze-env/bin/python'),stream=path.join(root,'breeze-review/breezetts2_mac_fast.py'),model=path.join(root,'models/Breeze-TTS-2-mlx-4bit');
  try{fs.accessSync(python,fs.constants.X_OK);for(const file of [stream,path.join(model,'config.json'),path.join(model,'model.safetensors'),path.join(model,'audio_tokenizer/config.json')])if(!fs.statSync(file).isFile())throw new Error();if(createHash('sha256').update(fs.readFileSync(stream)).digest('hex')!==this.streamHash)throw new Error();}catch{throw new Error('Breeze 资源缺失或流式脚本版本不匹配，请检查资源目录。');}
  return {python,stream,model};
 }
 voicePublic(){const {id,name,cacheVoice}=getVoice(this.voiceId);return {id,name,cacheVoice};}
 info(){const common={root:this.root,voiceId:this.voiceId,voiceName:getVoice(this.voiceId).name,voices:publicVoices()};try{this.paths();return {...common,ready:true,detail:'4bit 本地资源已就绪 · 每段生成后卸载模型'};}catch(error){return {...common,ready:false,detail:error.message};}}
 async configure(root,voiceId=this.voiceId){this.paths(root);const voice=getVoice(voiceId);await fsp.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});const temp=this.file+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify({root,voiceId:voice.id}),{mode:0o600});await fsp.rename(temp,this.file);this.root=root;this.voiceId=voice.id;}finally{await fsp.rm(temp,{force:true});}return this.info();}
 synthesize({text,voice,signal}){
  if(typeof text!=='string'||!text.trim()||[...text].length>120)return Promise.reject(new Error('Breeze 每段需为 1–120 个字符。'));
  let profile;try{profile=voice===undefined?getVoice(this.voiceId):voiceFromKey(voice);}catch(error){return Promise.reject(error);}
  const epoch=this.epoch,job=this.tail.then(()=>{if(this.disposed||epoch!==this.epoch||signal?.aborted)throw abort();return this.generate(text,profile,signal);});this.tail=job.catch(()=>{});return job;
 }
 async generate(text,profile,signal){
  const {python}=this.paths(),dir=await fsp.mkdtemp(path.join(this.tempRoot,'breeze-job-')),output=path.join(dir,'audio.wav');await fsp.chmod(dir,0o700);
  try{
   if(signal?.aborted)throw abort();this.status('本地 Breeze：正在加载并生成当前语音段，完成后自动卸载模型…');
   const env={PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||'',TMPDIR:this.tempRoot,LANG:'en_US.UTF-8',HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TRANSFORMERS_OFFLINE:'1',PYTHONNOUSERSITE:'1',TOKENIZERS_PARALLELISM:'false'};
   const metrics=await new Promise((resolve,reject)=>{
    let child,timer,killer,reason=null,metadata='',done=false;
    const stop=error=>{if(done)return;reason=reason||error;child?.kill('SIGTERM');if(!killer)killer=setTimeout(()=>child?.kill('SIGKILL'),this.killGraceMs);};
    const cancel=()=>stop(abort());
    const finish=code=>{if(done)return;done=true;clearTimeout(timer);clearTimeout(killer);signal?.removeEventListener('abort',cancel);if(this.active?.child===child)this.active=null;if(reason)return reject(reason);if(code!==0)return reject(new Error('Breeze 本地合成失败，请检查环境后重试。'));try{const value=JSON.parse(metadata);if(!Number.isFinite(value.audioSeconds)||value.audioSeconds<=0||!Number.isFinite(value.sampleRate))throw new Error();resolve(value);}catch{reject(new Error('Breeze 本地音频响应无效。'));}};
    try{child=this.spawnImpl(python,['-u',this.workerPath,'--runtime',this.root,'--output',output],{shell:false,stdio:['pipe','pipe','ignore'],env});this.active={child,stop};child.on('error',()=>{reason=new Error('Breeze Python 无法启动，请检查本地环境。');finish(null);});child.on('close',finish);child.stdout.on('data',chunk=>{if(metadata.length+chunk.length>4096)stop(new Error('Breeze 本地音频响应无效。'));else metadata+=chunk.toString();});child.stdin.on('error',()=>stop(new Error('Breeze 本地请求未完成。')));signal?.addEventListener('abort',cancel,{once:true});timer=setTimeout(()=>stop(new Error('Breeze 本地合成超时，已卸载模型。')),this.timeoutMs);if(signal?.aborted)cancel();else child.stdin.end(JSON.stringify({text,instruct:profile.instruct,seed:profile.seed}));}catch{finish(null);}
   });
   if(signal?.aborted)throw abort();const st=await fsp.lstat(output).catch(()=>null);if(!st?.isFile()||st.isSymbolicLink()||st.size<46||st.size>8*1024*1024)throw new Error('Breeze WAV 音频无效或过大。');const data=await fsp.readFile(output);
   if(data.subarray(0,4).toString()!=='RIFF'||data.subarray(8,16).toString()!=='WAVEfmt '||data.readUInt32LE(4)!==data.length-8||data.readUInt16LE(20)!==1||data.readUInt16LE(22)!==1||data.readUInt16LE(34)!==16||data.subarray(36,40).toString()!=='data'||data.readUInt32LE(40)!==data.length-44)throw new Error('Breeze WAV 音频格式无效。');
   this.lastMetrics=Object.fromEntries(['audioSeconds','sampleRate','generationSeconds','loadSeconds','peakRssMiB','mlxPeakMiB'].filter(k=>Number.isFinite(metrics[k])).map(k=>[k,metrics[k]]));this.status('本地 Breeze：本段音频已生成，模型已卸载。');return data;
  }catch(error){this.status(error.name==='AbortError'?'本地 Breeze：已停止生成，模型已卸载。':'本地 Breeze：生成未完成，模型已卸载。');throw error;}finally{await fsp.rm(dir,{recursive:true,force:true});}
 }
 cancel(){this.epoch++;this.active?.stop(abort());}
 dispose(){this.disposed=true;this.cancel();this.active?.child.kill('SIGKILL');}
}
module.exports={BreezeSpeech};
