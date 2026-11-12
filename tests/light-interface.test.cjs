'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');const {parseHTML}=require('linkedom');
async function shell(){const {document}=parseHTML(fs.readFileSync('desktop/shell.html','utf8'));const events={},calls=[];const reader={onContext:f=>events.context=f,onPanel:f=>events.panel=f,onCache:f=>events.cache=f,onStatus:f=>events.status=f,getContext:async()=>({ok:true,mode:'home',books:[],rate:1,panel:null}),setZoom:async value=>{calls.push({action:'zoom',value});return {ok:true};},openBook:async url=>{calls.push({action:'open',url});return {ok:true};},navigate:async action=>{calls.push({action});return true;},openSpeechSettings:async()=>{},openPreview:async()=>({ok:true}),panelCommand:async c=>{calls.push(c);return {ok:true};}};const context={document,window:{reader},Intl,Date,URL,setInterval:()=>0,clearInterval(){}};vm.runInNewContext(fs.readFileSync('desktop/shell.js','utf8'),context);await new Promise(r=>setImmediate(r));return {document,events,calls,click:id=>document.getElementById(id).onclick()};}
test('底部一键准备朗读取消人工核对，排版时禁用重复开始，暂停继续互斥',async()=>{
 const h=await shell(),panel={url:'https://weread.qq.com/web/reader/test',state:'idle',ready:false,text:'',rate:1,voices:[],cloud:true,model:'gemini-3.8-flash-tts',voice:'Kore'};
 h.events.context({mode:'reader',books:[],rate:1,loading:false});h.events.panel(panel);assert.equal(Boolean(h.document.getElementById('confirmed')),false);assert.equal(h.document.getElementById('start').disabled,false);await h.click('start');assert.equal(h.calls.at(-1).action,'start');
 h.events.panel({...panel,state:'formatting'});assert.equal(h.document.getElementById('start').disabled,true);assert.match(h.document.getElementById('phase').textContent,/排版|整理/);
 h.events.panel({...panel,ready:true,text:'自编正文。',state:'speaking'});assert.equal(h.document.getElementById('pause').disabled,false);assert.equal(h.document.getElementById('resume').disabled,true);
 h.events.panel({...panel,ready:true,state:'paused'});assert.equal(h.document.getElementById('resume').disabled,false);assert.equal(h.document.getElementById('pause').disabled,true);
});
test('最近书籍来自实际状态，标题以文本显示且可重新打开',async()=>{
 const h=await shell();assert.equal(typeof h.events.context,'function');h.events.context({mode:'home',books:[{title:'<img src=x onerror=alert(1)>',author:'测试作者',url:'https://weread.qq.com/web/reader/test',openedAt:Date.now()}],rate:1});
 assert.equal(h.document.querySelector('[onerror]'),null);assert.match(h.document.getElementById('books').textContent,/测试作者/);assert.equal(h.document.querySelectorAll('.book-card').length,1);
 await h.document.querySelector('.book-card').onclick();assert.equal(h.calls.at(-1).url,'https://weread.qq.com/web/reader/test');
});
async function settings(hasKey=true,systemSpeech,agentRequest,extra={}){const {document}=parseHTML(fs.readFileSync('desktop/settings.html','utf8'));for(const select of document.querySelectorAll('select'))Object.defineProperty(select,'value',{value:select.querySelector('option')?.getAttribute('value')||'',writable:true});const calls=[];let saved={engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',hasKey,rate:1,cacheBytes:0,...extra};const window={speechSynthesis:systemSpeech,speechSettings:{request:async request=>{calls.push(request);if(request.action.includes('layout')&&agentRequest)return agentRequest(request);if(request.action==='save')saved={...saved,...request,hasKey:hasKey||!!request.apiKey};return {ok:true,...saved};}}};vm.runInNewContext(fs.readFileSync('desktop/settings.js','utf8'),{window,document,Intl,Date,SpeechSynthesisUtterance:class{constructor(text){this.text=text;}}});await new Promise(r=>setImmediate(r));return {document,calls};}
test('浅色语音预设会配对模型与音色，保存时不会把已有密钥回填',async()=>{
 const h=await settings();const preset=h.document.getElementById('preset');assert.ok(preset);assert.equal(preset.value,'gemini-3.8-flash-tts');assert.equal(h.document.getElementById('key').value,'');
 preset.value='doubao';preset.onchange();await h.document.getElementById('settings').onsubmit({preventDefault(){},submitter:h.document.getElementById('save')});
 const save=h.calls.find(c=>c.action==='save');assert.equal(save.model,'doubao');assert.match(save.voice,/zh_male_/);assert.equal(save.apiKey,'');
});
test('未配置密钥时试听明确阻止，不发送计费 sample 请求',async()=>{
 const h=await settings(false);await h.document.getElementById('sample').onclick();assert.equal(h.calls.some(c=>c.action==='sample'),false);assert.match(h.document.getElementById('status').textContent,/密钥|API Key/);
});

test('系统声音试听使用本机语音，不发送云端计费请求',async()=>{
 const spoken=[];const synth={getVoices:()=>[{lang:'zh-CN',name:'本机测试声',localService:true}],cancel(){},resume(){},speak(u){spoken.push(u);queueMicrotask(()=>u.onend());}};const h=await settings(true,synth);h.document.getElementById('engine-system').onchange();await h.document.getElementById('sample').onclick();assert.equal(spoken.length,1);assert.equal(h.calls.some(c=>c.action==='sample'),false);assert.match(h.document.getElementById('status').textContent,/试听播放完成/);
});
test('Agent 配置有独立 Base URL、模型和密钥入口，不保存到语音配置',async()=>{
 const h=await settings(),d=h.document;for(const id of ['agent-base','agent-model','agent-key','agent-enabled','save-agent'])assert.equal(Boolean(d.getElementById(id)),true);
 d.getElementById('agent-base').value='https://custom.example/v1';d.getElementById('agent-model').value='user-model';d.getElementById('agent-key').value='agent-key-test';d.getElementById('agent-enabled').checked=true;
 await d.getElementById('agent-form').onsubmit({preventDefault(){},submitter:d.getElementById('save-agent')});const save=h.calls.find(c=>c.action==='save-layout');assert.equal(save.baseURL,'https://custom.example/v1');assert.equal(save.model,'user-model');assert.equal(save.apiKey,'agent-key-test');assert.equal(h.calls.some(c=>c.action==='save'),false);assert.equal(d.getElementById('key').value,'');
});

test('测试排版在保存完成后仍保持忙碌，重复点击只提交一次模型请求',async()=>{
 const pending=[],config={ok:true,enabled:true,baseURL:'https://agent.example/v1',model:'fixture',hasKey:true};
 const h=await settings(true,undefined,request=>request.action==='test-layout'?new Promise(resolve=>pending.push(resolve)):Promise.resolve(config)),button=h.document.getElementById('test-agent');
 const first=button.onclick();await new Promise(r=>setImmediate(r));const disabled=button.disabled,second=button.onclick();await new Promise(r=>setImmediate(r));const count=h.calls.filter(c=>c.action==='test-layout').length;
 for(const resolve of pending)resolve({ok:true,text:'自编示例。'});await Promise.all([first,second]);assert.equal(disabled,true);assert.equal(count,1);assert.equal(button.disabled,false);
});

test('正文缩放比例来自偏好，缩小和恢复仅发送受限动作',async()=>{
 const h=await shell();for(const id of ['zoom-out','zoom-reset','zoom-in'])assert.equal(Boolean(h.document.getElementById(id)),true);h.events.context({mode:'reader',loading:false,books:[],rate:1,zoom:.8});assert.equal(h.document.getElementById('zoom-reset').textContent,'80%');await h.click('zoom-out');assert.deepEqual(h.calls.at(-1),{action:'zoom',value:'out'});await h.click('zoom-reset');assert.equal(h.calls.at(-1).value,'reset');h.events.context({mode:'reader',zoom:.5});assert.equal(h.document.getElementById('zoom-out').disabled,true);
});

test('本地 Breeze 可选、资源可配置，试听不要求302密钥且云端字段保留',async()=>{const h=await settings(false),d=h.document;assert.ok(d.getElementById('engine-breeze'));assert.ok(d.getElementById('breeze-root'));d.getElementById('breeze-root').value='/test/runtime';d.getElementById('engine-breeze').onchange();await d.getElementById('sample').onclick();const save=h.calls.find(c=>c.action==='save');assert.equal(save.engine,'breeze');assert.equal(save.breezeRoot,'/test/runtime');assert.equal(save.model,'gemini-3.8-flash-tts');assert.equal(save.voice,'Kore');assert.equal(h.calls.some(c=>c.action==='sample'),true);});

test('缓存进度显示真实目标与完成页',async()=>{const h=await shell();assert.ok(h.document.getElementById('cache-status'));assert.ok(h.document.getElementById('play-now'));assert.ok(h.document.getElementById('prebuffer'));assert.equal(typeof h.events.cache,'function');h.events.context({mode:'reader',loading:false,books:[],rate:1});h.events.cache({current:1,last:6,readyPages:[1,2],knownPages:4,waiting:true});assert.match(h.document.getElementById('cache-status').textContent,/2.*6/);assert.equal(h.document.getElementById('play-now').hidden,true);});

test('设置页显示20项声音描述，试听提交所选Breeze ID并保留302音色',async()=>{const voices=require('../desktop/breeze-voices.cjs').publicVoices(),h=await settings(true,undefined,undefined,{engine:'breeze',breeze:{root:'/test/runtime',voiceId:'original',voices}}),d=h.document,select=d.getElementById('breeze-voice');assert.ok(select);assert.equal(select.querySelectorAll('option').length,21);select.value='night-f';select.onchange();assert.match(d.getElementById('breeze-voice-description').textContent,/夜|安静/);await d.getElementById('sample').onclick();const save=h.calls.find(c=>c.action==='save');assert.equal(save.breezeVoiceId,'night-f');assert.equal(save.voice,'Kore');assert.equal(save.model,'gemini-3.8-flash-tts');assert.ok(h.calls.some(c=>c.action==='sample'));});
test('播放台显示所选Breeze预设名称',async()=>{const h=await shell();h.events.context({mode:'reader',loading:false,books:[]});h.events.panel({engine:'breeze',cloud:true,voiceName:'夜读女声',state:'idle',ready:false,text:'',voices:[]});assert.match(h.document.getElementById('voice-chip').textContent,/夜读女声/);});

test('缓存策略始终可见，逐段完成和预取错误持续显示',async()=>{const h=await shell();h.events.context({mode:'reader',loading:false,books:[]});assert.match(h.document.getElementById('cache-policy')?.textContent||'',/后5页.*第4页.*第10页/);h.events.cache({current:1,last:6,readyPages:[1],knownPages:3,readySegments:4,totalSegments:8,waiting:true,blocked:true,error:'后台定位失败'});const text=h.document.getElementById('cache-status').textContent;assert.match(text,/4\/8.*段/);assert.match(text,/后台定位失败/);});
test('Breeze云端设置有独立密钥与voice_id，保存不覆盖302字段',async()=>{const h=await settings(true,undefined,undefined,{breezeAPI:{voice:'voc_xeh3w54cqvnp',hasKey:true}}),d=h.document;assert.ok(d.getElementById('engine-breeze-api'));d.getElementById('engine-breeze-api').onchange();d.getElementById('breeze-api-key').value='fixture-api-key';d.getElementById('breeze-api-voice').value='voc_other';await d.getElementById('settings').onsubmit({preventDefault(){},submitter:d.getElementById('save')});const save=h.calls.find(c=>c.action==='save');assert.equal(save.engine,'breeze-api');assert.equal(save.breezeAPIKey,'fixture-api-key');assert.equal(save.breezeAPIVoice,'voc_other');assert.equal(save.apiKey,'');assert.equal(save.voice,'Kore');assert.equal(d.getElementById('breeze-api-key').value,'');});
test('页面锁定时禁用导航与缩放，保留停止并显示锁定状态',async()=>{const h=await shell();h.events.context({mode:'reader',loading:false,books:[],zoom:.5,locked:true,canBack:true,canForward:true});h.events.panel({state:'speaking',ready:true,text:'正文。',voices:[],auto:true,rate:1});for(const id of ['back','forward','reload','zoom-out','zoom-in','zoom-reset','home'])assert.equal(h.document.getElementById(id).disabled,true,id);assert.equal(h.document.getElementById('url').readOnly,true);assert.equal(h.document.getElementById('stop').disabled,false);assert.match(h.document.getElementById('page-lock-state')?.textContent||'',/已锁定/);});
test('傻瓜式主按钮根据状态朗读暂停继续，额外准备按钮默认隐藏',async()=>{const h=await shell();h.events.context({mode:'reader',loading:false,books:[]});for(const id of ['inspect','pause','resume','check-ahead','prebuffer','auto'])assert.equal(h.document.getElementById(id).hasAttribute('hidden')||h.document.getElementById(id).closest('[hidden]')!==null,true,id);h.events.panel({state:'speaking',ready:true,text:'正文。',voices:[]});assert.equal(h.document.getElementById('start').disabled,false);assert.match(h.document.getElementById('start').textContent,/暂停/);await h.click('start');assert.equal(h.calls.at(-1).action,'pause');h.events.panel({state:'paused',ready:true,text:'正文。',voices:[]});await h.click('start');assert.equal(h.calls.at(-1).action,'resume');h.events.panel({state:'idle',ready:true,text:'正文。',voices:[]});await h.click('start');assert.equal(h.calls.at(-1).action,'start');});
test('停止听书解除锁页后，书架按钮恢复可用',async()=>{const h=await shell();h.events.context({mode:'reader',locked:true});assert.equal(h.document.getElementById('home').disabled,true);h.events.context({mode:'reader',locked:false});assert.equal(h.document.getElementById('home').disabled,false);});
test('Meoo云端支持模型联动音色、独立Cookie保存不回填且播放台显示渠道音色',async()=>{
 const h=await settings(true,undefined,undefined,{meoo:{model:'qwen-audio-3.0-tts-plus',voice:'female-warm',hasKey:false}}),d=h.document;
 assert.ok(d.getElementById('engine-meoo'));
 d.getElementById('engine-meoo').onchange();
 // Unconfigured Meoo blocks paid sample request
 await d.getElementById('sample').onclick();
 assert.equal(h.calls.some(c=>c.action==='sample'),false);
 assert.match(d.getElementById('status').textContent,/Meoo Cookie/);
 // Switching model updates voice options automatically
 d.getElementById('meoo-model').value='qwen-audio-3.0-tts-flash';
 d.getElementById('meoo-model').onchange();
 assert.equal(d.getElementById('meoo-voice').value,'female-natural');
 d.getElementById('meoo-cookie').value='sid=fixture-cookie';
 await d.getElementById('settings').onsubmit({preventDefault(){},submitter:d.getElementById('save')});
 const save=h.calls.findLast(c=>c.action==='save');
 assert.equal(save.engine,'meoo');
 assert.equal(save.meooCookie,'sid=fixture-cookie');
 assert.equal(save.meooModel,'qwen-audio-3.0-tts-flash');
 assert.equal(save.meooVoice,'female-natural');
 assert.equal(save.voice,'Kore');
 assert.equal(d.getElementById('meoo-cookie').value,'');

 const s=await shell();
 s.events.context({mode:'reader',loading:false,books:[]});
 s.events.panel({engine:'meoo',cloud:true,voice:'female-warm',voiceName:'温暖女声',state:'idle',ready:false,text:'',voices:[]});
 assert.match(s.document.getElementById('voice-chip').textContent,/Meoo 云端 · 温暖女声/);
 assert.match(s.document.getElementById('status-voice').textContent,/CH MEOO-CLOUD/);
});
