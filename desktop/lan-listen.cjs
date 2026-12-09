'use strict';
const http=require('node:http');const os=require('node:os');const fs=require('node:fs');const path=require('node:path');
const {randomBytes,randomInt,timingSafeEqual}=require('node:crypto');

const DEFAULT_PORT=17890;
const SESSION_TTL=12*60*60*1000;
const MAX_SESSIONS=8;
const MAX_FAILURES=5;
const LOCKOUT_MS=10*60*1000;
const GLOBAL_FAILURES=20;
const ASSETS={'/':['lan-phone.html','text/html; charset=utf-8'],'/phone.js':['lan-phone.js','text/javascript; charset=utf-8'],'/phone.css':['lan-phone.css','text/css; charset=utf-8']};
const CONTROL_ACTIONS=new Set(['play','pause','next-chapter','previous-chapter','rate']);

function ipv4(value){const text=String(value||'').replace(/^::ffff:/i,'');return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)?text.split('.').map(Number):null;}
function isPrivateIPv4(value){const p=ipv4(value);if(!p||p.some(n=>n>255))return false;return p[0]===10||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168);}
function isLoopback(value){const p=ipv4(value);return Boolean(p&&p[0]===127)||value==='::1';}
function lanAddresses(interfaces=os.networkInterfaces()){
 const rank=a=>a.startsWith('192.168.')?0:a.startsWith('10.')?1:2;
 const found=new Set();
 for(const list of Object.values(interfaces||{}))for(const item of list||[]){
  if(item&&!item.internal&&(item.family==='IPv4'||item.family===4)&&isPrivateIPv4(item.address))found.add(item.address);
 }
 return [...found].sort((a,b)=>rank(a)-rank(b));
}
function silentWav(){
 const samples=800,data=Buffer.alloc(44+samples*2);
 data.write('RIFF',0);data.writeUInt32LE(36+samples*2,4);data.write('WAVE',8);data.write('fmt ',12);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
 data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(samples*2,40);
 return data;
}
const SILENCE=silentWav();
function pairingCode(){return String(randomInt(0,1000000)).padStart(6,'0');}
function sameText(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&timingSafeEqual(x,y);}
function short(value,max){return typeof value==='string'?value.slice(0,max):'';}
function cookieValue(header,name){for(const part of String(header||'').split(';')){const [key,...rest]=part.trim().split('=');if(key===name)return rest.join('=');}return '';}

class LanListenServer{
 constructor({control=async()=>{},getStatus=()=>({}),assetDir=__dirname,port=DEFAULT_PORT,addresses=null,onChange=()=>{},now=()=>Date.now()}={}){
  this.control=control;this.getStatus=getStatus;this.assetDir=assetDir;this.port=port;this.addresses=addresses;this.onChange=onChange;this.now=now;
  this.servers=[];this.bound=[];this.code='';this.sessions=new Map();this.failures=new Map();this.globalFailures=0;
  this.segments=new Map();this.current=null;this.previous=null;this.offset=0;this.paused=false;this.rate=1;this.time=0;this.duration=0;this.reportedAt=0;this.revision=0;
 }
 get running(){return this.servers.length>0;}
 urls(){return this.bound.map(address=>`http://${address}:${this.port}/`);}
 publicInfo(){return {running:this.running,urls:this.urls(),code:this.running?this.code:'',listeners:this.sessions.size};}
 async start(){
  if(this.running)return this.publicInfo();
  const addresses=this.addresses||lanAddresses();
  if(!addresses.length)throw new Error('没有找到局域网地址，请先连接 Wi-Fi 或有线局域网。');
  this.code=pairingCode();this.sessions.clear();this.failures.clear();this.globalFailures=0;
  let port=this.port;
  for(const address of addresses){
   const server=http.createServer((req,res)=>{void this.handle(req,res).catch(()=>{if(!res.headersSent)this.send(res,500,{error:'服务暂时不可用。'});else res.destroy();});});
   server.headersTimeout=10000;server.requestTimeout=15000;server.keepAliveTimeout=5000;
   try{port=await this.listen(server,address,port);}
   catch(error){
    if(error?.code==='EADDRINUSE'&&!this.servers.length){try{port=await this.listen(server,address,0);}catch{continue;}}
    else continue;
   }
   this.servers.push(server);this.bound.push(address);
  }
  if(!this.servers.length)throw new Error('局域网收听服务未能启动，请检查端口或防火墙。');
  this.port=port;this.onChange(this.publicInfo());return this.publicInfo();
 }
 listen(server,address,port){return new Promise((resolve,reject)=>{const fail=error=>{server.removeListener('listening',ok);reject(error);};const ok=()=>{server.removeListener('error',fail);resolve(server.address().port);};server.once('error',fail);server.once('listening',ok);server.listen(port,address);});}
 async stop(){
  const servers=this.servers;this.servers=[];this.bound=[];this.code='';this.sessions.clear();this.segments.clear();this.current=null;this.previous=null;
  await Promise.all(servers.map(server=>new Promise(resolve=>{server.close(()=>resolve());server.closeAllConnections?.();})));
  this.onChange(this.publicInfo());
 }
 // Only the segment that is playing (and the one just before it) stays in memory.
 audio(command){
  if(!command||typeof command!=='object')return;
  if(command.type==='play'&&Buffer.isBuffer(command.audio)&&typeof command.id==='string'){
   if(!this.running)return;
   this.segments.set(command.id,{audio:command.audio,mimeType:command.mimeType==='audio/wav'?'audio/wav':'audio/mpeg'});
   while(this.segments.size>2)this.segments.delete(this.segments.keys().next().value);
   this.previous=this.current;this.current=command.id;this.paused=command.paused===true;this.rate=Number.isFinite(command.rate)?command.rate:this.rate;
   this.offset=Number.isFinite(command.offset)?command.offset:0;this.time=this.offset;this.duration=0;this.reportedAt=this.now();this.revision++;return;
  }
  if(command.type==='stop'){this.current=null;this.previous=null;this.segments.clear();this.paused=false;this.time=0;this.duration=0;this.revision++;return;}
  if(command.type==='pause'){this.paused=true;this.revision++;return;}
  if(command.type==='resume'){this.paused=false;this.reportedAt=this.now();this.revision++;return;}
  if(command.type==='rate'&&Number.isFinite(command.rate)){this.rate=command.rate;this.revision++;}
 }
 progress({time,duration,paused}={}){
  if(!this.current||!Number.isFinite(time)||!Number.isFinite(duration))return;
  this.time=time;this.duration=duration;this.paused=paused===true;this.reportedAt=this.now();
 }
 state(){
  const status=this.getStatus()||{};
  const segment=this.current&&this.segments.has(this.current)?{id:this.current,mimeType:this.segments.get(this.current).mimeType,duration:this.duration||null,offset:this.offset,
   previous:this.previous&&this.segments.has(this.previous)?this.previous:null}:null;
  return {title:short(status.title,200),chapter:short(status.chapter,200),state:short(status.state,20)||'idle',engine:short(status.engine,20),rate:Number.isFinite(status.rate)?status.rate:this.rate,
   message:short(status.message,300),segment,paused:this.paused,playbackRate:this.rate,time:this.time,age:this.reportedAt?Math.max(0,this.now()-this.reportedAt):0,revision:this.revision};
 }
 session(req){
  const token=cookieValue(req.headers.cookie,'wlt');const entry=token&&this.sessions.get(token);
  if(!entry)return false;if(entry.expires<this.now()){this.sessions.delete(token);return false;}return true;
 }
 allowed(req){
  const remote=req.socket.remoteAddress||'';const local=req.socket.localAddress||'';
  if(!(isPrivateIPv4(remote)||(isLoopback(remote)&&isLoopback(local))))return false;
  const host=String(req.headers.host||'').toLowerCase();
  return this.bound.some(address=>host===`${address}:${this.port}`);
 }
 send(res,status,body,headers={}){
  const data=Buffer.from(JSON.stringify(body));
  res.writeHead(status,{...this.headers(),'Content-Type':'application/json; charset=utf-8','Content-Length':data.length,...headers});res.end(data);
 }
 headers(){return {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};}
 readJSON(req){
  return new Promise((resolve,reject)=>{
   if(!/^application\/json(?:;|$)/i.test(String(req.headers['content-type']||''))){reject(new Error('type'));return;}
   const chunks=[];let size=0;
   req.on('data',chunk=>{size+=chunk.length;if(size>1024){reject(new Error('size'));req.destroy();return;}chunks.push(chunk);});
   req.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}'));}catch{reject(new Error('json'));}});
   req.on('error',reject);
  });
 }
 sameOrigin(req){const origin=req.headers.origin;return origin===undefined||origin===`http://${req.headers.host}`;}
 async handle(req,res){
  if(!this.allowed(req)){res.writeHead(403,this.headers());res.end();return;}
  const url=new URL(req.url,'http://lan.invalid');const route=url.pathname;
  if(req.method==='GET'&&ASSETS[route]){
   const [file,type]=ASSETS[route];const data=await fs.promises.readFile(path.join(this.assetDir,file));
   res.writeHead(200,{...this.headers(),'Content-Type':type,'Content-Length':data.length});res.end(data);return;
  }
  if(route==='/favicon.ico'){res.writeHead(204,this.headers());res.end();return;}
  if(route==='/silence.wav'&&req.method==='GET'){res.writeHead(200,{...this.headers(),'Content-Type':'audio/wav','Content-Length':SILENCE.length});res.end(SILENCE);return;}
  if(route==='/api/pair'&&req.method==='POST'){await this.pair(req,res);return;}
  if(route==='/api/session'&&req.method==='GET'){this.send(res,200,{paired:this.session(req)});return;}
  if(!route.startsWith('/api/')&&!route.startsWith('/audio/')){this.send(res,404,{error:'未找到。'});return;}
  if(!this.session(req)){this.send(res,401,{error:'请先输入配对码。'});return;}
  if(route==='/api/state'&&req.method==='GET'){this.send(res,200,this.state());return;}
  if(route==='/api/control'&&req.method==='POST'){await this.command(req,res);return;}
  const match=/^\/audio\/([0-9a-f-]{36})$/i.exec(route);
  if(match&&(req.method==='GET'||req.method==='HEAD')){this.serveAudio(req,res,match[1]);return;}
  this.send(res,404,{error:'未找到。'});
 }
 async pair(req,res){
  if(!this.sameOrigin(req)){this.send(res,403,{error:'请求来源无效。'});return;}
  const ip=String(req.socket.remoteAddress||'');const record=this.failures.get(ip);
  if(record&&record.until>this.now()){this.send(res,429,{error:'尝试次数过多，请稍后再试。'});return;}
  let body;try{body=await this.readJSON(req);}catch{this.send(res,400,{error:'请求无效。'});return;}
  const code=typeof body?.code==='string'?body.code.trim():'';
  if(!/^\d{6}$/.test(code)||!this.code||!sameText(code,this.code)){
   const next={count:(record?.count||0)+1,until:0};
   if(next.count>=MAX_FAILURES){next.until=this.now()+LOCKOUT_MS;next.count=0;}
   this.failures.set(ip,next);
   if(++this.globalFailures>=GLOBAL_FAILURES){this.code=pairingCode();this.globalFailures=0;this.onChange(this.publicInfo());}
   this.send(res,403,{error:'配对码不正确。'});return;
  }
  this.failures.delete(ip);
  const token=randomBytes(32).toString('hex');
  this.sessions.set(token,{expires:this.now()+SESSION_TTL});
  while(this.sessions.size>MAX_SESSIONS)this.sessions.delete(this.sessions.keys().next().value);
  this.onChange(this.publicInfo());
  this.send(res,200,{ok:true},{'Set-Cookie':`wlt=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL/1000}`});
 }
 async command(req,res){
  if(!this.sameOrigin(req)){this.send(res,403,{error:'请求来源无效。'});return;}
  let body;try{body=await this.readJSON(req);}catch{this.send(res,400,{error:'请求无效。'});return;}
  const action=body?.action;
  if(!CONTROL_ACTIONS.has(action)||(action==='rate'&&!(Number.isFinite(body.value)&&body.value>=.5&&body.value<=2))){this.send(res,400,{error:'控制请求无效。'});return;}
  try{await this.control(action==='rate'?{action,value:Math.round(body.value*100)/100}:{action});this.send(res,200,{ok:true});}
  catch(error){this.send(res,409,{error:short(error?.message,300)||'操作未完成。'});}
 }
 serveAudio(req,res,id){
  const segment=this.segments.get(id);
  if(!segment){this.send(res,404,{error:'该段音频已播放完。'});return;}
  const total=segment.audio.length;let start=0,end=total-1,status=200;
  const range=req.headers.range;
  if(range){
   const m=/^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
   if(!m||(m[1]===''&&m[2]==='')){res.writeHead(416,{...this.headers(),'Content-Range':`bytes */${total}`});res.end();return;}
   if(m[1]===''){start=Math.max(0,total-Number(m[2]));}else{start=Number(m[1]);if(m[2]!=='')end=Math.min(end,Number(m[2]));}
   if(start>end||start>=total){res.writeHead(416,{...this.headers(),'Content-Range':`bytes */${total}`});res.end();return;}
   status=206;
  }
  res.writeHead(status,{...this.headers(),'Content-Type':segment.mimeType,'Accept-Ranges':'bytes','Content-Length':end-start+1,...(status===206?{'Content-Range':`bytes ${start}-${end}/${total}`}:{})});
  if(req.method==='HEAD'){res.end();return;}
  res.end(segment.audio.subarray(start,end+1));
 }
}

module.exports={LanListenServer,lanAddresses,isPrivateIPv4,DEFAULT_PORT};
