'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const http=require('node:http');const fs=require('node:fs');const path=require('node:path');
const {LanListenServer,lanAddresses,isPrivateIPv4}=require('../desktop/lan-listen.cjs');

function request(server,{method='GET',route='/',headers={},body}={}){
 return new Promise((resolve,reject)=>{
  const data=body===undefined?null:Buffer.from(typeof body==='string'?body:JSON.stringify(body));
  const req=http.request({host:'127.0.0.1',port:server.port,method,path:route,headers:{host:`127.0.0.1:${server.port}`,...(data?{'content-type':'application/json','content-length':data.length}:{}),...headers}},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const raw=Buffer.concat(chunks);let json=null;try{json=JSON.parse(raw.toString('utf8'));}catch{}resolve({status:res.statusCode,headers:res.headers,raw,json});});
  });
  req.on('error',reject);if(data)req.write(data);req.end();
 });
}
async function setup(options={}){
 const calls=[];
 const server=new LanListenServer({addresses:['127.0.0.1'],port:0,getStatus:()=>({title:'自编测试书',chapter:'第一章',state:'speaking',engine:'breeze',rate:1.2}),control:async command=>{calls.push(command);if(command.action==='next-chapter')throw new Error('已经是最后一章。');},...options});
 await server.start();
 return {server,calls};
}
async function paired(server){
 const result=await request(server,{method:'POST',route:'/api/pair',body:{code:server.code}});
 assert.equal(result.status,200);
 const cookie=result.headers['set-cookie'][0];
 assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);
 return cookie.split(';')[0];
}
const play=(id,size=1000)=>({type:'play',id,audio:Buffer.alloc(size,7),mimeType:'audio/mpeg',rate:1.2,offset:0,paused:false});
const ID1='11111111-1111-4111-8111-111111111111',ID2='22222222-2222-4222-8222-222222222222',ID3='33333333-3333-4333-8333-333333333333';

test('只选私有局域网 IPv4 地址，排除回环、公网和 IPv6',()=>{
 const found=lanAddresses({wifi:[{family:'IPv4',address:'192.168.1.8',internal:false},{family:'IPv6',address:'fe80::1',internal:false}],lo:[{family:'IPv4',address:'127.0.0.1',internal:true}],wan:[{family:'IPv4',address:'8.8.8.8',internal:false}],vpn:[{family:'IPv4',address:'10.0.0.2',internal:false}],cg:[{family:'IPv4',address:'100.64.0.1',internal:false}]});
 assert.deepEqual(found,['192.168.1.8','10.0.0.2']);
 assert.equal(isPrivateIPv4('172.20.1.1'),true);assert.equal(isPrivateIPv4('172.32.0.1'),false);assert.equal(isPrivateIPv4('::ffff:192.168.0.3'),true);
});

test('未配对不能读取状态或音频，错误配对码多次后锁定',async()=>{
 const {server}=await setup();
 try{
  assert.match(server.code,/^\d{6}$/);
  assert.equal((await request(server,{route:'/'})).status,200);
  assert.equal((await request(server,{route:'/api/state'})).status,401);
  server.audio(play(ID1));
  assert.equal((await request(server,{route:'/audio/'+ID1})).status,401);
  const wrong=server.code==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)assert.equal((await request(server,{method:'POST',route:'/api/pair',body:{code:wrong}})).status,403);
  assert.equal((await request(server,{method:'POST',route:'/api/pair',body:{code:server.code}})).status,429);
 }finally{await server.stop();}
});

test('Host 不是绑定的局域网地址时拒绝，防止 DNS 重绑定',async()=>{
 const {server}=await setup();
 try{assert.equal((await request(server,{route:'/',headers:{host:'evil.example:'+server.port}})).status,403);}
 finally{await server.stop();}
});

test('配对后只提供当前及上一段音频，支持字节范围且不允许缓存',async()=>{
 const {server}=await setup();
 try{
  const cookie=await paired(server);
  server.audio(play(ID1));server.progress({time:1.5,duration:4,paused:false});
  const state=(await request(server,{route:'/api/state',headers:{cookie}})).json;
  assert.equal(state.title,'自编测试书');assert.equal(state.chapter,'第一章');assert.equal(state.segment.id,ID1);assert.equal(state.time,1.5);assert.equal(state.playbackRate,1.2);
  assert.equal(Object.hasOwn(state,'text'),false);
  const full=await request(server,{route:'/audio/'+ID1,headers:{cookie}});
  assert.equal(full.status,200);assert.equal(full.raw.length,1000);assert.equal(full.headers['cache-control'],'no-store');assert.equal(full.headers['accept-ranges'],'bytes');
  const part=await request(server,{route:'/audio/'+ID1,headers:{cookie,range:'bytes=100-199'}});
  assert.equal(part.status,206);assert.equal(part.raw.length,100);assert.equal(part.headers['content-range'],'bytes 100-199/1000');
  assert.equal((await request(server,{route:'/audio/'+ID1,headers:{cookie,range:'bytes=5000-'}})).status,416);
  server.audio(play(ID2));server.audio({...play(ID3),offset:2.5});
  const continued=(await request(server,{route:'/api/state',headers:{cookie}})).json.segment;
  assert.equal(continued.previous,ID2);assert.equal(continued.offset,2.5);
  assert.equal((await request(server,{route:'/audio/'+ID1,headers:{cookie}})).status,404);
  assert.equal((await request(server,{route:'/audio/'+ID2,headers:{cookie}})).status,200);
  server.audio({type:'pause'});assert.equal((await request(server,{route:'/api/state',headers:{cookie}})).json.paused,true);
  server.audio({type:'stop'});
  assert.equal((await request(server,{route:'/api/state',headers:{cookie}})).json.segment,null);
  assert.equal((await request(server,{route:'/audio/'+ID3,headers:{cookie}})).status,404);
  server.audio(play(ID1));
  assert.equal((await request(server,{route:'/api/state',headers:{cookie}})).json.segment.previous,null);
 }finally{await server.stop();}
});

test('控制只接受固定动作和合法语速，跨站来源被拒绝，失败原因回传',async()=>{
 const {server,calls}=await setup();
 try{
  const cookie=await paired(server);
  const post=(body,headers={})=>request(server,{method:'POST',route:'/api/control',headers:{cookie,...headers},body});
  assert.equal((await post({action:'pause'})).status,200);
  assert.equal((await post({action:'rate',value:1.53})).status,200);
  assert.equal((await post({action:'rate',value:3})).status,400);
  assert.equal((await post({action:'eval'})).status,400);
  assert.equal((await post({action:'play'},{origin:'http://evil.example'})).status,403);
  assert.equal((await request(server,{method:'POST',route:'/api/control',headers:{cookie,'content-type':'text/plain'},body:'{"action":"play"}'})).status,400);
  const failed=await post({action:'next-chapter'});
  assert.equal(failed.status,409);assert.equal(failed.json.error,'已经是最后一章。');
  assert.deepEqual(calls,[{action:'pause'},{action:'rate',value:1.53},{action:'next-chapter'}]);
 }finally{await server.stop();}
});

test('关闭后会话、配对码和音频全部失效，重开生成新配对码',async()=>{
 const {server}=await setup();
 const cookie=await paired(server);server.audio(play(ID1));
 await server.stop();
 assert.equal(server.running,false);assert.equal(server.segments.size,0);assert.equal(server.sessions.size,0);assert.equal(server.code,'');
 server.audio(play(ID2));assert.equal(server.segments.size,0);
 await server.start();
 try{assert.equal((await request(server,{route:'/api/state',headers:{cookie}})).status,401);}
 finally{await server.stop();}
});

test('局域网收听模块只在内存中转当前音频，不写磁盘、不连接外部服务',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../desktop/lan-listen.cjs'),'utf8');
 assert.doesNotMatch(source,/writeFile|createWriteStream|appendFile|fetch\(|https?\.request|net\.connect/);
 const phone=fs.readFileSync(path.join(__dirname,'../desktop/lan-phone.js'),'utf8');
 assert.doesNotMatch(phone,/innerHTML|localStorage|indexedDB|caches\./);
});
