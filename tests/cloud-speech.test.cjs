'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {synthesize302,SpeechSettings}=require('../desktop/cloud-speech.cjs');
const config={model:'doubao',voice:'zh_male_beijingxiaoye_emo_v2_mars_bigtts'};
const audio=Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0]);
test('302请求限定固定官方地址，只请求二进制音频',async()=>{
 let request;
 const result=await synthesize302({text:'自编测试。',apiKey:'test-secret',...config,fetchImpl:async(url,init)=>{request={url,init};return new Response(audio,{headers:{'content-type':'audio/mpeg'}});}});
 assert.deepEqual(result,audio);assert.equal(request.url,'https://api.302.ai/302/audio/speech');
 assert.equal(request.init.redirect,'error');assert.equal(request.init.headers.Authorization,'Bearer test-secret');
 assert.deepEqual(JSON.parse(request.init.body),{model:config.model,voice:config.voice,input:'自编测试。',response_format:'mp3',stream_format:'audio'});
});
test('缺密钥、非法音色和过长正文不发出计费请求',async()=>{
 let calls=0;const fetchImpl=async()=>{calls++;};
 for(const invalid of [{apiKey:''},{apiKey:'误填的中文密钥'},{voice:'\nbad'},{text:'长'.repeat(601)},{text:''}])await assert.rejects(synthesize302({text:'测试',apiKey:'key',...config,...invalid,fetchImpl}));
 assert.equal(calls,0);
});
test('计费错误不自动重试，不把服务商响应正文或密钥带入错误',async()=>{
 let calls=0;
 await assert.rejects(synthesize302({text:'私密正文',apiKey:'secret',...config,fetchImpl:async()=>{calls++;return new Response('私密正文 secret',{status:402});}}),error=>/余额|额度/.test(error.message)&&!/secret|私密/.test(error.message));
 assert.equal(calls,1);
});
test('200 JSON错误、空音频与伪音频均不得当作成功',async()=>{
 for(const [body,type] of [['{"error":"private text"}','application/json'],['','audio/mpeg'],['{"error":"bad"}','audio/mpeg']])await assert.rejects(synthesize302({text:'测试',apiKey:'key',...config,fetchImpl:async()=>new Response(body,{headers:{'content-type':type}})}));
});
test('超大响应在读取流时截断',async()=>{
 await assert.rejects(synthesize302({text:'测试',apiKey:'key',...config,maxBytes:12,fetchImpl:async()=>new Response(audio,{headers:{'content-type':'audio/mpeg'}})}),/过大/);
});
test('取消后的响应不能成为可用音频',async()=>{
 const controller=new AbortController();
 await assert.rejects(synthesize302({text:'测试',apiKey:'key',...config,signal:controller.signal,fetchImpl:async()=>{controller.abort();return new Response(audio,{headers:{'content-type':'audio/mpeg'}});}}),{name:'AbortError'});
});
test('网络异常不泄漏底层错误，也不重复扣费',async()=>{
 await assert.rejects(synthesize302({text:'测试',apiKey:'key',...config,fetchImpl:async()=>{throw new Error('secret text body');}}),error=>/网络/.test(error.message)&&!/secret/.test(error.message));
});
test('设置加密保存，返回给界面的数据不包含密钥，重启可读取',async(t)=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-settings-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const file=path.join(dir,'speech.json'),settings=new SpeechSettings({file,secure,env:{}});
 const publicSettings=await settings.save({engine:'302',apiKey:'private-test-key',...config});
 assert.equal(publicSettings.hasKey,true);assert.equal(JSON.stringify(publicSettings).includes('private-test-key'),false);
 assert.equal((await fs.readFile(file,'utf8')).includes('private-test-key'),false);
 assert.equal(new SpeechSettings({file,secure,env:{}}).getKey(),'private-test-key');
 await settings.save({engine:'302',apiKey:'',...config});assert.equal(settings.getKey(),'private-test-key');
 await settings.clearKey();assert.equal(settings.getKey(),'');
});
test('无法安全加密时不落盘密钥；环境变量可在内存使用',async(t)=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-settings-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const settings=new SpeechSettings({file:path.join(dir,'speech.json'),secure:{isEncryptionAvailable:()=>false},env:{WEREAD_302_API_KEY:'env-secret'}});
 assert.equal(settings.getKey(),'env-secret');assert.equal(settings.public().hasKey,true);
 await assert.rejects(settings.save({engine:'302',apiKey:'new-key',...config}),/加密/);
 assert.deepEqual(await fs.readdir(dir),[]);
});
test('非ASCII密钥在保存前拒绝，不替换已保存的有效密钥',async(t)=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-settings-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const settings=new SpeechSettings({file:path.join(dir,'speech.json'),secure,env:{}});
 await settings.save({engine:'302',apiKey:'valid-test-key',...config});
 await assert.rejects(settings.save({engine:'302',apiKey:'误填的中文密钥',...config}),/格式/);
 assert.equal(settings.getKey(),'valid-test-key');
});
test('不支持的旧引擎配置不会丢失加密密钥，重新选择引擎时留空可保留',async(t)=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-settings-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const file=path.join(dir,'speech.json'),key='retained-test-key';
 const original=JSON.stringify({engine:'legacy-unsupported',...config,encryptedKey:secure.encryptString(key).toString('base64')});
 await fs.writeFile(file,original);
 const settings=new SpeechSettings({file,secure,env:{}});
 assert.equal(settings.getKey(),key);assert.equal(settings.public().engine,'system');
 assert.equal(await fs.readFile(file,'utf8'),original);
 await settings.save({engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:''});
 assert.equal(new SpeechSettings({file,secure,env:{}}).getKey(),key);
 assert.equal(settings.public().model,'gemini-3.8-flash-tts');
});

test('选择 Breeze 无需密钥，保留302模型音色及加密密钥并可切回',async t=>{
 const {SpeechSettings}=require('../desktop/cloud-speech.cjs'),os=require('node:os'),path=require('node:path'),fs=require('node:fs/promises');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'breeze-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};const s=new SpeechSettings({file:path.join(dir,'speech.json'),secure,env:{}});await s.save({engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'test-only'});await s.save({engine:'breeze',model:'gemini-3.8-flash-tts',voice:'Kore'});assert.equal(s.public().engine,'breeze');assert.equal(s.getKey(),'test-only');assert.equal(s.public().model,'gemini-3.8-flash-tts');await s.save({...s.public(),engine:'302'});assert.equal(s.getKey(),'test-only');
});
