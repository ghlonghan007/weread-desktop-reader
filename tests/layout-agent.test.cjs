'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const api=()=>require('../desktop/layout-agent.cjs');
const source='这是第一行，\n接着读下去。\n另一段。';
const plan={paragraphs:[{ids:[0,1],joiners:['']},{ids:[2],joiners:[]}],omit:[]};
const response=content=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}),{headers:{'content-type':'application/json'}});
test('兼容地址规范化，允许本地免密服务，拒绝带密钥或非加密远端地址',()=>{
 const {endpoint}=api();assert.equal(endpoint('https://example.com/custom/v1/'),'https://example.com/custom/v1/chat/completions');assert.equal(endpoint('https://example.com/v1/chat/completions'),'https://example.com/v1/chat/completions');assert.equal(endpoint('http://127.0.0.1:1234/v1'),'http://127.0.0.1:1234/v1/chat/completions');
 for(const url of ['http://example.com/v1','https://user:secret@example.com','https://example.com/v1?key=secret','https://example.com/#secret','file:///tmp/api'])assert.throws(()=>endpoint(url));
});
test('重建只合并原始行，所有正文必须有序且仅出现一次',()=>{
 const {input,applyPlan}=api(),lines=input(source);assert.equal(applyPlan(lines,plan),'这是第一行，接着读下去。\n\n另一段。');
 for(const bad of [{...plan,omit:[2]},{paragraphs:[{ids:[1,0,2],joiners:['','']}],omit:[]},{paragraphs:[{ids:[0,1,1,2],joiners:['','','']}],omit:[]},{paragraphs:[{ids:[0,1,2],joiners:['新内容','']}],omit:[]},{...plan,text:'新增原文没有的内容'}])assert.throws(()=>applyPlan(lines,bad));
});
test('只能省略明确标记的页眉导航，保留正文中的相同词语',()=>{
 const {input,applyPlan}=api(),lines=input('测试章节\n正文提到下一页。\n下一页',{chapter:'测试章节'});
 assert.equal(applyPlan(lines,{paragraphs:[{ids:[1],joiners:[]}],omit:[0,2]}),'正文提到下一页。');
});
test('独立密钥加密保存不回显，更换地址不能沿用旧密钥',async t=>{
 const {AgentSettings}=api(),dir=await fs.mkdtemp(path.join(os.tmpdir(),'layout-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'config.json'),secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^85),decryptString:b=>Buffer.from(b).map(x=>x^85).toString()},settings=new AgentSettings({file,secure});
 await settings.save({enabled:true,baseURL:'https://example.com/v1',model:'custom-model',apiKey:'private-test-only'});assert.equal(settings.public().hasKey,true);assert.equal(settings.getKey(),'private-test-only');assert.equal(JSON.stringify(settings.public()).includes('private-test-only'),false);assert.equal((await fs.readFile(file,'utf8')).includes('private-test-only'),false);
 await assert.rejects(settings.save({enabled:true,baseURL:'https://another.example/v1',model:'custom-model',apiKey:''}),/重新|密钥/);assert.equal(settings.public().baseURL,'https://example.com/v1');
 await settings.clearKey();await settings.save({enabled:true,baseURL:'http://localhost:1234/v1',model:'local',apiKey:''});assert.equal(settings.public().hasKey,false);
});
test('使用自定义接口、独立密钥及受限 JSON 计划；相同输入缓存且不落盘',async()=>{
 const {LayoutAgent}=api(),calls=[],settings={public:()=>({enabled:true,baseURL:'https://example.com/v1',model:'custom-model'}),getKey:()=> 'layout-test-key'};
 const agent=new LayoutAgent({settings,fetchImpl:async(url,options)=>{calls.push({url,options});return response(plan);}});
 const result=await agent.format({text:source,url:'https://weread.qq.com/web/reader/test'});assert.equal(result.text,'这是第一行，接着读下去。\n\n另一段。');assert.equal(result.agent,true);await agent.format({text:source,url:'https://weread.qq.com/web/reader/test'});assert.equal(calls.length,1);assert.equal(calls[0].options.redirect,'error');assert.equal(calls[0].options.headers.Authorization,'Bearer layout-test-key');assert.equal(JSON.parse(calls[0].options.body).model,'custom-model');
});
test('模型遗漏、HTTP 错误及不完整响应不播放且不自动重试，不泄露返回正文',async()=>{
 const {LayoutAgent}=api(),settings={public:()=>({enabled:true,baseURL:'https://example.com/v1',model:'custom'}),getKey:()=>''};
 for(const reply of [()=>response({paragraphs:[],omit:[]}),()=>new Response('private-provider-body',{status:401}),()=>new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'private-body'}}]}))]){
 let calls=0;const agent=new LayoutAgent({settings,fetchImpl:async()=>{calls++;return reply();}});await assert.rejects(agent.format({text:source}),e=>!e.message.includes('private'));assert.equal(calls,1);
 }
});
test('停止取消在途请求，旧响应不能进入缓存或覆盖新请求',async()=>{
 const {LayoutAgent}=api(),controller=new AbortController();let finish,calls=0;const settings={public:()=>({enabled:true,baseURL:'https://example.com/v1',model:'custom'}),getKey:()=>''};
 const agent=new LayoutAgent({settings,fetchImpl:async()=>{calls++;if(calls===1)return new Promise(r=>finish=r);return response(plan);}});
 const pending=agent.format({text:source,signal:controller.signal});await new Promise(r=>setImmediate(r));controller.abort();await assert.rejects(pending,{name:'AbortError'});finish(response(plan));await new Promise(r=>setImmediate(r));await agent.format({text:source});assert.equal(calls,2);
});
test('未启用 agent 时本地自动合并断行，不发网络请求',async()=>{
 const {LayoutAgent}=api();const agent=new LayoutAgent({settings:{public:()=>({enabled:false})},fetchImpl:async()=>{throw new Error('must not call');}});const result=await agent.format({text:'本地断\n行。\n\n下一段。'});assert.equal(result.agent,false);assert.equal(result.text,'本地断行。\n\n下一段。');
});
test('同时等待相同页只请求一次，取消一个订阅不影响另一个，缓存有数量上限',async()=>{
 const {LayoutAgent}=api();let calls=0,finish;const settings={public:()=>({enabled:true,baseURL:'https://example.com/v1',model:'custom'}),getKey:()=>''},controller=new AbortController();
 const agent=new LayoutAgent({settings,maxEntries:1,fetchImpl:async()=>{calls++;if(calls===1)return new Promise(r=>finish=r);return response(plan);}});
 const a=agent.format({text:source,signal:controller.signal}),b=agent.format({text:source});await new Promise(r=>setImmediate(r));controller.abort();await assert.rejects(a,{name:'AbortError'});finish(response(plan));assert.equal((await b).agent,true);assert.equal(calls,1);
 await agent.format({text:source,url:'other'});assert.equal(agent.cache.size,1);await agent.format({text:source});assert.equal(calls,3);
});
