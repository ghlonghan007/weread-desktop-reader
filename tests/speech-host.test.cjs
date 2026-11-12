'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');
const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const {pathToFileURL}=require('node:url');const {createRequire}=require('node:module');
const hostPath=path.resolve('desktop/speech-host.cjs');
async function setup(t,{netFetch,readAhead,readAheadFactory}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weread-host-test-')),ipc=new EventEmitter();ipc.handlers=new Map();ipc.handle=(k,fn)=>ipc.handlers.set(k,fn);ipc.removeHandler=k=>ipc.handlers.delete(k);
 function contents(url){const wc=new EventEmitter();return Object.assign(wc,{mainFrame:{url},getURL:()=>url,isDestroyed:()=>false,send(){},setWindowOpenHandler(){}});}
 const app=new EventEmitter();app.getPath=()=>dir;
 const win={webContents:contents(pathToFileURL(path.resolve('desktop/shell.html')).href),isDestroyed:()=>false};
 const url='https://weread.qq.com/web/reader/book',view={webContents:contents(url),getBounds:()=>({width:1000,height:700})};view.webContents.getZoomFactor=()=>.8;let modal;
 class Window extends EventEmitter{constructor(options){super();this.options=options;this.webContents=contents('');this.webContents.setZoomMode=()=>{};this.webContents.setZoomFactor=()=>{};modal=this;}isDestroyed(){return this.destroyed===true;}loadURL(){return Promise.resolve();}loadFile(file){this.webContents.mainFrame.url=pathToFileURL(file).href;return Promise.resolve();}destroy(){this.destroyed=true;this.emit('closed');}show(){}focus(){}}
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(x=>x^0x55),decryptString:b=>Buffer.from(b).map(x=>x^0x55).toString()};
 const module={exports:{}},actualRequire=createRequire(hostPath);
 vm.runInNewContext(fs.readFileSync(hostPath,'utf8'),{module,exports:module.exports,require:name=>name==='electron'?{BrowserWindow:Window,ipcMain:ipc,safeStorage:secure,net:{fetch:netFetch}}:name==='./read-ahead.cjs'&&(readAhead||readAheadFactory)?{createReadAhead:readAheadFactory||(()=>readAhead)}:actualRequire(name),__dirname:path.dirname(hostPath),process,Buffer,DOMException,AbortController,setTimeout,clearTimeout});
 const host=module.exports.installSpeechHost({app,win,view,readerSession:{},status(){}});
 t.after(()=>{host.dispose();fs.rmSync(dir,{recursive:true,force:true});});
 const event=wc=>({sender:wc,senderFrame:wc.mainFrame});
 return {dir,ipc,host,url,view,win,event,modal:()=>modal};
}
test('网页及子帧不能读写密钥设置；本地设置界面只返回密钥存在状态',async(t)=>{
 const h=await setup(t),settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech');
 assert.equal((await settings(h.event(h.view.webContents),{action:'get'})).ok,false);
 h.host.openSettings();const modal=h.modal();
 const saved=await settings(h.event(modal.webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'private-test-only'});
 assert.equal(saved.ok,true);assert.equal(saved.hasKey,true);assert.equal(JSON.stringify(saved).includes('private-test-only'),false);
 const result=await speech(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(result.hasKey,true);assert.equal(JSON.stringify(result).includes('private-test-only'),false);
 assert.equal((await speech({sender:h.view.webContents,senderFrame:{url:h.url}},{action:'status',url:h.url})).ok,false);
 assert.equal((await speech(h.event(h.view.webContents),{action:'status',url:'https://example.com'})).ok,false);
 assert.equal(fs.readFileSync(path.join(h.dir,'speech-settings.json'),'utf8').includes('private-test-only'),false);
});
test('窗口退出注销受限IPC，不给后续窗口保留旧权限',async(t)=>{
 const h=await setup(t);h.host.dispose();assert.equal(h.ipc.handlers.size,0);
});
test('桌面试听使用Chromium网络栈以遵循系统代理，不回退到Node直连',async(t)=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('Node networking must not be used');};t.after(()=>{globalThis.fetch=originalFetch;});
 const requests=[];
 const h=await setup(t,{netFetch:async(url,options)=>{requests.push({url,redirect:options.redirect});return new Response(Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0]),{headers:{'content-type':'audio/mpeg'}});}});
 h.win.webContents.send=(channel,command)=>{if(channel==='reader:audio'&&command.type==='play')queueMicrotask(()=>h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:command.id,ok:true}));};
 h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fake-test-key'});
 const result=await settings(event,{action:'sample'});assert.equal(result.ok,true);
 assert.deepEqual(requests,[{url:'https://api.302.ai/302/audio/speech',redirect:'error'}]);
});
test('设置返回实际缓存字节与语速，非法语速不覆盖原设置',async t=>{
 const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 const before=await settings(event,{action:'get'});assert.equal(before.cacheBytes,0);assert.equal(before.rate,1);
 const bad=await settings(event,{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'',rate:99});assert.equal(bad.ok,false);
 assert.equal((await settings(event,{action:'get'})).engine,before.engine);
});

test('返回本机书架时停止后台定位检查，不留下取页窗口',async t=>{
 let observed;
 const h=await setup(t,{readAhead:async function*({signal}){observed=signal;await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));throw new DOMException('已取消','AbortError');}});
 const pending=h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'已核对正文。'});
 h.host.stop();assert.equal(observed.aborted,true);assert.equal((await pending).ok,false);
});
test('Agent 配置仅本地设置可改，正文 IPC 仅当前阅读主框架可调，密钥独立且不回显',async t=>{
 const calls=[],h=await setup(t,{netFetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0,1],joiners:['']}],omit:[]})}}]}));}});h.host.openSettings();
 const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents),layout=h.ipc.handlers.get('reader:layout');assert.equal(typeof layout,'function');
 assert.equal((await settings(h.event(h.view.webContents),{action:'save-layout',enabled:true,baseURL:'https://wrong.example/v1',model:'bad',apiKey:'private-wrong'})).ok,false);
 const saved=await settings(event,{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'custom-agent',apiKey:'independent-agent-key'});assert.equal(saved.ok,true);assert.equal(saved.hasKey,true);assert.equal(JSON.stringify(saved).includes('independent-agent-key'),false);
 assert.equal((await layout(h.event(h.win.webContents),{action:'format',url:h.url,text:'自编\n段落。',token:1})).ok,false);
 const result=await layout(h.event(h.view.webContents),{action:'format',url:h.url,text:'自编\n段落。',token:1,baseURL:'https://wrong.example/v1'});assert.equal(result.ok,true);assert.equal(result.text,'自编段落。');assert.equal(calls[0].url,'https://layout.example/v1/chat/completions');assert.equal(calls[0].options.headers.Authorization,'Bearer independent-agent-key');
});
test('启用正文 Agent 后检查预取仍只验证原始定位，不发送任何模型请求',async t=>{
 let network=0,anchor;const h=await setup(t,{netFetch:async()=>{network++;throw new Error('must not request');},readAhead:async function*(request){anchor=request.text;yield {number:2,url:request.url,text:'下一页原文。'};}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings');await settings(h.event(h.modal().webContents),{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'custom',apiKey:'fixture-only'});
 const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'原始断\n行。'});assert.equal(result.ok,true);assert.equal(anchor,'原始断\n行。');assert.equal(network,0);
});
test('保存后独立 Agent 测试不被书页配置通知触发的普通取消误杀',async t=>{
 let finish;const h=await setup(t,{netFetch:async()=>new Promise(resolve=>finish=()=>resolve(new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0,1],joiners:['']}],omit:[]})}}]}))))});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save-layout',enabled:true,baseURL:'https://agent.example/v1',model:'fixture',apiKey:'test-only'});const testing=settings(event,{action:'test-layout'});await new Promise(r=>setImmediate(r));
 await h.ipc.handlers.get('reader:layout')(h.event(h.view.webContents),{action:'cancel',url:h.url});await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'cancel',url:h.url});finish();assert.equal((await testing).ok,true);
});

test('已授权的自动翻页全导航保留缓存，普通导航仍取消',async t=>{const h=await setup(t,{readAhead:async function*(){}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech');await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'doubao',voice:'test',apiKey:'fake-test-key'});const event=h.event(h.view.webContents);await speech(event,{action:'begin',url:h.url,text:'第一页。',token:1});assert.equal((await speech(event,{action:'prepare-turn',url:h.url,token:1,auto:true,prebuffer:true})).ok,true);h.view.webContents.emit('did-start-navigation',{},h.url,false,true);const state=await speech(event,{action:'status',url:h.url});assert.equal(state.continuation.auto,true);await speech(event,{action:'cancel',url:h.url});assert.equal((await speech(event,{action:'status',url:h.url})).continuation,null);});

test('阅读排版失败只回退本地有序正文且不重试，设置测试仍严格报告错误',async t=>{let count=0;const h=await setup(t,{netFetch:async()=>{count++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({paragraphs:[{ids:[0],joiners:[]}],omit:[]})}}]}));}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);await settings(event,{action:'save-layout',enabled:true,baseURL:'https://layout.example/v1',model:'fixture',apiKey:'fixture-key'});const read=await h.ipc.handlers.get('reader:layout')(h.event(h.view.webContents),{action:'format',url:h.url,text:'第一段原文，\n第二段原文。',token:3});assert.equal(read.ok,true);assert.equal(read.agent,false);assert.equal(read.fallback,true);assert.equal(read.text.replace(/\s/g,''),'第一段原文，第二段原文。');assert.equal(count,1);const strict=await settings(event,{action:'test-layout'});assert.equal(strict.ok,false);assert.match(strict.error,/完整性/);assert.equal(count,2);});

test('独立预取检查复用同一临时租约读取到10页，结束后取消释放且不合成',async t=>{const requests=[];let network=0;const h=await setup(t,{netFetch:async()=>{network++;throw new Error('must not request');},readAhead:async function*(request){requests.push(request);for(let n=request.page+1;n<=request.last;n++)yield {number:n,url:request.url,text:`原文${n}。`};}});const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'原文1。'});assert.equal(result.ok,true);assert.equal(result.pages,9);assert.equal(requests.length,2);assert.equal(requests[1].page,6);assert.equal(requests[1].last,10);assert.equal(requests[1].text,'原文6。');assert.equal(requests[0].ownerSignal,requests[1].ownerSignal);assert.equal(requests[0].ownerSignal.aborted,true);assert.equal(network,0);});


test('后台取页使用普通隐藏窗口保留相同缩放，避免离屏Canvas渲染差异',async t=>{const h=await setup(t,{readAheadFactory:({open,close})=>async function*(request){const worker=await open(request.url,request.signal,request.ownerSignal);try{assert.notEqual(worker.options.webPreferences.offscreen,true);assert.equal(worker.options.show,false);assert.equal(worker.options.width,1000);assert.equal(worker.options.height,700);yield {number:2,url:request.url,text:'自编后页。'};}finally{close(worker);}}});const result=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'check-ahead',url:h.url,text:'自编当前页。'});assert.equal(result.ok,true,result.error);assert.equal(h.modal().isDestroyed(),true);});

test('仅本地主框架可提交拖动和进度，旧页/非法/网页请求拒绝且不生成',async t=>{const h=await setup(t),seek=h.ipc.handlers.get('reader:seek-audio');assert.equal(typeof seek,'function');const web=h.event(h.view.webContents),shell=h.event(h.win.webContents);assert.equal((await seek(web,{id:'x',seconds:1})).ok,false);assert.equal((await seek({sender:h.win.webContents,senderFrame:{url:h.win.webContents.mainFrame.url}},{id:'x',seconds:1})).ok,false);for(const request of [{id:'x',seconds:NaN},{id:'x',seconds:-1},{id:'old',seconds:5},null])assert.equal((await seek(shell,request)).ok,false);h.ipc.emit('reader:audio-progress',web,{id:'x',time:1,duration:2});});

test('真实IPC链路发布本页秒数，可信拖动转发固定命令且停止注销进度监听',async t=>{const {wave}=require('./helpers/audio.cjs'),sent=[];const h=await setup(t,{netFetch:async()=>new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{data:wave(10).toString('base64'),mimeType:'audio/wav'}}]}}]}))});h.win.webContents.send=(channel,value)=>sent.push({channel,value});h.view.webContents.send=(channel,value)=>sent.push({channel,value});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),speech=h.ipc.handlers.get('reader:speech'),event=h.event(h.view.webContents);await settings(h.event(h.modal().webContents),{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture-only'});await speech(event,{action:'begin',url:h.url,text:'自编测试。',token:1});const playing=speech(event,{action:'speak',url:h.url,token:1,index:0});while(!sent.some(c=>c.channel==='reader:audio'&&c.value.type==='play'))await new Promise(r=>setImmediate(r));const audio=sent.find(c=>c.channel==='reader:audio'&&c.value.type==='play').value;h.ipc.emit('reader:audio-progress',h.event(h.win.webContents),{id:audio.id,time:3,duration:10,paused:false});const timeline=sent.filter(c=>c.channel==='reader:timeline').at(-1).value;assert.equal(timeline.elapsed,3);assert.equal(timeline.duration,10);const seek=await h.ipc.handlers.get('reader:seek-audio')(h.event(h.win.webContents),{id:timeline.id,seconds:4});assert.equal(seek.ok,true);const command=sent.filter(c=>c.channel==='reader:panel-command').at(-1).value;assert.equal(command.action,'seek-audio');assert.equal(command.seconds,4);const lyrics=sent.filter(c=>c.channel==='reader:lyrics').at(-1)?.value;assert.equal(lyrics?.cues[0].text,'自编测试。');const click=await h.ipc.handlers.get('reader:seek-audio')(h.event(h.win.webContents),{id:timeline.id,index:0});assert.equal(click.ok,true);const jump=sent.filter(c=>c.channel==='reader:panel-command').at(-1).value;assert.equal(jump.index,0);assert.equal(Object.hasOwn(jump,'seconds'),false);await speech(event,{action:'cancel',url:h.url});await playing;h.host.dispose();assert.equal(h.ipc.listenerCount('reader:audio-progress'),0);});

test('无效Breeze预设在任何配置写入前拒绝，网页不能读取资源目录或选择表',async t=>{const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents),before=await settings(event,{action:'get'});const bad=await settings(event,{action:'save',engine:'breeze',model:'doubao',voice:'test',breezeRoot:'/invalid',breezeVoiceId:'not-a-preset',apiKey:''});assert.equal(bad.ok,false);assert.match(bad.error,/预设/);const after=await settings(event,{action:'get'});assert.equal(after.breeze.voiceId,before.breeze.voiceId);const speech=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(speech.breezeVoice.id,'original');assert.equal(Object.hasOwn(speech.breezeVoice,'root'),false);assert.equal(Object.hasOwn(speech.breezeVoice,'voices'),false);});

test('Breeze云端保存和连接走独立密钥，302配置保留且网页只见当前音色状态',async t=>{const requests=[],h=await setup(t,{netFetch:async(url,init)=>{requests.push({url,init});return new Response(JSON.stringify({voice_id:'voc_xeh3w54cqvnp',name:'连接测试音色'}),{headers:{'content-type':'application/json'}});}});h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);await settings(event,{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture302-only'});const saved=await settings(event,{action:'save',engine:'breeze-api',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'',breezeAPIKey:'fixture-breeze-only',breezeAPIVoice:'voc_xeh3w54cqvnp'});assert.equal(saved.ok,true);assert.equal(saved.model,'gemini-3.8-flash-tts');assert.equal(saved.voice,'Kore');assert.equal(saved.breezeAPI.hasKey,true);assert.equal(JSON.stringify(saved).includes('fixture-breeze-only'),false);assert.equal((await settings(event,{action:'check-breeze-api'})).ok,true);assert.equal(requests[0].init.headers['xi-api-key'],'fixture-breeze-only');assert.equal(requests[0].init.headers.Authorization,undefined);const state=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});assert.equal(state.engine,'breeze-api');assert.equal(state.voice,'voc_xeh3w54cqvnp');assert.equal(state.model,'breeze-tts-2');assert.equal(JSON.stringify(state).includes('fixture-'),false);await settings(event,{action:'clear-key',engine:'breeze-api'});assert.equal((await settings(event,{action:'get'})).breezeAPI.hasKey,false);assert.equal((await settings(event,{action:'get'})).hasKey,true);});
test('无效全局配置不得先覆盖独立Breeze API密钥',async t=>{const h=await setup(t);h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings');const result=await settings(h.event(h.modal().webContents),{action:'save',engine:'breeze-api',model:'bad/model',voice:'Kore',breezeAPIKey:'fixture-do-not-save',breezeAPIVoice:'voc_xeh3w54cqvnp'});assert.equal(result.ok,false);assert.equal(fs.existsSync(path.join(h.dir,'breeze-api-settings.json')),false);});
test('Meoo云端独立加密保存Cookie、连接检查、试听与清理互不污染其他渠道',async t=>{
 const audio=Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0]),requests=[];
 const h=await setup(t,{netFetch:async(url,init={})=>{
  requests.push({url,init});
  if(url==='https://meoo.com/api/v1/ai-studio/assets/counts')return new Response(JSON.stringify({success:true,data:{all:2}}),{headers:{'content-type':'application/json'}});
  if(url==='https://meoo.com/api/v1/ai-studio/capabilities')return new Response(JSON.stringify({success:true,data:{kinds:[{kind:'speech',models:[{id:'qwen-audio-3.0-tts-plus',label:'Qwen TTS 3.0 Plus',inputProfiles:{'audio-speech':{params:[{key:'voice',options:[{value:'female-warm',label:'温暖女声'}]}]}}}]}]}}),{headers:{'content-type':'application/json'}});
  if(url==='https://meoo.com/api/v1/ai-studio/tasks'&&init.method==='POST')return new Response(JSON.stringify({success:true,data:{id:'501',status:'succeeded',resultUrls:['https://g.cdn.meoo.host/no-project/ai-audio/speech-501.mp3']}}),{headers:{'content-type':'application/json'}});
  if(url==='https://g.cdn.meoo.host/no-project/ai-audio/speech-501.mp3')return new Response(audio,{headers:{'content-type':'audio/mpeg'}});
  throw new Error('unexpected '+url);
 }});
 h.win.webContents.send=(channel,command)=>{if(channel==='reader:audio'&&command.type==='play')queueMicrotask(()=>h.ipc.emit('reader:audio-complete',h.event(h.win.webContents),{id:command.id,ok:true}));};
 h.host.openSettings();const settings=h.ipc.handlers.get('reader:speech-settings'),event=h.event(h.modal().webContents);
 await settings(event,{action:'save',engine:'302',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'fixture302-only'});
 const saved=await settings(event,{action:'save',engine:'meoo',model:'gemini-3.8-flash-tts',voice:'Kore',apiKey:'',meooCookie:'sid=fixture-meoo-only',meooModel:'qwen-audio-3.0-tts-plus',meooVoice:'female-warm'});
 assert.equal(saved.ok,true);
 assert.equal(saved.meoo.hasKey,true);
 assert.equal(JSON.stringify(saved).includes('fixture-meoo-only'),false);
 assert.equal((await settings(event,{action:'check-meoo'})).ok,true);
 assert.equal((await settings(event,{action:'sample'})).ok,true);
 assert.equal(requests.at(-1).init.headers?.Cookie,undefined);
 const state=await h.ipc.handlers.get('reader:speech')(h.event(h.view.webContents),{action:'status',url:h.url});
 assert.equal(state.engine,'meoo');
 assert.equal(state.model,'qwen-audio-3.0-tts-plus');
 assert.equal(state.voice,'female-warm');
 assert.equal(state.voiceName,'温暖女声');
 assert.equal(Object.hasOwn(state,'models'),false);
 assert.equal(JSON.stringify(state).includes('fixture-'),false);
 const badSave=await settings(event,{action:'save',engine:'meoo',model:'bad/model',voice:'Kore',meooCookie:'sid=should-not-overwrite',meooModel:'qwen-audio-3.0-tts-plus',meooVoice:'female-warm'});
 assert.equal(badSave.ok,false);
 await settings(event,{action:'clear-key',engine:'meoo'});
 const afterClear=await settings(event,{action:'get'});
 assert.equal(afterClear.meoo.hasKey,false);
 assert.equal(afterClear.hasKey,true);
});
