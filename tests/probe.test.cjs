const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const vm=require('node:vm');const {parseHTML}=require('linkedom');
function setup({preload=false,origin='https://weread.qq.com',html,nativeOCR,nativeSpeech,nativePublish,nativeLayout,systemVoices}={}){
 const {document,HTMLElement}=parseHTML(html||'<html><body><main class="readerChapterContent">第一句。第二句。</main><button class="readerFooter_button">下一页</button></body></html>');
 HTMLElement.prototype.getClientRects=()=>[{}];
 HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:800,height:600});
 let panel;const create=document.createElement.bind(document);
 document.createElement=(...args)=>{const el=create(...args);if(args[0]==='div'){const attach=el.attachShadow.bind(el);el.attachShadow=(o)=>panel=attach(o);}return el;};
 let time=0,timers=[],observer;const spoken=[];
 const synth={paused:false,getVoices:()=>systemVoices||[{lang:'zh-CN',name:'本地测试声',localService:true}],addEventListener(){},
  cancel(){},pause(){this.paused=true;},resume(){this.paused=false;},speak(u){spoken.push(u);}};
 const events={};
 const context={WeReadNativeOCR:nativeOCR,WeReadNativeSpeech:nativeSpeech,WeReadPublishPanel:nativePublish,WeReadNativeLayout:nativeLayout,document,location:{origin,pathname:'/web/reader/test',href:'https://weread.qq.com/web/reader/test'},
  window:{innerWidth:1200,innerHeight:800,speechSynthesis:synth,requestAnimationFrame:fn=>fn(),addEventListener(name,callback){events[name]=callback;}},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
  MutationObserver:class{constructor(callback){observer=callback;}observe(){} disconnect(){}},getComputedStyle:()=>({display:'block',visibility:'visible'}),
  Date:{now:()=>time},setTimeout:fn=>{timers.push(fn);return fn;},clearTimeout:fn=>{timers=timers.filter(x=>x!==fn);}};
 vm.createContext(context);
 if(preload){vm.runInContext(fs.readFileSync('desktop/reader-preload.cjs','utf8'),context);events.DOMContentLoaded?.();}
 else for(const file of ['core','adapter','ocr-layout','probe'])vm.runInContext(fs.readFileSync(`extension/${file}.js`,'utf8'),context);
 // The DOM shim does not implement select value auto-selection.
 if(panel)Object.defineProperty(panel.getElementById('voice'),'value',{value:'0',writable:true});
 const click=id=>panel.getElementById(id).onclick();
 const start=()=>{click('inspect');panel.getElementById('confirmed').checked=true;click('start');};
 return {panel,context,document,synth,spoken,events,click,start,mutate(){observer?.();},tick(){time+=250;const next=timers;timers=[];next.forEach(fn=>fn());}};
}
test('阅读受限时发布访问状态，朗读中页面受限立即停止并保留原因',async()=>{const states=[],h=setup({nativePublish:value=>states.push(value)});await h.click('inspect');h.panel.getElementById('confirmed').checked=true;await h.click('start');const blocked=h.document.createElement('div');blocked.textContent='请先登录';h.document.body.append(blocked);h.mutate();assert.equal(states.at(-1).state,'idle');assert.equal(states.at(-1).accessBlocked,true);assert.match(states.at(-1).status,/登录|权限/);blocked.remove();await h.click('inspect');assert.equal(states.at(-1).accessBlocked,false);});
test('打开受限书页时发布访问状态',async()=>{const states=[],h=setup({html:'<html><body><div>试读结束</div></body></html>',nativePublish:value=>states.push(value)});await h.click('inspect');assert.equal(states.at(-1).accessBlocked,true);});
test('暂停期间 end 后继续，恢复底层语音队列',()=>{
 const h=setup();h.start();h.click('pause');h.spoken[0].onend();h.click('resume');
 assert.equal(h.spoken.length,2);assert.equal(h.synth.paused,false);
});
test('暂停后停止并重新开始，可以播放',()=>{
 const h=setup();h.start();h.click('pause');h.click('stop');h.start();assert.equal(h.synth.paused,false);
});
test('跨章仅 URL 变化而正文尚未更新时不得重读旧文',()=>{
 const h=setup();h.start();h.panel.getElementById('auto').checked=true;
 h.document.querySelector('button').onclick=()=>{h.context.location.href+='new';};
 h.spoken[0].onend();h.spoken[1].onend();
 for(let i=0;i<8;i++)h.tick();assert.equal(h.spoken.length,2);
 h.document.querySelector('main').textContent='新的章节。';
 for(let i=0;i<6;i++)h.tick();assert.equal(h.spoken.length,3);assert.equal(h.spoken[2].text,'新的章节。');
});
test('停止后旧试听事件不覆盖当前状态',()=>{
 const h=setup();h.click('sample');const old=h.spoken[0];h.click('stop');old.onend();
 assert.equal(h.panel.getElementById('status').textContent,'已停止');
});

test('桌面生成 preload 在隔离环境中注入朗读面板',()=>{
 const h=setup({preload:true});assert.ok(h.panel);h.start();assert.equal(h.spoken[0].text,'第一句。');
 assert.equal(h.context.require,undefined);assert.equal(h.context.window.reader,undefined);
});
test('桌面生成 preload 不向登录域注入朗读面板',()=>{
 const h=setup({preload:true,origin:'https://open.weixin.qq.com'});assert.equal(h.panel,undefined);
});
test('手动页面操作使旧句子回调失效',()=>{
 const h=setup();h.start();const old=h.spoken[0];
 const event=h.document.createEvent('Event');event.initEvent('click',true,true);Object.defineProperty(event,'isTrusted',{value:true});
 h.document.dispatchEvent(event);old.onend();assert.equal(h.spoken.length,1);
 assert.match(h.panel.getElementById('status').textContent,/页面操作已停止/);
});
test('翻页无可靠更新时超时停止，不再盲点下一页',()=>{
 const h=setup();let turns=0;h.document.querySelector('button').onclick=()=>turns++;
 h.start();h.panel.getElementById('auto').checked=true;h.spoken[0].onend();h.spoken[1].onend();
 for(let i=0;i<45;i++)h.tick();assert.equal(turns,1);assert.match(h.panel.getElementById('status').textContent,/翻页未得到可靠确认/);
});

test('图像正文可走本机OCR并使用识别结果朗读',async()=>{
 const h=setup({html:'<html><body><main class="readerChapterContent"><h2>第二章</h2><canvas></canvas><button>下一页</button></main></body></html>',nativeOCR:async()=>({ok:true,hash:'page1',lines:[{text:'这是识别后的正文。',x:.1,y:.8,width:.7,height:.05}]})});
 await h.click('inspect');assert.match(h.panel.getElementById('preview').value,/识别后的正文/);
 h.panel.getElementById('confirmed').checked=true;h.click('start');assert.equal(h.spoken[0].text,'这是识别后的正文。');
});
test('OCR识别期间停止后不得覆盖结果',async()=>{
 let complete;const h=setup({html:'<html><body><main class="readerChapterContent"><canvas></canvas></main></body></html>',nativeOCR:()=>new Promise(resolve=>complete=resolve)});
 const pending=h.click('inspect');await Promise.resolve();await Promise.resolve();h.click('stop');
 complete({ok:true,hash:'old',lines:[{text:'旧的正文。',x:.1,y:.8,width:.5,height:.05}]});await pending;
 assert.equal(h.panel.getElementById('preview').value,'');assert.equal(h.panel.getElementById('status').textContent,'已停止');
});
test('同URL同DOM但截图像素变化时丢弃旧OCR结果',async()=>{
 const h=setup({html:'<html><body><main class="readerChapterContent"><canvas></canvas></main></body></html>',nativeOCR:async request=>request.verify?{ok:true,hash:'new'}:{ok:true,hash:'old',lines:[{text:'旧正文。',x:.1,y:.8,width:.5,height:.05}]}});
 await h.click('inspect');assert.equal(h.panel.getElementById('preview').value,'');assert.match(h.panel.getElementById('status').textContent,/画面已变化/);
});
test('目录遮挡正文时不发起 OCR，识别途中打开目录会丢弃结果',async()=>{let resolve,calls=0;const html='<html><body><main class="readerChapterContent"><canvas></canvas></main><div class="readerCatalog" hidden>目录</div></body></html>',h=setup({html,nativeOCR:()=>{calls++;return new Promise(r=>resolve=r);}}),root=h.document.querySelector('main'),catalog=h.document.querySelector('.readerCatalog');root.getBoundingClientRect=()=>({x:0,y:0,left:0,top:0,right:800,bottom:600,width:800,height:600});catalog.getBoundingClientRect=()=>({left:600,top:0,right:900,bottom:600,width:300,height:600});catalog.removeAttribute('hidden');await h.click('inspect');assert.equal(calls,0);assert.match(h.panel.getElementById('status').textContent,/关闭目录/);catalog.setAttribute('hidden','');const pending=h.click('inspect');await new Promise(r=>setImmediate(r));assert.equal(calls,1);catalog.removeAttribute('hidden');resolve({ok:true,hash:'same',lines:[{text:'带目录的内容。',x:.1,y:.8,width:.5,height:.05}]});await pending;assert.equal(h.panel.getElementById('preview').value,'');assert.match(h.panel.getElementById('status').textContent,/页面发生变化/);});
test('OCR检查完成后手动翻页必须取消预览确认',async()=>{
 const h=setup({html:'<html><body><main class="readerChapterContent"><canvas></canvas></main></body></html>',nativeOCR:async()=>({ok:true,hash:'page',lines:[{text:'正文。',x:.1,y:.8,width:.5,height:.05}]})});
 await h.click('inspect');h.panel.getElementById('confirmed').checked=true;
 const event=h.document.createEvent('Event');event.initEvent('click',true,true);Object.defineProperty(event,'isTrusted',{value:true});h.document.dispatchEvent(event);
 assert.equal(h.panel.getElementById('confirmed').checked,false);h.click('start');assert.equal(h.spoken.length,0);
});
test('302合成等待期间停止后，旧音频结果不推进朗读或翻页',async()=>{
 const requests=[];let finish;
 const h=setup({nativeSpeech:async request=>{requests.push(request);if(request.action==='status')return {ok:true,engine:'302',hasKey:true};if(request.action==='speak')return new Promise(resolve=>finish=resolve);return {ok:true};}});
 await new Promise(resolve=>setImmediate(resolve));await h.click('inspect');h.panel.getElementById('confirmed').checked=true;h.click('start');
 await new Promise(resolve=>setImmediate(resolve));assert.ok(requests.some(r=>r.action==='begin'));assert.ok(requests.some(r=>r.action==='speak'));assert.equal(h.spoken.length,0);
 h.click('stop');finish({ok:true});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.panel.getElementById('status').textContent,'已停止');
});
test('302错误展示给用户且不悄悄切换系统声音',async()=>{
 const h=setup({nativeSpeech:async request=>request.action==='status'?{ok:true,engine:'302',hasKey:false}:{ok:false,error:'请填写 302 API Key。'}});
 await new Promise(resolve=>setImmediate(resolve));await h.click('inspect');h.panel.getElementById('confirmed').checked=true;h.click('start');await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.panel.getElementById('status').textContent,/API Key/);assert.equal(h.spoken.length,0);
});
test('检查预取需确认正文，单独检查不调用计费朗读',async()=>{
 const requests=[];const h=setup({nativeSpeech:async request=>{requests.push(request);return request.action==='status'?{ok:true,engine:'302',hasKey:false}:{ok:true};}});
 await new Promise(resolve=>setImmediate(resolve));await h.click('inspect');await h.click('check-ahead');
 assert.equal(requests.filter(r=>r.action==='check-ahead').length,0);
 h.panel.getElementById('confirmed').checked=true;await h.click('check-ahead');
 assert.equal(requests.filter(r=>r.action==='check-ahead').length,1);assert.equal(requests.some(r=>['speak','begin','sample'].includes(r.action)),false);
 assert.match(h.panel.getElementById('status').textContent,/预取.*验证|验证.*预取/);
});
test('画布页的无语义篇名不能跳过 OCR，朗读只使用确认后的识别正文',async()=>{
 const requests=[];
 const h=setup({html:'<html><body><article><main class="readerChapterContent"><div>引言 看见改变</div></main><canvas></canvas></article></body></html>',nativeOCR:async request=>{requests.push(request);return {ok:true,hash:'stable-body',lines:[{text:'这是画布上的第一段正文。',x:.1,y:.8,width:.7,height:.05},{text:'这也是正文，不应只读篇名。',x:.1,y:.7,width:.7,height:.05}]};}});
 await h.click('inspect');assert.equal(requests.length,2);
 assert.match(h.panel.getElementById('preview').value,/第一段正文/);assert.match(h.panel.getElementById('preview').value,/不应只读篇名/);
 assert.equal(h.panel.getElementById('confirmed').checked,false);assert.equal(h.spoken.length,0);
 h.panel.getElementById('confirmed').checked=true;h.click('start');assert.equal(h.spoken[0].text,'这是画布上的第一段正文。');
});

test('桌面底部控制可识别、确认、播放和停止，网页不获得设置密钥',async()=>{
 const updates=[];const h=setup({nativePublish:value=>updates.push(value)});
 assert.equal(typeof h.context.WeReadApplyPanel,'function');
 await h.context.WeReadApplyPanel({action:'inspect'});assert.equal(updates.at(-1).ready,true);assert.equal(updates.at(-1).confirmed,false);
 await h.context.WeReadApplyPanel({action:'confirm',value:true});await h.context.WeReadApplyPanel({action:'start'});assert.equal(h.spoken.length,1);
 await h.context.WeReadApplyPanel({action:'pause'});assert.equal(updates.at(-1).state,'paused');
 await h.context.WeReadApplyPanel({action:'resume'});await h.context.WeReadApplyPanel({action:'stop'});assert.equal(updates.at(-1).state,'idle');
 assert.equal(h.document.getElementById('weread-narration-probe').style.display,'none');assert.equal(h.context.window.reader,undefined);
});
test('页面变化后底部控制收到清空的正文与确认，旧预览不能继续播放',async()=>{
 const updates=[];const h=setup({nativePublish:value=>updates.push(value)});await h.context.WeReadApplyPanel({action:'inspect'});await h.context.WeReadApplyPanel({action:'confirm',value:true});
 const event=h.document.createEvent('Event');event.initEvent('click',true,true);Object.defineProperty(event,'isTrusted',{value:true});h.document.dispatchEvent(event);
 assert.equal(updates.at(-1).text,'');assert.equal(updates.at(-1).confirmed,false);assert.equal(updates.at(-1).ready,false);
});
test('底部确认命令遇到已变化的正文时清除旧预览，不确认旧页',async()=>{
 const updates=[];const h=setup({nativePublish:v=>updates.push(v)});await h.context.WeReadApplyPanel({action:'inspect'});h.document.querySelector('main').textContent='更新后的另一页。';await h.context.WeReadApplyPanel({action:'confirm',value:true});assert.equal(updates.at(-1).confirmed,false);assert.equal(updates.at(-1).text,'');
});
test('文字与画布混排时保留共同书页范围，避免漏掉画布外正文',async()=>{
 const rectangles=[];const h=setup({html:'<html><body><main><div class="readerChapterContent">测试篇名</div><canvas></canvas><button>下一页</button></main></body></html>',nativeOCR:async request=>{rectangles.push(request.rect);return {ok:true,hash:'page',lines:[{text:'这是正文。',x:.1,y:.8,width:.6,height:.05}]};}});
 h.document.querySelector('canvas').getBoundingClientRect=()=>({x:100,y:80,width:600,height:400});await h.click('inspect');
 assert.deepEqual(JSON.parse(JSON.stringify(rectangles[0])),{x:0,y:0,width:800,height:600});assert.deepEqual(rectangles[1],rectangles[0]);assert.match(h.panel.getElementById('preview').value,/这是正文/);
});

test('顶部小型章名与正文大标题重复时只保留正文标题',async()=>{
 const h=setup({html:'<html><head><title>测试书 - 自序 开始 - 作者 - 微信读书</title></head><body><main class="readerChapterContent"><canvas></canvas></main></body></html>',nativeOCR:async()=>({ok:true,hash:'page',lines:[{text:'自序 开始',x:.1,y:.92,width:.4,height:.025},{text:'自序 开始',x:.1,y:.7,width:.6,height:.06},{text:'这是正文。',x:.1,y:.4,width:.6,height:.04}]})});
 await h.click('inspect');assert.equal(h.panel.getElementById('preview').value,'自序 开始\n这是正文。');
});

test('桌面一键自动识别整理并朗读，不需要勾选或先检查',async()=>{
 const calls=[],h=setup({nativeLayout:async request=>{calls.push(request);return {ok:true,text:request.text,agent:true};}});
 await h.click('start');assert.equal(h.spoken[0]?.text,'第一句。');assert.equal(calls.filter(c=>c.action==='format').length,1);
});
test('Agent 整理期间停止，迟到的结果不得开始朗读',async()=>{
 let finish;const h=setup({nativeLayout:request=>request.action==='format'?new Promise(r=>finish=r):Promise.resolve({ok:true})});
 const pending=h.click('start');await new Promise(r=>setImmediate(r));assert.equal(typeof finish,'function');h.click('stop');finish({ok:true,text:'第一句。第二句。',agent:true});await pending;assert.equal(h.spoken.length,0);assert.equal(h.panel.getElementById('status').textContent,'已停止');
});
test('Agent 整理失败和期间正文变化都不会播放旧文，允许重新开始',async()=>{
 let finish;const h=setup({nativeLayout:request=>request.action==='format'?new Promise(r=>finish=r):Promise.resolve({ok:true})});
 const pending=h.click('start');await new Promise(r=>setImmediate(r));h.document.querySelector('main').textContent='新书页。';finish({ok:true,text:'旧文字。',agent:true});await pending;assert.equal(h.spoken.length,0);
 const bad=setup({nativeLayout:async()=>({ok:false,error:'排版结果未通过原文完整性检查'})});await bad.click('start');assert.equal(bad.spoken.length,0);assert.match(bad.panel.getElementById('status').textContent,/完整性/);
});
test('正文缩放的显式失效命令不依赖 resize 事件，清除旧预览并阻止旧语音回调',async()=>{
 const updates=[],h=setup({nativePublish:value=>updates.push(value)});h.start();const old=h.spoken[0];await h.context.WeReadApplyPanel({action:'invalidate'});assert.equal(updates.at(-1).ready,false);old.onend();assert.equal(h.spoken.length,1);
});

test('Breeze 使用原生音频并与宿主一致按120字符分段，不退回系统语音',async()=>{const calls=[],states=[];const h=setup({html:'<html><body><main class="readerChapterContent">'+ '本'.repeat(250)+'。</main></body></html>',nativeLayout:async r=>r.action==='format'?{ok:true,text:r.text,agent:false}:{ok:true},nativePublish:s=>states.push(s),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'breeze',hasKey:false,model:'gemini-3.8-flash-tts',voice:'Kore'};if(r.action==='speak')return new Promise(()=>{});return {ok:true};}});await new Promise(r=>setImmediate(r));await h.click('start');await new Promise(r=>setImmediate(r));assert.equal(h.spoken.length,0);assert.ok(calls.some(r=>r.action==='begin'));assert.equal(states.at(-1).count,3);assert.equal(states.at(-1).engine,'breeze');});
test('主进程已取消旧作业后，配置通知只清理页面状态，不再误杀独立试听',async()=>{const calls=[];const h=setup({nativeSpeech:async r=>{calls.push(r);return {engine:'302',hasKey:true};}});await new Promise(r=>setImmediate(r));const before=calls.filter(r=>r.action==='cancel').length;h.context.WeReadSpeechSettingsChanged();await new Promise(r=>setImmediate(r));assert.equal(calls.filter(r=>r.action==='cancel').length,before);});

test('暂停切换声音保持暂停，旧播放失败迟到不得取消新作业，继续才重新合成',async()=>{let selected='breeze';const calls=[],updates=[],pending=[];const h=setup({nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {ok:true,engine:selected,hasKey:true};if(r.action==='begin')return {ok:true,text:r.text};if(r.action==='speak')return new Promise(resolve=>pending.push(resolve));if(r.action==='seek')return {ok:true,index:1,offset:0};return {ok:true,matched:false};}});h.document.querySelector('main').textContent='甲'.repeat(120)+'。乙。';await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<6;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});await h.context.WeReadApplyPanel({action:'seek-audio',id:'page',index:1});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));h.context.WeReadPrepareSpeechSettingsChange();selected='302';pending[1]({ok:false,error:'旧音频已取消'});h.context.WeReadSpeechSettingsChanged({reason:'voice'});for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.equal(calls.filter(r=>r.action==='begin').length,1);assert.match(updates.at(-1).status,/邻近段落/);await h.context.WeReadApplyPanel({action:'resume'});for(let n=0;n<6;n++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'speaking');assert.equal(calls.filter(r=>r.action==='begin').length,2);assert.equal(calls.filter(r=>r.action==='speak').at(-1).index,0);await h.context.WeReadApplyPanel({action:'stop'});});

test('系统语音暂停时切换云端声音不会自行播放，停止可取消等待中的切换',async()=>{let selected='system';const calls=[],updates=[];const h=setup({nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {ok:true,engine:selected,hasKey:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(h.spoken.length,1);await h.context.WeReadApplyPanel({action:'pause'});h.context.WeReadPrepareSpeechSettingsChange();selected='302';h.context.WeReadSpeechSettingsChanged({reason:'voice'});for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.equal(calls.filter(r=>r.action==='begin').length,0);h.spoken[0].onend();assert.equal(updates.at(-1).state,'paused');await h.context.WeReadApplyPanel({action:'stop'});await h.context.WeReadApplyPanel({action:'resume'});assert.equal(calls.filter(r=>r.action==='begin').length,0);});
test('暂停时选择另一个系统声音，继续后使用新声音并从当前句开头朗读',async()=>{const voices=[{lang:'zh-CN',name:'甲',localService:true},{lang:'zh-CN',name:'乙',localService:true}],updates=[],h=setup({systemVoices:voices,nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>({ok:true,engine:'system',matched:false})});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});await h.context.WeReadApplyPanel({action:'voice',value:1});assert.equal(updates.at(-1).state,'paused');assert.equal(h.spoken.length,1);h.spoken[0].onend();assert.equal(updates.at(-1).state,'paused');await h.context.WeReadApplyPanel({action:'resume'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(h.spoken.length,2);assert.equal(h.spoken[1].voice.name,'乙');assert.equal(h.spoken[1].text,'第一句。');});
test('声音保存失败后仍保持暂停，提示未保存并可继续使用当前配置',async()=>{let selected='system';const updates=[],h=setup({nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>({ok:true,engine:selected,matched:false})});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});h.context.WeReadPrepareSpeechSettingsChange();h.context.WeReadSpeechSettingsChanged({reason:'voice',saved:false});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.match(updates.at(-1).status,/未保存/);await h.context.WeReadApplyPanel({action:'resume'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(h.spoken.length,2);});
test('云端切换系统声音保持暂停，不再请求云端音频并使用系统声音继续',async()=>{let selected='302';const requests=[],updates=[],pending=[],h=setup({nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{requests.push(r);if(r.action==='status')return {ok:true,engine:selected,hasKey:true};if(r.action==='speak')return new Promise(resolve=>pending.push(resolve));return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});h.context.WeReadPrepareSpeechSettingsChange();selected='system';pending[0]({ok:false,error:'cancel'});h.context.WeReadSpeechSettingsChanged({reason:'voice'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.equal(h.spoken.length,0);await h.context.WeReadApplyPanel({action:'resume'});for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));assert.equal(h.spoken.length,1);assert.equal(h.spoken[0].text,'第一句。');assert.equal(requests.filter(r=>r.action==='speak').length,1);await h.context.WeReadApplyPanel({action:'stop'});});
test('暂停时调整云端语速发送当前作业，系统语音继续时重读当前句',async()=>{const calls=[],cloud=setup({nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {ok:true,engine:'302',hasKey:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await cloud.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await cloud.context.WeReadApplyPanel({action:'pause'});await cloud.context.WeReadApplyPanel({action:'rate',value:1.5});assert.equal(calls.at(-1).action,'rate');assert.equal(calls.at(-1).rate,1.5);await cloud.context.WeReadApplyPanel({action:'stop'});const states=[],system=setup({nativePublish:p=>states.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async()=>({ok:true,engine:'system'})});await new Promise(r=>setImmediate(r));await system.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await system.context.WeReadApplyPanel({action:'pause'});await system.context.WeReadApplyPanel({action:'rate',value:1.5});assert.equal(states.at(-1).state,'paused');await system.context.WeReadApplyPanel({action:'resume'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));assert.equal(system.spoken[1].rate,1.5);assert.equal(system.spoken[1].text,'第一句。');});
test('暂停时定位未锁定章节，确认新正文后保持暂停并由用户继续',async()=>{const html='<html><body><main class="readerChapterContent">旧章正文。</main><button class="readerFooter_button">下一页</button><div class="readerCatalog"><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">旧章</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">新章</div></div></li></ul></div></body></html>',updates=[],h=setup({html,nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async()=>({ok:true,engine:'system'})});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});const snapshot=h.context.WeReadAdapter.catalog(h.document),rows=h.document.querySelectorAll('.readerCatalog_list_item');rows[1].querySelector('.readerCatalog_list_item_inner').onclick=()=>{rows[0].classList.remove('readerCatalog_list_item_selected');rows[1].classList.add('readerCatalog_list_item_selected');h.document.querySelector('main').textContent='新章正文。';};const job=h.context.WeReadJumpChapter(snapshot,1);for(let i=0;i<12;i++){await new Promise(r=>setImmediate(r));h.tick();}const result=await job;assert.equal(result.ok,true);assert.equal(updates.at(-1).state,'paused');assert.equal(h.spoken.length,1);assert.equal(updates.at(-1).text,'新章正文。');await h.context.WeReadApplyPanel({action:'resume'});assert.equal(h.spoken.length,2);assert.equal(h.spoken[1].text,'新章正文。');});
test('章节已锁定或目录变化时不停止当前暂停的朗读',async()=>{const html='<html><body><main class="readerChapterContent">旧正文。</main><div class="readerCatalog"><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">旧章</div></div></li><li class="readerCatalog_list_item readerCatalog_list_item_disabled"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">受限章</div></div></li></ul></div></body></html>',updates=[],h=setup({html,nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async()=>({ok:true,engine:'system'})});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});const snapshot=h.context.WeReadAdapter.catalog(h.document),result=await h.context.WeReadJumpChapter(snapshot,1);assert.equal(result.ok,false);assert.equal(updates.at(-1).state,'paused');assert.equal(h.spoken.length,1);});
test('云端切章先确认正文再准备暂停音频，不会提前恢复播放',async()=>{const html='<html><body><main class="readerChapterContent">旧章正文。</main><div class="readerCatalog"><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">旧章</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">新章</div></div></li></ul></div></body></html>',updates=[],calls=[],pending=[],h=setup({html,nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {ok:true,engine:'302',hasKey:true};if(r.action==='speak')return new Promise(resolve=>pending.push(resolve));if(r.action==='begin')return {ok:true,text:r.text};return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});const snapshot=h.context.WeReadAdapter.catalog(h.document),rows=h.document.querySelectorAll('.readerCatalog_list_item');rows[1].querySelector('.readerCatalog_list_item_inner').onclick=()=>{rows[0].classList.remove('readerCatalog_list_item_selected');rows[1].classList.add('readerCatalog_list_item_selected');h.document.querySelector('main').textContent='新章正文。';};const first=calls.length,job=h.context.WeReadJumpChapter(snapshot,1);for(let i=0;i<12;i++){await new Promise(r=>setImmediate(r));h.tick();}assert.equal((await job).ok,true);const after=calls.slice(first),pause=after.findIndex(r=>r.action==='pause'),speak=after.findIndex(r=>r.action==='speak');assert.ok(pause>=0&&speak>pause);assert.equal(after.find(r=>r.action==='begin').text,'新章正文。');assert.equal(after.some(r=>r.action==='resume'),false);assert.equal(updates.at(-1).state,'paused');pending[0]({ok:false});await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');await h.context.WeReadApplyPanel({action:'stop'});for(const resolve of pending.slice(1))resolve({ok:true});});
test('超时取消只影响对应的章节切换，迟到的旧请求不能再点击页面',async()=>{let release,cancelCount=0,clicks=0;const html='<html><body><main class="readerChapterContent">旧正文。</main><div class="readerCatalog"><ul class="readerCatalog_list"><li class="readerCatalog_list_item readerCatalog_list_item_selected"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">旧章</div></div></li><li class="readerCatalog_list_item"><div class="readerCatalog_list_item_inner readerCatalog_list_item_level_1"><div class="readerCatalog_list_item_title_text">新章</div></div></li></ul></div></body></html>',h=setup({html,nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{if(r.action==='status')return {ok:true,engine:'system'};if(r.action==='cancel'&&++cancelCount===1)return new Promise(resolve=>release=resolve);return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'pause'});const snapshot=h.context.WeReadAdapter.catalog(h.document);h.document.querySelectorAll('.readerCatalog_list_item_inner')[1].onclick=()=>clicks++;const jump=h.context.WeReadJumpChapter(snapshot,1,'job-a');await new Promise(r=>setImmediate(r));h.context.WeReadAbortChapterJump('different');assert.equal(clicks,0);h.context.WeReadAbortChapterJump('job-a');release({ok:true});assert.equal((await jump).ok,false);assert.equal(clicks,0);});

test('自动翻页命中后台排版时跳过第二次 Agent，并沿用缓存文字分段',async()=>{let finish;const calls=[],layouts=[],first='第一张书页的正文。',next='下一张书页的正文。';const h=setup({html:`<html><body><main class="readerChapterContent">${first}</main><button class="readerFooter_button">下一页</button></body></html>`,nativePublish:()=>{},nativeLayout:async r=>{if(r.action==='format')layouts.push(r.text);return {ok:true,text:r.text};},nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'302',hasKey:true};if(r.action==='peek-next')return {ok:true,matched:true,text:next+'\n'};if(r.action==='cached-page')return {ok:true,matched:false};if(r.action==='speak')return new Promise(resolve=>finish=()=>resolve({ok:true}));return {ok:true};}});await new Promise(r=>setImmediate(r));h.panel.getElementById('auto').checked=true;h.document.querySelector('button').onclick=()=>h.document.querySelector('main').textContent=next;await h.click('start');await new Promise(r=>setImmediate(r));finish();await new Promise(r=>setImmediate(r));for(let n=0;n<8;n++){h.tick();await new Promise(r=>setImmediate(r));}assert.deepEqual(layouts,[first]);assert.ok(calls.some(r=>r.action==='peek-next'));assert.equal(h.panel.getElementById('preview').value,next+'\n');});
test('预缓冲时停止后，迟到的缓存完成不得开始播放',async()=>{let release;const calls=[],states=[];const h=setup({nativePublish:s=>states.push(s),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'breeze'};if(r.action==='begin')return {ok:true,buffering:true};if(r.action==='wait-buffer')return new Promise(resolve=>release=resolve);return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.click('start');await new Promise(r=>setImmediate(r));assert.equal(states.at(-1).state,'buffering');h.click('stop');release({ok:true});await new Promise(r=>setImmediate(r));assert.equal(calls.some(r=>r.action==='speak'),false);});

test('整页重载恢复必须匹配已知下一页，加载中的旧文不得播放，停止阻断迟到恢复',async()=>{const calls=[];let correct=false;const h=setup({nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'302',hasKey:true,continuation:{auto:true,prebuffer:false}};if(r.action==='peek-next')return {ok:true,known:true,matched:correct,text:r.text};return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));assert.equal(calls.some(r=>r.action==='begin'),false);h.click('stop');correct=true;for(let n=0;n<4;n++){h.tick();await new Promise(r=>setImmediate(r));}assert.equal(calls.some(r=>r.action==='speak'),false);});

test('整页重载在下一页确认后自动接续，不先取消现有缓存',async()=>{const calls=[];const h=setup({nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'302',hasKey:true,rate:1.7,continuation:{auto:true,prebuffer:false}};if(['peek-next','cached-page'].includes(r.action))return {ok:true,known:true,matched:true,text:r.text,agent:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true};}});await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));assert.equal(calls.some(r=>r.action==='cancel'),false);assert.equal(calls.find(r=>r.action==='begin')?.continuous,true);assert.equal(h.panel.getElementById('auto').checked,true);assert.equal(calls.filter(r=>r.action==='speak').length,1);});

test('自动翻页引发的程序滚动不清空缓存，真实滚轮仍停止',async()=>{let finish,pageNumber=1;const calls=[],next='下一页的完整正文。';const h=setup({html:'<html><body><main class="readerChapterContent"><canvas></canvas></main><button>下一页</button></body></html>',nativeOCR:async()=>({ok:true,hash:'page'+pageNumber,lines:[{text:pageNumber===1?'第一页的完整正文。':next,x:.1,y:.8,width:.7,height:.05}]}),nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'302',hasKey:true};if(r.action==='peek-next')return {ok:true,matched:true,text:next};if(r.action==='speak')return new Promise(resolve=>finish=()=>resolve({ok:true}));return {ok:true};}});await new Promise(r=>setImmediate(r));h.panel.getElementById('auto').checked=true;h.document.querySelector('button').onclick=()=>{h.document.dispatchEvent(new h.document.defaultView.Event('scroll',{bubbles:true}));pageNumber=2;};await h.click('start');await new Promise(r=>setImmediate(r));const before=calls.filter(r=>r.action==='cancel').length;finish();await new Promise(r=>setImmediate(r));for(let i=0;i<8;i++){h.tick();await new Promise(r=>setImmediate(r));}assert.equal(calls.filter(r=>r.action==='cancel').length,before);assert.equal(calls.some(r=>r.action==='begin'&&r.continuous),true);const wheel=new h.document.defaultView.Event('wheel',{bubbles:true});Object.defineProperty(wheel,'isTrusted',{value:true});h.document.dispatchEvent(wheel);await new Promise(r=>setImmediate(r));assert.ok(calls.filter(r=>r.action==='cancel').length>before);});

test('等待主进程翻页授权后重新取当前按钮，避免点击已被站点替换的旧节点',async()=>{let finish,oldClicks=0,newClicks=0;const h=setup({nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{if(r.action==='status')return {engine:'302',hasKey:true};if(r.action==='speak')return new Promise(resolve=>finish=()=>resolve({ok:true}));if(r.action==='prepare-turn'){const old=h.document.querySelector('button'),fresh=h.document.createElement('button');fresh.textContent='下一页';fresh.onclick=()=>newClicks++;old.replaceWith(fresh);}return {ok:true};}});await new Promise(r=>setImmediate(r));h.document.querySelector('button').onclick=()=>oldClicks++;h.panel.getElementById('auto').checked=true;await h.click('start');await new Promise(r=>setImmediate(r));finish();await new Promise(r=>setImmediate(r));assert.equal(oldClicks,0);assert.equal(newClicks,1);});

test('可信拖动跨段保留暂停并忽略旧speak回调，不重新begin或取消预缓存',async()=>{const requests=[],updates=[],pending=[];const h=setup({nativePublish:p=>updates.push(p),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{requests.push(r);if(r.action==='status')return {ok:true,engine:'breeze'};if(r.action==='begin')return {ok:true,count:2,text:r.text};if(r.action==='speak')return new Promise(resolve=>pending.push(resolve));if(r.action==='seek')return {ok:true,index:1,offset:2};return {ok:true,matched:false};}});h.document.querySelector('main').textContent='甲'.repeat(120)+'。乙。';await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let n=0;n<8;n++)await new Promise(r=>setImmediate(r));assert.equal(pending.length,1);await h.context.WeReadApplyPanel({action:'pause'});const begins=requests.filter(r=>r.action==='begin').length,cancels=requests.filter(r=>r.action==='cancel').length;await h.context.WeReadApplyPanel({action:'seek-audio',id:'page',seconds:12});for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));assert.equal(pending.length,2);assert.equal(requests.filter(r=>r.action==='speak').at(-1).index,1);assert.equal(requests.filter(r=>r.action==='speak').at(-1).offset,2);pending[0]({ok:false,error:'旧播放已取消'});await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).state,'paused');assert.equal(requests.filter(r=>r.action==='begin').length,begins);assert.equal(requests.filter(r=>r.action==='cancel').length,cancels);await h.context.WeReadApplyPanel({action:'stop'});pending[1]({ok:true});});

test('连续两次拖动只采用最后结果，旧定位应答和旧完成不得开始错误段',async()=>{const requests=[],seekReplies=[],spoken=[];const h=setup({nativePublish:()=>{},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{requests.push(r);if(r.action==='status')return {ok:true,engine:'breeze'};if(r.action==='begin')return {ok:true,text:r.text};if(r.action==='speak')return new Promise(resolve=>spoken.push(resolve));if(r.action==='seek')return new Promise(resolve=>seekReplies.push(resolve));return {ok:true,matched:false};}});h.document.querySelector('main').textContent='甲'.repeat(120)+'。乙。';await new Promise(r=>setImmediate(r));await h.context.WeReadApplyPanel({action:'start'});for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));const first=h.context.WeReadApplyPanel({action:'seek-audio',id:'page',seconds:2}),last=h.context.WeReadApplyPanel({action:'seek-audio',id:'page',seconds:12});seekReplies[1]({ok:true,index:1,offset:2});await last;seekReplies[0]({ok:true,index:0,offset:2});await first;assert.equal(requests.filter(r=>r.action==='speak').length,2);assert.equal(requests.filter(r=>r.action==='speak').at(-1).index,1);await h.context.WeReadApplyPanel({action:'stop'});for(const done of spoken)done({ok:true});});

test('桌面默认自动翻页开启，从宿主读取显式关闭偏好',async()=>{const defaults=setup();assert.equal(defaults.panel.getElementById('auto').hasAttribute('checked'),true);const updates=[],h=setup({nativePublish:p=>updates.push(p),nativeSpeech:async()=>({engine:'breeze',auto:false,prebuffer:false})});await new Promise(r=>setImmediate(r));assert.equal(updates.at(-1).auto,false);assert.equal(updates.at(-1).prebuffer,false);});
test('OCR只识别到非编号章名时拒绝朗读，避免空白页反复翻页',async()=>{const h=setup({html:'<html><head><title>测试书 - 作者前言 - 作者 - 微信读书</title></head><body><main class="readerChapterContent"><canvas></canvas></main><button>下一页</button></body></html>',nativeOCR:async()=>({ok:true,hash:'title-only',lines:[{text:'作者前言',x:.1,y:.7,width:.5,height:.05}]}),nativeLayout:async r=>({ok:true,text:r.text})});await h.click('start');assert.equal(h.spoken.length,0);assert.match(h.panel.getElementById('status').textContent,/正文|章名/);});
test('一键朗读不等6页，停止后同页缓存重读只核验画面且不重复OCR和Agent',async()=>{const calls=[],ocr=[],layouts=[];const h=setup({html:'<html><head><title>测试书 - 第一章 - 作者 - 微信读书</title></head><body><main class="readerChapterContent"><canvas></canvas></main><button>下一页</button></body></html>',nativePublish:()=>{},nativeOCR:async r=>{ocr.push(r);return {ok:true,hash:'same-page',lines:[{text:'这是足够完整的一页正文，应该从缓存继续读。',x:.1,y:.7,width:.7,height:.05}]};},nativeLayout:async r=>{if(r.action==='format')layouts.push(r);return {ok:true,text:r.text};},nativeSpeech:async r=>{calls.push(r);if(r.action==='status')return {engine:'breeze',prebuffer:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true,matched:false};}});await new Promise(r=>setImmediate(r));await h.click('start');for(let n=0;n<5;n++)await new Promise(r=>setImmediate(r));assert.equal(calls.find(r=>r.action==='begin').prebuffer,false);h.click('stop');const before=ocr.filter(r=>!r.verify).length;await h.click('start');for(let n=0;n<5;n++)await new Promise(r=>setImmediate(r));assert.equal(ocr.filter(r=>!r.verify).length,before);assert.equal(layouts.length,1);assert.equal(calls.filter(r=>r.action==='begin').length,2);h.click('stop');});
test('书页面板发布有界真实章节标题供章节链接确认',async()=>{const states=[],h=setup({html:'<html><head><title>测试书 - 第一章 - 测试作者 - 微信读书</title></head><body><main class="readerChapterContent">自编正文。</main></body></html>',nativePublish:value=>states.push(value)});await h.click('inspect');assert.equal(states.at(-1).chapter,'第一章');});
test('播放缓存期间阅读器隐藏预渲染层、字体/笔记面板与辅助图片变化不误断，真实遮挡或画布消失仍停止',async()=>{
 const html='<html><body><main class="readerChapterContent"><div class="preRenderContainer">预渲染内容</div><div class="reader_float_font_panel">字体</div><div class="readerNotePanel">笔记</div><div class="renderTargetContainer"><canvas></canvas></div></main><div class="readerCatalog" style="display:none">目录</div></body></html>';
 const states=[],h=setup({html,nativePublish:s=>states.push(s),nativeOCR:async()=>({ok:true,hash:'cached-page',lines:[{text:'缓存的正文段落。',x:.1,y:.8,width:.7,height:.05}]}),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{if(r.action==='status')return {engine:'breeze'};if(r.action==='cached-page')return {ok:true,matched:true,text:'缓存的正文段落。',agent:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true};}});
 await new Promise(r=>setImmediate(r));
 await h.context.WeReadApplyPanel({action:'start'});
 for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1).state,'speaking');
 const root=h.document.querySelector('.readerChapterContent');
 root.setAttribute('style','padding-top:12px');
 h.document.querySelector('.preRenderContainer').textContent='更新后的预渲染章节';
 h.document.querySelector('.reader_float_font_panel').textContent='字体面板更新';
 const badge=h.document.createElement('img');badge.className='s-pic wr_absolute';badge.setAttribute('src','https://cdn.example/badge.png');
 h.document.querySelector('.renderTargetContainer').append(badge);
 h.mutate();
 assert.equal(states.at(-1).state,'speaking');
 assert.doesNotMatch(states.at(-1).status,/正文或访问状态发生变化/);
 h.document.querySelector('canvas').remove();
 h.mutate();
 assert.equal(states.at(-1).state,'idle');
 assert.match(states.at(-1).status,/正文或访问状态发生变化/);
});

test('播放缓存画布期间同书链接微调、装饰层和坐标变化经画面指纹核验不断流；真实画面变更立即停播',async()=>{
 const html='<html><body><main class="readerChapterContent"><div class="preRenderContent">预渲染</div><div class="renderTargetPageInfo">1/10</div><div class="ps__rail-y"></div><canvas></canvas></main></body></html>';
 let currentHash='cached-page';
 const states=[],h=setup({html,nativePublish:s=>states.push(s),nativeOCR:async req=>req.verify?{ok:true,hash:currentHash}:{ok:true,hash:'cached-page',lines:[{text:'缓存的正文段落。',x:.1,y:.8,width:.7,height:.05}]},nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{if(r.action==='status')return {engine:'breeze'};if(r.action==='cached-page')return {ok:true,matched:true,text:'缓存的正文段落。',agent:true};if(r.action==='speak')return new Promise(()=>{});return {ok:true};}});
 h.context.location.href='https://weread.qq.com/web/reader/18832880717cf0511881c78';
 await new Promise(r=>setImmediate(r));
 await h.context.WeReadApplyPanel({action:'start'});
 for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1).state,'speaking');
 // 同书 canonical URL replaceState + canvas 坐标抖动，但画面指纹未变
 h.context.location.href='https://weread.qq.com/web/reader/18832880717cf0511881c78kc20321001cc20';
 h.document.querySelector('canvas').getBoundingClientRect=()=>({x:0,y:0,width:800,height:600});
 h.document.querySelector('.preRenderContent').textContent='预渲染翻页更新';
 h.mutate();
 for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1).state,'speaking');
 assert.doesNotMatch(states.at(-1).status,/正文或访问状态发生变化/);
 // 真实画面哈希变化 -> 立即停止
 currentHash='turned-page-hash';
 h.context.location.href='https://weread.qq.com/web/reader/18832880717cf0511881c78k99999999999999';
 h.mutate();
 for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1).state,'idle');
 assert.match(states.at(-1).status,/正文或访问状态发生变化/);
});

test('同尺寸延迟 resize 事件不误断朗读，真实窗口尺寸改变仍立即停止',async()=>{
 const states=[],h=setup({nativePublish:s=>states.push(s),nativeLayout:async r=>({ok:true,text:r.text}),nativeSpeech:async r=>{if(r.action==='status')return {engine:'breeze'};if(r.action==='speak')return new Promise(()=>{});return {ok:true};}});
 await new Promise(r=>setImmediate(r));
 await h.context.WeReadApplyPanel({action:'start'});
 for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));
 assert.equal(states.at(-1).state,'speaking');
 // 同尺寸（例如缩放或视图切换后的同步尺寸事件）不应中断
 h.events.resize?.();
 assert.equal(states.at(-1).state,'speaking');
 assert.doesNotMatch(states.at(-1).status,/窗口大小已变化/);
 // 真实视口尺寸改变应立即停止并提示重新检查
 h.context.window.innerWidth=900;
 h.events.resize?.();
 assert.equal(states.at(-1).state,'idle');
 assert.match(states.at(-1).status,/窗口大小已变化/);
});

test('播放已缓存遇到未匹配书页时不调用正文 Agent 或开始生成',async()=>{
 const requests=[],states=[],layouts=[];
 const h=setup({
  nativeSpeech:async request=>{requests.push(request);if(request.action==='status')return {ok:true,engine:'breeze'};return {ok:true,matched:false};},
  nativeLayout:async request=>{layouts.push(request);return {ok:true};},
  nativePublish:state=>states.push(state)
 });
 await h.context.WeReadApplyPanel({action:'start-cached'});
 assert.equal(requests.find(x=>x.action==='cached-page').cachedOnly,true);
 assert.equal(requests.some(x=>x.action==='begin'),false);
 assert.equal(layouts.some(x=>x.action==='format'),false);
 assert.equal(states.at(-1).state,'idle');
 assert.match(states.at(-1).status,/暂无可匹配的缓存/);
});
