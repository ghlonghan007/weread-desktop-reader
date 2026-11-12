'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const audio=Buffer.from([73,68,51,4,0,0,0,0,0,0,255,251,144,0]);
const base={text:'自编测试朗读。',cookie:'cna=fixture_id; login_oneday_ticket=fixture_ticket',model:'qwen-audio-3.0-tts-plus',voice:'female-warm'};

test('Meoo 仅提交一次任务，轮询原任务并无凭据下载官方 CDN 音频',async()=>{
 const {synthesizeMeoo}=require('../desktop/meoo-speech.cjs');
 const calls=[];
 const result=await synthesizeMeoo({
  ...base,
  delay:async()=>{},
  fetchImpl:async(url,init={})=>{
   calls.push({url,init});
   if(init.method==='POST'){
    return new Response(JSON.stringify({
     success:true,
     data:{id:'17463',kind:'speech',status:'pending',model:base.model,resultUrls:[]}
    }),{headers:{'content-type':'application/json'}});
   }
   if(url==='https://meoo.com/api/v1/ai-studio/tasks/17463'){
    return new Response(JSON.stringify({
     success:true,
     data:{id:'17463',kind:'speech',status:'succeeded',model:base.model,resultUrls:['https://g.cdn.meoo.host/no-project/ai-audio/speech-17463.mp3']}
    }),{headers:{'content-type':'application/json'}});
   }
   if(url==='https://g.cdn.meoo.host/no-project/ai-audio/speech-17463.mp3'){
    return new Response(audio,{headers:{'content-type':'audio/mpeg'}});
   }
   throw new Error('unexpected url '+url);
  }
 });
 assert.deepEqual(result,audio);
 assert.equal(calls.filter(c=>c.init.method==='POST').length,1);
 assert.equal(calls[0].url,'https://meoo.com/api/v1/ai-studio/tasks');
 assert.equal(calls[0].init.redirect,'error');
 assert.equal(calls[0].init.credentials,'omit');
 assert.equal(calls[1].init.credentials,'omit');
 assert.equal(calls[0].init.headers.Cookie,base.cookie);
 assert.deepEqual(JSON.parse(calls[0].init.body),{
  kind:'speech',
  mode:'audio-speech',
  model:'qwen-audio-3.0-tts-plus',
  texts:{text:base.text},
  params:{voice:'female-warm',format:'mp3'},
  media:[]
 });
 // Audio CDN download must NEVER receive Cookie or Authorization and must omit session cookies
 const cdnCall=calls.at(-1);
 assert.equal(cdnCall.url,'https://g.cdn.meoo.host/no-project/ai-audio/speech-17463.mp3');
 assert.equal(cdnCall.init.headers?.Cookie,undefined);
 assert.equal(cdnCall.init.headers?.cookie,undefined);
 assert.equal(cdnCall.init.credentials,'omit');
 assert.equal(cdnCall.init.redirect,'error');
});

test('Meoo 支持从 curl 命令提取 Cookie，拒绝非法输入、跨模型错配音色与非官方下载源',async()=>{
 const {synthesizeMeoo,parseCookieInput,validateMeooConfig}=require('../desktop/meoo-speech.cjs');
 assert.equal(parseCookieInput("curl --url 'https://meoo.com/api/v1/ai-studio/tasks' -b 'sid=fixture1; ticket=fixture2' --data-raw '{}'"),'sid=fixture1; ticket=fixture2');
 assert.equal(parseCookieInput("curl --url 'https://meoo.com/api/v1/ai-studio/tasks' \\\n  -b 'sid=multiline1; ticket=multiline2$' \\\n  -H 'origin: https://meoo.com'"),'sid=multiline1; ticket=multiline2$');
 assert.equal(parseCookieInput("'sid=quoted1; ticket=quoted2'"),'sid=quoted1; ticket=quoted2');
 assert.equal(parseCookieInput("curl -H 'cookie: sid=fixture3; lang=zh' https://meoo.com"),'sid=fixture3; lang=zh');
 assert.throws(()=>validateMeooConfig({model:'qwen-audio-3.0-tts-flash',voice:'female-warm'}),/不匹配|音色/);

 let calls=0;
 for(const invalid of [
  {cookie:''},
  {cookie:'bad\ncookie=1'},
  {model:'../bad'},
  {voice:'female-natural'}, // mismatched with plus model
  {text:''},
  {text:'字'.repeat(601)}
 ]){
  await assert.rejects(synthesizeMeoo({...base,...invalid,fetchImpl:async()=>{calls++;}}));
 }
 assert.equal(calls,0);

 // Reject non-official CDN host
 await assert.rejects(synthesizeMeoo({
  ...base,
  fetchImpl:async()=>new Response(JSON.stringify({
   success:true,
   data:{id:'99',status:'succeeded',resultUrls:['https://evil.example/speech.mp3']}
  }),{headers:{'content-type':'application/json'}})
 }),/地址|范围/);
});

test('Meoo 登录失效、额度不足、任务失败、伪音频与取消均明确报错且不泄漏私密正文',async()=>{
 const {synthesizeMeoo}=require('../desktop/meoo-speech.cjs');
 await assert.rejects(synthesizeMeoo({
  ...base,
  fetchImpl:async()=>new Response(JSON.stringify({success:false,errCode:'NEED_LOGIN',error:{code:'NEED_LOGIN',message:'private-detail'}}),{status:401,headers:{'content-type':'application/json'}})
 }),e=>/登录|Cookie/.test(e.message)&&!e.message.includes('private-detail'));

 await assert.rejects(synthesizeMeoo({
  ...base,
  fetchImpl:async()=>new Response('private limit secret',{status:429})
 }),e=>/受限|额度/.test(e.message)&&!e.message.includes('private'));

 await assert.rejects(synthesizeMeoo({
  ...base,
  delay:async()=>{},
  fetchImpl:async(_url,init={})=>new Response(JSON.stringify({
   success:true,
   data:{id:'100',status:init.method==='POST'?'pending':'failed',errorMessage:'internal engine secret',resultUrls:[]}
  }),{headers:{'content-type':'application/json'}})
 }),e=>/生成失败|未完成/.test(e.message)&&!e.message.includes('secret'));

 await assert.rejects(synthesizeMeoo({
  ...base,
  maxBytes:8,
  fetchImpl:async(url)=>url.includes('cdn.meoo.host')
   ?new Response(audio,{headers:{'content-type':'audio/mpeg'}})
   :new Response(JSON.stringify({success:true,data:{id:'101',status:'succeeded',resultUrls:['https://g.cdn.meoo.host/a.mp3']}}),{headers:{'content-type':'application/json'}})
 }),/过大/);

 const controller=new AbortController();
 await assert.rejects(synthesizeMeoo({
  ...base,
  signal:controller.signal,
  fetchImpl:async()=>{controller.abort();return new Response('{}');}
 }),{name:'AbortError'});
});

test('Meoo 设置独立加密持久化、留空保留、支持 curl 粘贴且公有状态不含 Cookie 明文',async t=>{
 const {MeooSettings}=require('../desktop/meoo-speech.cjs');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'meoo-settings-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'meoo.json');
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const settings=new MeooSettings({file,secure,env:{}});
 assert.equal(settings.public().model,'qwen-audio-3.0-tts-plus');
 assert.equal(settings.public().voice,'female-warm');
 assert.equal(settings.public().hasKey,false);

 await settings.save({model:'qwen-audio-3.0-tts-plus',voice:'female-warm',cookie:`curl -b '${base.cookie}' https://meoo.com`});
 assert.equal(settings.public().hasKey,true);
 assert.equal(settings.getKey(),base.cookie);
 assert.equal(JSON.stringify(settings.public()).includes('fixture_ticket'),false);
 assert.equal((await fs.readFile(file,'utf8')).includes('fixture_ticket'),false);

 // Blank cookie retains saved credential while switching model/voice
 await settings.save({model:'qwen-audio-3.0-tts-flash',voice:'female-natural',cookie:''});
 const restored=new MeooSettings({file,secure,env:{}});
 assert.equal(restored.getKey(),base.cookie);
 assert.equal(restored.public().model,'qwen-audio-3.0-tts-flash');
 assert.equal(restored.public().voice,'female-natural');
 assert.equal(restored.public().voiceName,'自然女声');

 // Invalid save does not overwrite saved credential
 await assert.rejects(settings.save({model:'qwen-audio-3.0-tts-plus',voice:'female-natural',cookie:'sid=wrong'}));
 assert.equal(settings.getKey(),base.cookie);

 await settings.clearKey();
 assert.equal(settings.getKey(),'');
 assert.equal(settings.public().hasKey,false);
});

test('Meoo 连接检查仅发送只读 GET 验证登录态与音色目录，环境变量与不可加密路径受控',async t=>{
 const {checkMeoo,MeooSettings}=require('../desktop/meoo-speech.cjs');
 const methods=[];
 const checked=await checkMeoo({
  ...base,
  fetchImpl:async(url,init={})=>{
   methods.push({url,method:init.method||'GET'});
   if(url==='https://meoo.com/api/v1/ai-studio/assets/counts'){
    assert.equal(init.credentials,'omit');
    assert.equal(init.headers.Cookie,base.cookie);
    return new Response(JSON.stringify({success:true,data:{all:1}}),{headers:{'content-type':'application/json'}});
   }
   if(url==='https://meoo.com/api/v1/ai-studio/capabilities'){
    return new Response(JSON.stringify({
     success:true,
     data:{kinds:[{kind:'speech',models:[{id:'qwen-audio-3.0-tts-plus',label:'Qwen TTS 3.0 Plus',inputProfiles:{'audio-speech':{params:[{key:'voice',options:[{value:'female-warm',label:'温暖女声'}]}]}}}]}]}
    }),{headers:{'content-type':'application/json'}});
   }
   throw new Error('unexpected '+url);
  }
 });
 assert.ok(methods.every(m=>m.method==='GET'));
 assert.match(checked.name,/Qwen TTS 3\.0 Plus.*温暖女声/);

 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'meoo-env-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const s=new MeooSettings({file:path.join(dir,'meoo.json'),secure:{isEncryptionAvailable:()=>false},env:{MEOO_COOKIE:'sid=env_fixture'}});
 assert.equal(s.public().keyFromEnvironment,true);
 assert.equal(s.getKey(),'sid=env_fixture');
 await assert.rejects(s.save({model:'qwen-audio-3.0-tts-plus',voice:'female-warm',cookie:'sid=new'}),/加密/);
 assert.deepEqual(await fs.readdir(dir),[]);
});
