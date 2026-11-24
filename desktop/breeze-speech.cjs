'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os'),{spawn}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const STREAM_HASH='252c9a6089597737d038434c8310223a2778a073cd4a67feb91ce8ef275c2209';
const {DEFAULT_ID,REFERENCE_TEXT,getVoice,voiceFromKey,publicVoices}=require('./breeze-voices.cjs');
const abort=()=>new DOMException('已取消','AbortError');
function validWav(data){return Buffer.isBuffer(data)&&data.length>=46&&data.length<=8*1024*1024&&data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,16).toString()==='WAVEfmt '&&data.readUInt32LE(4)===data.length-8&&data.readUInt16LE(20)===1&&data.readUInt16LE(22)===1&&data.readUInt32LE(24)===24000&&data.readUInt16LE(34)===16&&data.subarray(36,40).toString()==='data'&&data.readUInt32LE(40)===data.length-44;}
class BreezeSpeech{
 constructor({file,workerPath,spawnImpl=spawn,timeoutMs=180000,killGraceMs=500,idleMs=15000,platform=process.platform,arch=process.arch,streamHash=STREAM_HASH,tempRoot=os.tmpdir(),status=()=>{}}){Object.assign(this,{file,workerPath,spawnImpl,timeoutMs,killGraceMs,idleMs,platform,arch,streamHash,tempRoot,status});this.root='';this.voiceId=DEFAULT_ID;this.tail=Promise.resolve();this.epoch=0;this.active=null;this.disposed=false;this.lastMetrics=null;try{const saved=JSON.parse(fs.readFileSync(file,'utf8'));this.root=saved.root||'';this.voiceId=getVoice(saved.voiceId).id;}catch{}}
 paths(root=this.root){
  if(this.platform!=='darwin'||this.arch!=='arm64')throw new Error('本地 Breeze 暂只支持 Apple 芯片 Mac。');
  if(typeof root!=='string'||!path.isAbsolute(root)||root.length>4096||root.includes('\0'))throw new Error('请选择已安装的 Breeze 本地资源目录。');
  const python=path.join(root,'breeze-env/bin/python'),stream=path.join(root,'breeze-review/breezetts2_mac_fast.py'),model=path.join(root,'models/Breeze-TTS-2-mlx-4bit');
  try{fs.accessSync(python,fs.constants.X_OK);for(const file of [stream,path.join(model,'config.json'),path.join(model,'model.safetensors'),path.join(model,'audio_tokenizer/config.json')])if(!fs.statSync(file).isFile())throw new Error();if(createHash('sha256').update(fs.readFileSync(stream)).digest('hex')!==this.streamHash)throw new Error();}catch{throw new Error('Breeze 资源缺失或流式脚本版本不匹配，请检查资源目录。');}
  return {python,stream,model};
 }
 voicePublic(){const {id,name,cacheVoice}=getVoice(this.voiceId);return {id,name,cacheVoice};}
 info(){const common={root:this.root,voiceId:this.voiceId,voiceName:getVoice(this.voiceId).name,voices:publicVoices()};try{this.paths();return {...common,ready:true,detail:'4bit 本地资源已就绪 · 固定参考音色 · 空闲后卸载模型'};}catch(error){return {...common,ready:false,detail:error.message};}}
 async configure(root,voiceId=this.voiceId){this.paths(root);const voice=getVoice(voiceId);await fsp.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});const temp=this.file+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temp,JSON.stringify({root,voiceId:voice.id}),{mode:0o600});await fsp.rename(temp,this.file);this.root=root;this.voiceId=voice.id;}finally{await fsp.rm(temp,{force:true});}return this.info();}
 synthesize({text,voice,signal}){
  if(typeof text!=='string'||!text.trim()||[...text].length>120)return Promise.reject(new Error('Breeze 每段需为 1–120 个字符。'));
  let profile;try{profile=voice===undefined?getVoice(this.voiceId):voiceFromKey(voice);}catch(error){return Promise.reject(error);}
  const epoch=this.epoch,job=this.tail.then(async()=>{if(this.disposed||epoch!==this.epoch||signal?.aborted)throw abort();const reference=await this.reference(profile,signal);if(this.disposed||epoch!==this.epoch||signal?.aborted)throw abort();return this.generate(text,profile,signal,reference);});this.tail=job.catch(()=>{});return job;
 }
 async reference(profile,signal){
  const dir=path.join(path.dirname(this.file),'breeze-references',profile.cacheVoice),audio=path.join(dir,'reference.wav'),manifest=path.join(dir,'reference.json');
  const stats=await Promise.all([fsp.lstat(audio).catch(error=>{if(error.code==='ENOENT')return null;throw error;}),fsp.lstat(manifest).catch(error=>{if(error.code==='ENOENT')return null;throw error;})]);
  if(stats.some(Boolean)){
   try{if(!stats.every(s=>s?.isFile()&&!s.isSymbolicLink())||stats[0].size>8*1024*1024||stats[1].size>2048)throw new Error();const data=await fsp.readFile(audio),meta=JSON.parse(await fsp.readFile(manifest,'utf8'));if(!validWav(data)||meta.voice!==profile.cacheVoice||meta.text!==REFERENCE_TEXT||meta.sha256!==createHash('sha256').update(data).digest('hex'))throw new Error();return {audio,text:REFERENCE_TEXT};}catch{throw new Error('Breeze 固定参考音频损坏，请重新建立声音参考后再朗读。');}
  }
  this.status('本地 Breeze：首次建立所选声音的固定参考，之后各段复用同一音色…');
  const data=await this.generate(REFERENCE_TEXT,profile,signal);if(signal?.aborted)throw abort();
  await fsp.mkdir(dir,{recursive:true,mode:0o700});const staging=await fsp.mkdtemp(path.join(dir,'pending-'));await fsp.chmod(staging,0o700);
  try{await fsp.writeFile(path.join(staging,'reference.wav'),data,{mode:0o600});await fsp.writeFile(path.join(staging,'reference.json'),JSON.stringify({voice:profile.cacheVoice,text:REFERENCE_TEXT,sha256:createHash('sha256').update(data).digest('hex')}),{mode:0o600});if(signal?.aborted)throw abort();await fsp.rename(path.join(staging,'reference.wav'),audio);await fsp.rename(path.join(staging,'reference.json'),manifest);}finally{await fsp.rm(staging,{recursive:true,force:true});}
  return {audio,text:REFERENCE_TEXT};
 }
 async stopWorker(error){
  const worker=this.active;
  if(!worker)return;
  clearTimeout(worker.idle);
  if(!worker.stopping){
   worker.stopping=error;
   worker.child.kill('SIGTERM');
   worker.killer=setTimeout(()=>worker.child.kill('SIGKILL'),this.killGraceMs);
  }
  await worker.closed;
 }
 async requestWorker(python,request,signal){
  const epoch=this.epoch;
  if(this.active&&(this.active.root!==this.root||this.active.stopping))await this.stopWorker(abort());
  if(signal?.aborted||this.disposed||epoch!==this.epoch)throw abort();
  if(!this.active){
   const env={PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||'',TMPDIR:this.tempRoot,LANG:'en_US.UTF-8',HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TRANSFORMERS_OFFLINE:'1',PYTHONNOUSERSITE:'1',TOKENIZERS_PARALLELISM:'false'};
   const child=this.spawnImpl(python,['-u',this.workerPath,'--runtime',this.root],{shell:false,stdio:['pipe','pipe','ignore'],env});
   const worker={child,root:this.root,buffer:''};
   this.active=worker;
   worker.closed=new Promise(resolve=>child.once('close',()=>{
    clearTimeout(worker.idle);
    clearTimeout(worker.killer);
    if(this.active===worker)this.active=null;
    worker.finish?.(worker.stopping||new Error('Breeze 本地合成失败，请检查环境后重试。'));
    resolve();
   }));
   const invalid=()=>{if(this.active===worker)void this.stopWorker(new Error('Breeze 本地音频响应无效。'));};
   child.on('error',invalid);
   child.stdin.on('error',invalid);
   child.stdout.on('data',chunk=>{
    if(worker.stopping)return;
    worker.buffer+=chunk.toString();
    if(worker.buffer.length>4096)return invalid();
    if(!worker.buffer.includes('\n'))return;
    try{
     const metrics=JSON.parse(worker.buffer.trim());
     worker.buffer='';
     if(!worker.finish||!Number.isFinite(metrics.audioSeconds)||metrics.audioSeconds<=0||!Number.isFinite(metrics.sampleRate))return invalid();
     worker.finish(null,metrics);
    }catch{invalid();}
   });
  }
  const worker=this.active;
  clearTimeout(worker.idle);
  return new Promise((resolve,reject)=>{
   const cancel=()=>void this.stopWorker(abort());
   const timer=setTimeout(()=>void this.stopWorker(new Error('Breeze 本地合成超时，已卸载模型。')),this.timeoutMs);
   worker.finish=(error,metrics)=>{
    worker.finish=null;
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
    if(error)return reject(error);
    worker.idle=setTimeout(()=>void this.stopWorker(abort()),this.idleMs);
    worker.idle.unref();
    resolve(metrics);
   };
   signal?.addEventListener('abort',cancel,{once:true});
   if(signal?.aborted)cancel();
   else worker.child.stdin.write(JSON.stringify(request)+'\n');
  });
 }
 async generate(text,profile,signal,reference){
  const {python}=this.paths(),dir=await fsp.mkdtemp(path.join(this.tempRoot,'breeze-job-')),output=path.join(dir,'audio.wav');await fsp.chmod(dir,0o700);
  try{
   if(signal?.aborted)throw abort();
   this.status('本地 Breeze：正在生成当前语音段…');
   const metrics=await this.requestWorker(python,{output,text,instruct:profile.instruct,seed:profile.seed,...(reference?{reference}:{})},signal);
   if(signal?.aborted)throw abort();const st=await fsp.lstat(output).catch(()=>null);if(!st?.isFile()||st.isSymbolicLink()||st.size<46||st.size>8*1024*1024)throw new Error('Breeze WAV 音频无效或过大。');const data=await fsp.readFile(output);
   if(!validWav(data))throw new Error('Breeze WAV 音频格式无效。');
   this.lastMetrics=Object.fromEntries(['audioSeconds','sampleRate','generationSeconds','loadSeconds','peakRssMiB','mlxPeakMiB'].filter(k=>Number.isFinite(metrics[k])).map(k=>[k,metrics[k]]));this.status('本地 Breeze：本段音频已生成。');return data;
  }catch(error){await this.stopWorker(error);this.status(error.name==='AbortError'?'本地 Breeze：已停止生成，模型已卸载。':'本地 Breeze：生成未完成，模型已卸载。');throw error;}finally{await fsp.rm(dir,{recursive:true,force:true});}
 }
 cancel(){this.epoch++;void this.stopWorker(abort());}
 dispose(){this.disposed=true;this.cancel();this.active?.child.kill('SIGKILL');}
}
module.exports={BreezeSpeech};
