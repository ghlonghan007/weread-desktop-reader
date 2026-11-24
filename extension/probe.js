(() => {
 'use strict';
 if(document.getElementById('weread-narration-probe'))return;
 const host=document.createElement('div');host.id='weread-narration-probe';
 host.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483647';
 const ui=host.attachShadow({mode:'closed'});
 ui.innerHTML=`<style>
 :host{all:initial}section{font:14px/1.6 system-ui;color:#17263a;background:#fff;border:1px solid #ccd8e4;border-radius:16px;box-shadow:0 12px 48px #0003;width:320px;padding:18px;max-height:80vh;overflow:auto}h2{margin:0;font-size:18px}small{color:#5a6c80}button,select,input{font:inherit}button{border:1px solid #bbcbd9;border-radius:8px;background:#f4f8fc;padding:6px 10px;cursor:pointer;margin:4px 2px}button:focus-visible{outline:2px solid #176dc2}textarea{box-sizing:border-box;width:100%;height:100px;font:13px/1.5 system-ui}select{max-width:100%}label{display:block;margin:8px 0}output{display:block;color:#275c80;white-space:pre-wrap}details{margin-top:8px}</style>
 <section aria-label="朗读验证面板"><h2>微信读书 · 朗读验证</h2><small>先检查正文，再试听。图像正文会自动尝试本机 OCR。</small>
 <div><button id="inspect">检查本页</button><button id="sample">试听声音</button><button id="check-ahead">检查预取</button></div>
 <output id="status" aria-live="polite">等待检查</output>
 <small id="backend">系统语音</small><label>中文声音<select id="voice" aria-label="中文声音"></select></label>
 <label>语速 <input id="rate" aria-label="语速" type="range" min="0.5" max="2" step="0.1" value="1"><span id="speed">1.0×</span></label>
 <details><summary>本页文字预览</summary><textarea id="preview" readonly aria-label="本页文字预览"></textarea></details>
 <label><input id="confirmed" type="checkbox">已核对预览是当前页正文</label>
 <label><input id="prebuffer" type="checkbox">开播前先缓存后5页</label>
 <label><input id="auto" type="checkbox" checked>读完自动翻页</label>
 <button id="start">朗读本页</button><button id="pause">暂停</button><button id="resume">继续</button><button id="stop">停止</button>
 <small>识别不到文字时不会翻页。最小化、跨章及页面适配尚待实测。</small></section>`;
 document.documentElement.append(host);
 const $=id=>ui.getElementById(id),synth=window.speechSynthesis;
 const automatic=typeof globalThis.WeReadNativeLayout==='function';
 const engine=new WeReadCore.Playback();let cacheOnlyPlayback=false,page=null,voices=[],active=null,turnTimer=null,cloud=false,speechReady=Promise.resolve(),speechConfig={},navigationPending=false,recoveryStarted=false,recoveryPending=false,utterSerial=0,voiceRestart=null,voiceChangePending=false,voiceChangeReady=true,startDeferred=false,chapterPreparing=false,chapterJumpID=null;
 function publish(){if(!globalThis.WeReadPublishPanel)return;globalThis.WeReadPublishPanel({url:location.href,chapter:WeReadAdapter.currentChapter(document),state:engine.state,ready:page?.status==='ready',text:page?.status==='ready'?page.text:'',status:$('status').textContent,accessBlocked:/^(?:页面要求登录、验证或阅读权限|需要登录、验证或阅读权限)/u.test($('status').textContent),confirmed:$('confirmed').checked===true,source:page?.source||'dom',automatic,layoutFallback:page?.fallback===true,prebuffer:$('prebuffer').checked===true,formatted:page?.formatted===true,layoutAgent:page?.layoutAgent===true,cloud,hasKey:speechConfig.hasKey===true,engine:speechConfig.engine||'system',model:speechConfig.engine==='breeze'?'Breeze-TTS-2-4bit':speechConfig.model||'',voice:speechConfig.engine==='breeze'?speechConfig.breezeVoice?.cacheVoice||'narration-seed42-v1':speechConfig.voice||'',voiceName:speechConfig.engine==='breeze'?speechConfig.breezeVoice?.name||'原声旁白':speechConfig.engine==='meoo'?speechConfig.voiceName||'':'',rate:Number($('rate').value),auto:$('auto').checked===true,nextFound:page?.nextFound===true,index:engine.index,count:engine.sentences.length,voiceIndex:Number($('voice').value)||0,voices:voices.map(v=>({name:v.name,local:v.localService===true}))});}
 const status=s=>{$('status').textContent=s;publish();};
 const visible=el=>{
  if(el.closest('#weread-narration-probe,[hidden],[aria-hidden="true"]'))return false;
  const css=getComputedStyle(el);return css.display!=='none'&&css.visibility!=='hidden'&&(css.opacity===undefined||css.opacity===''||Number(css.opacity)>0)&&el.getClientRects().length>0;
 };
 const pageChrome='aside,nav,header,footer,button,[role="navigation"],[role="complementary"],.readerControls,.readerCatalog,.readerNotePanel,.readerNotePanel_scroll_container,.reader_float_font_panel,.preRenderContainer,.preRenderContent,.renderTargetPageInfo,.ps__rail-x,.ps__rail-y,.wr_ink_loading,.wr_bookCover';
 const pageNode=node=>visible(node)&&!node.closest(pageChrome);
 const pageURL=()=>location.href.split('#')[0];
 const viewportSize=()=>`${window.innerWidth||0}x${window.innerHeight||0}`;
 const outerViewport=()=>window.outerWidth>0&&window.outerHeight>0?`${window.outerWidth}x${window.outerHeight}`:'';
 const bookKeyOf=href=>{const clean=String(href||'').split(/[?#]/)[0].replace(/\/$/,''),match=clean.match(/(\/web\/reader\/[^/]+)$/i);if(!match)return clean;const p=match[1],part=p.slice('/web/reader/'.length),id=part.match(/^([a-z0-9]{23,24})k[a-f0-9]+$/i);return id?'/web/reader/'+id[1].toLowerCase():p;};
 const read=()=>{
  const base=WeReadAdapter.inspect(document,visible),el=base.root;
  const canvases=el?[...el.querySelectorAll('canvas')].filter(pageNode):[];
  const surfaces=canvases.length?canvases:(el?[...el.querySelectorAll('img')].filter(pageNode):[]);
  const graphics=surfaces.map(node=>{const b=node.getBoundingClientRect();return [node.getAttribute('src'),node.width,node.height,Math.round(b.x),Math.round(b.y)].join(':');}).join('|');
  const caption=el?[...el.querySelectorAll('h1,h2,h3,h4,.readerChapterTitle')].filter(pageNode).map(n=>n.textContent.trim()).join('\n'):'';
  return {...base,url:location.href,urlKey:pageURL(),viewport:viewportSize(),outerViewport:outerViewport(),key:[pageURL(),base.status,caption,graphics,window.scrollX||0,window.scrollY||0].join('|')};
 };
 const same=(a,b)=>a&&b&&(a.urlKey||a.url)===(b.urlKey||b.url)&&(a.rawText??a.text)===(b.rawText??b.text)&&a.status===b.status;
 const matches=(old,now)=>old?.source==='ocr'?old.key===now.key&&now.status!=='blocked':same(old,now);
 const canAcceptSameDom=(oldPage,current)=>Boolean(oldPage&&oldPage.source!=='ocr'&&current?.status==='ready'&&bookKeyOf(oldPage.url)===bookKeyOf(current.url)&&WeReadCore.samePageText(oldPage.rawText??oldPage.text,current.text));
 const canVerifySameCanvas=(oldPage,current)=>Boolean(oldPage?.source==='ocr'&&oldPage.hash&&current?.status==='unsupported'&&current.root&&globalThis.WeReadNativeOCR&&bookKeyOf(oldPage.url)===bookKeyOf(current.url)&&[...current.root.querySelectorAll('canvas')].filter(pageNode).length>0);
 let verifySeq=0,inspectViewport=viewportSize(),inspectOuter=outerViewport();
 function invalidate(message){verifySeq++;page=null;$('confirmed').checked=false;cancel(message);}
 function verifySameCanvasAndRun(oldPage,token,activeStates,onMatch,onMismatch){
  const seq=++verifySeq;
  void captureNative(oldPage,token,true).then(check=>{
   if(seq!==verifySeq||token!==engine.generation||page!==oldPage||!activeStates.includes(engine.state))return;
   const latest=read();
   if(latest.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
   if(check?.ok&&check.hash===oldPage.hash&&latest.status==='unsupported'&&bookKeyOf(oldPage.url)===bookKeyOf(latest.url)&&[...(latest.root?.querySelectorAll('canvas')||[])].filter(pageNode).length>0){
    page={...oldPage,url:latest.url,urlKey:latest.urlKey,key:latest.key};
    onMatch();
    return;
   }
   onMismatch();
  }).catch(()=>{if(seq===verifySeq&&token===engine.generation&&activeStates.includes(engine.state))onMismatch();});
 }
 async function captureNative(base,token,verify=false){
  const oldVisibility=host.style.visibility;
  try{
   host.style.visibility='hidden';
   await new Promise(resolve=>{const timer=setTimeout(resolve,150);window.requestAnimationFrame?.(()=>window.requestAnimationFrame(()=>{clearTimeout(timer);resolve();}));});
   if(token!==engine.generation)return null;
   const box=base.root.getBoundingClientRect();
   return await globalThis.WeReadNativeOCR({url:base.url,verify,rect:{x:box.x,y:box.y,width:box.width,height:box.height}});
  }finally{host.style.visibility=oldVisibility;}
 }
 async function recognize(base,token){
  if(!globalThis.WeReadNativeOCR||!base.root)return null;
  const result=await captureNative(base,token);
  if(token!==engine.generation||read().key!==base.key)return null;
  if(!result?.ok)throw new Error(result?.error||'本机 OCR 未完成');
  const check=await captureNative(base,token,true);
  if(token!==engine.generation||read().key!==base.key)return null;
  if(!check?.ok||check.hash!==result.hash)throw new Error('书页画面已变化，请等页面稳定后重新检查。');
  const chapter=WeReadAdapter.currentChapter(document),text=WeReadOCRLayout.reflow(result.lines,{chapter});
  if(!WeReadOCRLayout.hasBody(text,{chapter}))throw new Error('没有识别到正文或仅识别到章名，请缩小正文并等待书页加载后重试。');
  return {...base,status:'ready',text,source:'ocr',hash:result.hash};
 }
 function native(request){return globalThis.WeReadNativeSpeech({...request,url:location.href});}
 function layoutNative(request){return globalThis.WeReadNativeLayout({...request,url:location.href});}
 function cancel(message,notifyNative=true){cacheOnlyPlayback=false;verifySeq++;utterSerial++;voiceRestart=null;voiceChangePending=false;voiceChangeReady=true;startDeferred=false;chapterPreparing=false;chapterJumpID=null;if(notifyNative){navigationPending=false;recoveryPending=false;}engine.stop();if(automatic&&notifyNative)void layoutNative({action:'cancel'}).catch(()=>{});clearTimeout(turnTimer);synth?.cancel();if(cloud&&notifyNative)void native({action:'cancel'}).catch(()=>{});active=null;if(message)status(message);else publish();}
 function loadSpeech(){
  if(!globalThis.WeReadNativeSpeech)return;
  speechReady=native({action:'status'}).then(result=>{if(result?.ok===false)throw new Error('无法读取语音设置');speechConfig=result||{};$('auto').checked=result?.auto!==false;$('prebuffer').checked=false;if(Number.isFinite(result?.rate)&&result.rate>=.5&&result.rate<=2){$('rate').value=String(result.rate);$('speed').textContent=Number(result.rate).toFixed(1)+'×';}cloud=['302','breeze','breeze-api','meoo'].includes(result?.engine);$('backend').textContent=result?.engine==='breeze'?'本地 Breeze · '+(result.breezeVoice?.name||'原声旁白'):result?.engine==='breeze-api'?'Breeze 云端 · '+result.voice:result?.engine==='meoo'?'Meoo 云端 · '+(result.voiceName||result.voice||''):cloud?`302 云端语音${result.hasKey?'':'（请在顶部语音设置填写密钥）'}`:'系统语音';$('voice').disabled=cloud;publish();if(result?.continuation?.auto&&automatic&&!recoveryStarted){recoveryStarted=true;recoveryPending=true;void (async()=>{await speechReady;$('auto').checked=true;$('prebuffer').checked=result.continuation.prebuffer!==false;for(let attempt=0;attempt<10&&recoveryPending;attempt++){if(await refresh(true,result.continuation.cachedOnly===true)){if(recoveryPending){recoveryPending=false;cacheOnlyPlayback=result.continuation.cachedOnly===true;startPage(true);}return;}if(!recoveryPending||read().status==='blocked')break;await new Promise(resolve=>setTimeout(resolve,500));}if(recoveryPending)cancel(read().status==='blocked'?'需要登录、验证或阅读权限，已停止。':'跨章正文尚未就绪，已停止。');})();}return true;}).catch(()=>{status('无法读取语音设置，请重新打开阅读器。');return false;});return speechReady;
 }
 globalThis.WeReadPrepareSpeechSettingsChange=()=>{if(engine.state!=='paused'||!page||page.status!=='ready')return;if(!voiceRestart)voiceRestart={sentences:[...engine.sentences],index:engine.index};voiceChangePending=true;voiceChangeReady=false;utterSerial++;engine.generation++;synth?.cancel();active=null;status('正在更新声音，朗读保持暂停。');};
 globalThis.WeReadSpeechSettingsChanged=info=>{if(info?.reason==='voice'&&voiceRestart&&engine.state==='paused'){const snapshot=voiceRestart;void loadSpeech()?.then(ok=>{if(voiceRestart!==snapshot||engine.state!=='paused')return;voiceChangePending=false;voiceChangeReady=ok===true;status(!ok?'无法读取语音设置，请重新打开语音设置。':info.saved===false?'声音设置未保存，继续后从邻近段落开头朗读。':'声音设置已更新，继续后从邻近段落开头朗读。');});return;}page=null;$('confirmed').checked=false;cancel('语音设置已变化，请重新检查正文。',false);loadSpeech();};
 globalThis.WeReadSpeechStopped=()=>cancel('当前朗读已停止。',false);
 async function prepareText(raw,token,cachedOnly=cacheOnlyPlayback){
  if(!automatic)return raw;
  await speechReady;if(token!==engine.generation)return null;
  if(cloud){const cached=await native({action:'cached-page',text:raw.text,cachedOnly});if(token!==engine.generation)return null;if(cached?.ok&&cached.matched&&typeof cached.text==='string'&&cached.text.length<=50000){const now=read();if(now.status==='blocked'||(!matches(raw,now)&&!canAcceptSameDom(raw,now)&&!canVerifySameCanvas(raw,now)))throw new Error('页面发生变化，请重新开始。');if(raw.source==='ocr'){const check=await captureNative(raw,token,true);if(token!==engine.generation)return null;const latest=read();if(latest.status==='blocked'||!check?.ok||check.hash!==raw.hash||latest.status!=='unsupported'||bookKeyOf(raw.url)!==bookKeyOf(latest.url))throw new Error('书页画面已变化，请重新开始。');return {...raw,url:latest.url,urlKey:latest.urlKey,key:latest.key,rawText:raw.text,text:cached.text,formatted:true,layoutAgent:cached.agent===true,fallback:cached.fallback===true};}return {...raw,url:now.url,urlKey:now.urlKey,rawText:raw.text,text:cached.text,formatted:true,layoutAgent:cached.agent===true,fallback:cached.fallback===true};}}
  if(cachedOnly)throw new Error('当前书页暂无可匹配的缓存，后续音频准备好后可继续。');
  engine.state='formatting';inspectViewport=viewportSize();inspectOuter=outerViewport();status('正在自动整理正文…');
  const result=await layoutNative({action:'format',text:raw.text,chapter:WeReadAdapter.currentChapter(document),token});
  if(token!==engine.generation)return null;
  const after=read();
  if(after.status==='blocked'||(!matches(raw,after)&&!canAcceptSameDom(raw,after)&&!canVerifySameCanvas(raw,after)))throw new Error('整理期间页面发生变化，请重新开始。');
  if(!result?.ok||typeof result.text!=='string'||!result.text.trim()||result.text.length>50000)throw new Error(result?.error||'正文整理未完成，请重试。');
  if(raw.source==='ocr'){const check=await captureNative(raw,token,true);if(token!==engine.generation)return null;const latest=read();if(latest.status==='blocked'||!check?.ok||check.hash!==raw.hash||latest.status!=='unsupported'||bookKeyOf(raw.url)!==bookKeyOf(latest.url))throw new Error('整理期间书页画面已变化，请重新开始。');return {...raw,url:latest.url,urlKey:latest.urlKey,key:latest.key,rawText:raw.text,text:result.text,formatted:true,layoutAgent:result.agent===true,fallback:result.fallback===true};}
  return {...raw,url:after.url,urlKey:after.urlKey,rawText:raw.text,text:result.text,formatted:true,layoutAgent:result.agent===true,fallback:result.fallback===true};
 }
 async function refresh(preserveSession=false,cachedOnly=false){
  cancel(undefined,preserveSession!==true);page=null;const token=engine.generation;inspectViewport=viewportSize();inspectOuter=outerViewport();
  $('confirmed').checked=false;$('preview').value='';
  try{
   let next=read();
   if(['unsupported','loading'].includes(next.status)&&globalThis.WeReadNativeOCR&&next.root){engine.state='extracting';status('正在使用 Mac 本机 OCR 识别当前书页…');next=await recognize(next,token);if(!next){if(token===engine.generation){engine.state='idle';status('识别期间页面发生变化，请重新开始。');}return false;}}
   if(token!==engine.generation)return false;
   if(next.status==='ready'&&preserveSession===true&&cloud){const expected=await native({action:'peek-next',text:next.text});if(token!==engine.generation)return false;if(expected?.known&&!expected.matched){engine.state='idle';status('正在等待跨章正文加载完成…');return false;}}
   if(next.status==='ready'&&automatic){next=await prepareText(next,token,cachedOnly);if(!next)return false;}
   if(token!==engine.generation)return false;
   engine.state='idle';page=next;$('preview').value=page.text;
   const labels={ready:page.fallback?'Agent 未完成，已使用本地无损排版':automatic?(page.layoutAgent?'Agent 已整理正文':'正文已自动整理'):(page.source==='ocr'?'本机 OCR 已识别正文，请核对预览':'找到候选正文'),blocked:'页面要求登录、验证或阅读权限',obscured:'微信读书目录遮挡正文，请先关闭目录再点击朗读',unsupported:'正文以图像绘制；请使用带本机 OCR 的新版 Mac 桌面包',ambiguous:'多个正文区域，暂不自动选择',loading:'尚未定位正文；请等书页加载后再开始'};
   status(`${labels[page.status]}\n正文 ${page.text.length} 字；下一页按钮：${page.nextFound?'找到候选':'未确认'}；中文声音 ${voices.length} 个`);return page.status==='ready';
  }catch(error){if(token===engine.generation){engine.state='idle';page=null;$('preview').value='';status(error.message||'正文整理失败，请重试。');}return false;}
 }
 async function nextPage(raw,token,cached=null){navigationPending=false;if(!automatic){page=raw;$('preview').value=page.text;startPage(true);return;}try{if(cloud&&!cached)cached=await native({action:'peek-next',text:raw.text});if(token!==engine.generation)return;const prepared=cached?.ok&&cached.matched&&typeof cached.text==='string'&&cached.text.length<=50000?{...raw,rawText:raw.text,text:cached.text,formatted:true,layoutAgent:cached.agent===true,fallback:cached.fallback===true}:await prepareText(raw,token);if(token!==engine.generation||!prepared)return;page=prepared;$('preview').value=page.text;startPage(true);}catch(error){if(token===engine.generation)invalidate(error.message||'下一页整理未完成，已停止。');}}
 function loadVoices(){
  const previous=$('voice').value;voices=(synth?.getVoices()||[]).filter(v=>/^zh|^cmn/i.test(v.lang));
  $('voice').replaceChildren();
  voices.forEach((v,i)=>{const opt=document.createElement('option');opt.value=String(i);opt.textContent=`${v.name}${v.localService?'（本机）':'（联网）'}`;$('voice').append(opt);});
  if(voices[Number(previous)])$('voice').value=previous;
  publish();
 }
 function utter(text,done,token,index,offset=0){
  const serial=++utterSerial;
  if(cloud){
   void native({action:'speak',token,index,offset,rate:Number($('rate').value)}).then(result=>{if(token!==engine.generation||serial!==utterSerial)return;if(!result?.ok){cancel(result?.error||'语音朗读未完成。');return;}done();}).catch(()=>{if(token===engine.generation&&serial===utterSerial)cancel('语音朗读未完成，请重试。');});return;
  }
  const voice=voices[Number($('voice').value)];if(!synth||!voice){cancel('未发现中文声音，请检查系统语音配置。');return;}
  active=new SpeechSynthesisUtterance(text);active.lang=voice.lang;active.voice=voice;active.rate=Number($('rate').value);
  active.onend=()=>{if(token===engine.generation)done();};active.onerror=()=>{if(token===engine.generation&&index===engine.index)cancel('语音播放失败，请重新检查后重试。');};
  synth.resume();synth.speak(active);
 }
 function startPage(continuous=false,resumePosition=null){
  if(!globalThis.WeReadNativeSpeech){engine.start(WeReadCore.split(page.text));speak();return;}
  const before=engine.generation;
  void (async()=>{
   if(await speechReady===false||before!==engine.generation)return;
   if(cacheOnlyPlayback&&!cloud){cancel('请切回缓存任务使用的声音。');return;}
   const token=engine.start(cloud?WeReadCore.splitAudioText(page.text,speechConfig.engine==='breeze'?120:600):WeReadCore.split(page.text));
   if(cloud){status(cacheOnlyPlayback?'正在读取本机缓存音频…':speechConfig.engine==='breeze'?'本地 Breeze 正在准备本页音频，首次需要等待…':speechConfig.engine==='breeze-api'?'Breeze 云端正在准备本页音频…':speechConfig.engine==='meoo'?'Meoo 云端正在准备本页音频…':'302 正在准备本页音频…');const result=await native({action:'begin',text:page.text,rawText:page.rawText||page.text,chapter:WeReadAdapter.currentChapter(document),agent:page.layoutAgent===true,fallback:page.fallback===true,token,continuous,prebuffer:false,cachedOnly:cacheOnlyPlayback});if(token!==engine.generation)return;if(!result?.ok){cancel(result?.error||'音频未准备好。');return;}if(typeof result.text==='string'&&result.text.length<=50000){page.text=result.text;$('preview').value=page.text;engine.sentences=WeReadCore.splitAudioText(page.text,speechConfig.engine==='breeze'?120:600);}if(result.buffering){engine.state='buffering';status('正在预缓存当前及后5页，可点击立即播放…');const buffered=await native({action:'wait-buffer',token});if(token!==engine.generation)return;if(!buffered?.ok){cancel(buffered?.error||'预缓存未完成。');return;}engine.state='speaking';publish();}}
   if(resumePosition){const index=WeReadCore.mapSegmentIndex(resumePosition.sentences,engine.sentences,resumePosition.index);if(index===null){cancel('声音切换后正文分段不匹配，请重新朗读本页。');return;}engine.index=index;engine.pending=false;}
   if(engine.index>=engine.sentences.length){if(engine.state==='paused'){engine.pending=true;status('已暂停');}else{engine.state='turning';turn();}return;}
   if(engine.state==='paused'){startDeferred=true;status('已暂停');return;}speak();
  })().catch(()=>{if(before+1===engine.generation)cancel('语音准备失败，请重试。');});
 }
 function speak(offset=0){
  const token=engine.generation,index=engine.index;
  const current=read();if(current.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
  const playNow=()=>{
   status(engine.state==='paused'?'已暂停':`朗读 ${index+1}/${engine.sentences.length}`);
   utter(engine.sentences[index],()=>action(engine.end(token,index)),token,index,offset);
  };
  if(!matches(page,current)){
   if(canAcceptSameDom(page,current)){page={...page,url:current.url,urlKey:current.urlKey};}
   else if(canVerifySameCanvas(page,current)){
    verifySameCanvasAndRun(page,token,['speaking','paused'],playNow,()=>invalidate('页面已变化，请重新检查正文。'));
    return;
   }else{invalidate('页面已变化，请重新检查正文。');return;}
  }
  playNow();
 }
 function action(result){
  if(result==='next')speak();
  if(result==='turn')turn();
 }
 async function turn(){
  if(!$('auto').checked){cancel('本页朗读完成。',!cloud);return;}
  const now=read();
  if(now.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
  if(!matches(page,now)||!now.next){cancel('无法确认页面或下一页按钮，请手动翻页并重新检查。');return;}
  const token=engine.generation,old=page;status('等待翻页完成…');if(cloud){const result=await native({action:'prepare-turn',token,auto:true,prebuffer:$('prebuffer').checked===true});if(token!==engine.generation)return;if(!result?.ok){cancel(result?.error||'翻页准备未完成。');return;}navigationPending=true;}const latest=read();if(!matches(old,latest)||!latest.next){cancel('页面或下一页按钮已变化，请重新检查。');return;}latest.next.click();
  if(old.source==='ocr'){void waitOCR(old,token);return;}
  const deadline=Date.now()+10000;let candidate=null,stableSince=0;
  function wait(){
   if(token!==engine.generation)return;
   const next=read();
   if(next.status==='blocked'){cancel('需要登录、验证或阅读权限，已停止。');return;}
   // Probe deliberately requires changed text; identical-text pages require stronger position evidence.
   if(next.status==='ready'&&next.text!==(old.rawText??old.text)){
    if(same(candidate,next)&&Date.now()-stableSince>=800){void nextPage(next,token);return;}
    if(!same(candidate,next)){candidate=next;stableSince=Date.now();}
   }
   if(Date.now()>deadline){cancel('翻页未得到可靠确认，已暂停。请检查当前页。');return;}
   turnTimer=setTimeout(wait,200);
  }wait();
 }
 async function waitOCR(old,token){
  const deadline=Date.now()+15000;let candidate=null,stableSince=0;
  while(token===engine.generation&&Date.now()<deadline){
   await new Promise(resolve=>{turnTimer=setTimeout(resolve,400);});
   if(token!==engine.generation)return;
   const base=read();
   if(base.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
   try{
    const next=await recognize(base,token);
    if(token!==engine.generation)return;
    if(next&&next.text!==(old.rawText??old.text)&&Date.now()<deadline){
     if(cloud){const cached=await native({action:'peek-next',text:next.text});if(token!==engine.generation)return;if(cached?.ok&&cached.matched){await nextPage(next,token,cached);return;}}
     if(candidate?.hash===next.hash&&Date.now()-stableSince>=800){await nextPage(next,token);return;}
     if(candidate?.hash!==next.hash){candidate=next;stableSince=Date.now();}
    }
   }catch{invalidate('下一页识别未完成，已停止。请手动检查本页。');return;}
  }
  if(token===engine.generation)invalidate('翻页后未识别到稳定的新正文，已暂停。');
 }
 $('inspect').onclick=refresh;
 $('check-ahead').onclick=async()=>{
  if(!globalThis.WeReadNativeSpeech){status('检查预取需使用桌面版。');return;}
  if((!automatic&&!$('confirmed').checked)||page?.status!=='ready'||!matches(page,read())){status(automatic?'请先整理本页文字，再检查预取。':'请先检查本页并核对文字预览。');return;}
  cancel();const token=engine.generation;engine.state='extracting';status('正在检查当前及后9页，不生成语音…');
  try{const result=await native({action:'check-ahead',text:page.rawText||page.text});if(token!==engine.generation)return;engine.state='idle';status(result.ok?`后台预取验证通过：已独立读取后 ${result.pages||1} 页。`:result.error||'后台预取暂不可用。');}
  catch{if(token===engine.generation){engine.state='idle';status('后台预取验证未完成，请重试。');}}
 };
 async function startReading(cachedOnly=false){
  if(automatic){if(['extracting','formatting','buffering','speaking','paused','turning'].includes(engine.state))return;let reusable=!cachedOnly&&page?.status==='ready'&&page.formatted&&matches(page,read());if(reusable&&page.source==='ocr'){const token=engine.generation;try{const check=await captureNative(page,token,true);if(token!==engine.generation)return;reusable=check?.ok&&check.hash===page.hash&&matches(page,read());}catch{reusable=false;}}if(!reusable&&!await refresh(false,cachedOnly))return;cancel();cacheOnlyPlayback=cachedOnly;startPage();return;}
  const now=read();
  if(!$('confirmed').checked||!matches(page,now)||page?.status!=='ready'){status('请先检查本页并核对文字预览。');return;}
  cancel();startPage();
 }
 $('start').onclick=()=>startReading();
 $('pause').onclick=()=>{if(engine.state==='speaking'){engine.pause();if(cloud)void native({action:'pause'}).catch(()=>{});else synth.pause();status('已暂停');}};
 $('resume').onclick=()=>{if(chapterPreparing){status('正在准备章节，请稍候。');return;}if(voiceRestart){if(voiceChangePending||!voiceChangeReady){status(voiceChangePending?'正在更新声音，请稍候。':'声音设置暂不可用，请重新打开语音设置。');return;}if(!matches(page,read())){invalidate('页面已变化，请重新朗读。');return;}const snapshot=voiceRestart;voiceRestart=null;engine.state='buffering';status('正在准备新声音…');startPage(false,snapshot);return;}const r=engine.resume();if(cloud&&r!=='ignore')void native({action:'resume'}).catch(()=>{});if(r==='resume'){if(startDeferred){startDeferred=false;speak();}else if(!cloud)synth.resume();status('继续朗读');}else action(r);};
 $('stop').onclick=()=>cancel('已停止');
 $('sample').onclick=()=>{cancel();const token=engine.generation;if(cloud){status(speechConfig.engine==='meoo'?'Meoo 云端正在生成试听音频…':speechConfig.engine==='breeze-api'?'Breeze 云端正在生成试听音频…':speechConfig.engine==='breeze'?'本地 Breeze 正在生成试听音频…':'302 正在生成试听音频…');void native({action:'sample',rate:Number($('rate').value)}).then(result=>{if(token===engine.generation)status(result.ok?'试听完成':result.error);}).catch(()=>{if(token===engine.generation)status('试听失败，请检查语音设置。');});}else utter('你好，这是微信读书朗读声音测试。',()=>status('试听完成'),token,engine.index);};
 $('rate').oninput=()=>{$('speed').textContent=Number($('rate').value).toFixed(1)+'×';publish();};
 $('confirmed').onchange=publish;$('auto').onchange=publish;$('voice').onchange=publish;
 globalThis.WeReadJumpChapter=async(snapshot,index,requestID)=>{
  const target=WeReadAdapter.chapterTarget(document,snapshot,index),old=page;
  if(!automatic||!globalThis.WeReadNativeSpeech||engine.state!=='paused'||!old||!matches(old,read())||!target||voiceChangePending)return {ok:false,error:'章节已变化或不可访问，请重新打开目录。'};
  const jumpID=requestID||{};chapterJumpID=jumpID;utterSerial++;voiceRestart=null;voiceChangePending=false;startDeferred=false;chapterPreparing=false;engine.stop();const generation=engine.generation;engine.state='turning';clearTimeout(turnTimer);synth?.cancel();active=null;status('正在定位章节…');
  try{
   const stopped=await Promise.all([native({action:'cancel'}),layoutNative({action:'cancel'})]);if(generation!==engine.generation)return {ok:false,error:'章节切换已取消。'};if(stopped.some(value=>value?.ok!==true))throw new Error('无法停止当前朗读，请重试。');
   const fresh=WeReadAdapter.chapterTarget(document,snapshot,index);if(!fresh||fresh!==target)throw new Error('目录已变化，请重新打开目录。');
   target.click();const deadline=Date.now()+15000;let candidate=null,stableAt=0,next=null;
   while(generation===engine.generation&&Date.now()<deadline){
    const now=read(),toc=WeReadAdapter.catalog(document);
    if(now.status==='blocked')throw new Error('需要登录、验证或阅读权限，请在微信读书中处理。');
    if(toc.status==='ready'&&toc.chapters.length===snapshot.chapters.length&&toc.chapters[index]?.selected&&toc.chapters.every((item,i)=>item.index===snapshot.chapters[i].index&&item.title===snapshot.chapters[i].title&&item.level===snapshot.chapters[i].level&&item.locked===snapshot.chapters[i].locked)){
     if(now.status==='ready'&&now.text!==(old.rawText??old.text)){if(same(candidate,now)&&Date.now()-stableAt>=800){next=now;break;}if(!same(candidate,now)){candidate=now;stableAt=Date.now();}}
     else if(['unsupported','loading'].includes(now.status)&&now.root&&globalThis.WeReadNativeOCR){const frame=await captureNative(now,generation,true);if(generation!==engine.generation)return {ok:false,error:'章节切换已取消。'};if(frame?.ok&&(!old.hash||frame.hash!==old.hash)){const recognized=await recognize(now,generation);if(recognized&&recognized.hash===frame.hash){next=recognized;break;}}}
    }
    await new Promise(resolve=>setTimeout(resolve,200));
   }
   if(generation!==engine.generation)return {ok:false,error:'章节切换已取消。'};
   if(!next)throw new Error('未能确认目标章节，请在微信读书中检查。');
   const prepared=await prepareText(next,generation);if(!prepared||generation!==engine.generation)return {ok:false,error:'章节切换已取消。'};
   page=prepared;$('preview').value=page.text;const token=engine.start(cloud?WeReadCore.splitAudioText(page.text,speechConfig.engine==='breeze'?120:600):WeReadCore.split(page.text));engine.pause();chapterPreparing=true;status('正在准备章节…');
   if(cloud){const begun=await native({action:'begin',text:page.text,rawText:page.rawText||page.text,chapter:WeReadAdapter.currentChapter(document),agent:page.layoutAgent===true,fallback:page.fallback===true,token,continuous:false,prebuffer:false,cachedOnly:cacheOnlyPlayback});if(token!==engine.generation)return {ok:false,error:'章节切换已取消。'};if(!begun?.ok)throw new Error(begun?.error||'章节音频准备失败。');const paused=await native({action:'pause'});if(token!==engine.generation)return {ok:false,error:'章节切换已取消。'};if(!paused?.ok)throw new Error(paused?.error||'暂停音频失败。');chapterPreparing=false;speak();}
   else{chapterPreparing=false;startDeferred=true;status('已暂停，点击继续朗读新章节。');}
   return {ok:true};
  }catch(error){if(chapterJumpID===jumpID&&(generation===engine.generation||chapterPreparing)){page=null;cancel(error.message||'章节定位未完成。');}return {ok:false,error:error.message||'章节定位未完成。'};}finally{if(chapterJumpID===jumpID)chapterJumpID=null;}
 };
 globalThis.WeReadAbortChapterJump=requestID=>{if(chapterJumpID===requestID){page=null;cancel('章节定位超时，请在微信读书中检查。');}};
 if(globalThis.WeReadPublishPanel){
  host.style.display='none';
  globalThis.WeReadApplyPanel=async command=>{
   const actions={inspect:'inspect',start:'start',pause:'pause',resume:'resume',stop:'stop',sample:'sample','check-ahead':'check-ahead'};
   if(command?.action==='play-now'){await native({action:'play-now',token:engine.generation});return;}
   if(command?.action==='seek-audio'){
    if(voiceRestart||voiceChangePending||!cloud||!['speaking','paused'].includes(engine.state)||typeof command.id!=='string'||command.id.length>100||(Object.hasOwn(command,'index')?(!Number.isSafeInteger(command.index)||command.index<0):(!Number.isFinite(command.seconds)||command.seconds<0)))return;
    const now=read();if(now.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
    if(!matches(page,now)){
     if(canAcceptSameDom(page,now)){page={...page,url:now.url,urlKey:now.urlKey};}
     else if(!canVerifySameCanvas(page,now)){invalidate('页面已变化，请重新朗读。');return;}
     else{const check=await captureNative(page,engine.generation,true);const latest=read();if(!check?.ok||check.hash!==page.hash||latest.status!=='unsupported'||bookKeyOf(page.url)!==bookKeyOf(latest.url)){invalidate('页面已变化，请重新朗读。');return;}page={...page,url:latest.url,urlKey:latest.urlKey,key:latest.key};}
    }
    const token=engine.generation,serial=++utterSerial;try{const result=await native({action:'seek',id:command.id,...(Object.hasOwn(command,'index')?{index:command.index}:{seconds:command.seconds}),token});if(token!==engine.generation||serial!==utterSerial)return;if(!result?.ok||!Number.isSafeInteger(result.index)||result.index<0||result.index>=engine.sentences.length||!Number.isFinite(result.offset)||result.offset<0){cancel(result?.error||'音频位置无法跳转。');return;}engine.index=result.index;engine.pending=false;speak(result.offset);}catch{if(token===engine.generation&&serial===utterSerial)cancel('音频位置跳转失败。');}return;
   }
   if(command?.action==='start-cached'){if(automatic)await startReading(true);return;}
   if(actions[command?.action])await $(actions[command.action]).onclick();
   else if(command?.action==='invalidate')invalidate('正文缩放已变化，点击朗读重新识别。');
   else if(command?.action==='confirm'&&command.value===true&&(!page||page.status!=='ready'||!matches(page,read())))invalidate('页面已变化，请重新检查正文。');
   else if(['confirm','auto','prebuffer'].includes(command?.action)&&typeof command.value==='boolean')$(command.action==='confirm'?'confirmed':command.action).checked=command.value;
   else if(command?.action==='rate'&&Number.isFinite(command.value)&&command.value>=.5&&command.value<=2){const changed=Number($('rate').value)!==command.value;if(changed&&engine.state==='paused'&&!cloud){globalThis.WeReadPrepareSpeechSettingsChange();voiceChangePending=false;voiceChangeReady=true;status('语速已更新，继续后从当前句开头朗读。');}if(changed&&cloud&&!voiceRestart&&['paused','speaking'].includes(engine.state))void native({action:'rate',token:engine.generation,rate:command.value}).catch(()=>{});$('rate').value=String(command.value);$('rate').oninput();}
   else if(command?.action==='voice'&&!cloud&&Number.isSafeInteger(command.value)&&voices[command.value]){if(engine.state==='paused'&&Number($('voice').value)!==command.value){globalThis.WeReadPrepareSpeechSettingsChange();voiceChangePending=false;voiceChangeReady=true;status('声音设置已更新，继续后从邻近段落开头朗读。');}$('voice').value=String(command.value);}
   publish();
  };
 }
 // Cancel before the site's handlers can turn a page. Panel actions are inside the shadow tree.
 const pageLocked=()=>automatic&&['extracting','formatting','buffering','speaking','paused','turning'].includes(engine.state);
 for(const kind of ['wheel','pointerdown','touchstart','keydown','click'])window.addEventListener(kind,e=>{if(e.isTrusted&&pageLocked()&&!e.composedPath().includes(host)){e.preventDefault();e.stopImmediatePropagation();}},{capture:true,passive:false});
 document.addEventListener('click',e=>{if(e.isTrusted&&!e.composedPath().includes(host)&&(page||['speaking','paused','turning','extracting','formatting','buffering'].includes(engine.state)))invalidate('页面操作已停止朗读，请重新检查。');},true);
 document.addEventListener('keydown',e=>{if(!e.composedPath().includes(host)&&['ArrowLeft','ArrowRight','PageDown','PageUp',' '].includes(e.key))invalidate('键盘导航已停止朗读，请重新检查。');},true);
 const observer=new MutationObserver(()=>{
  if(!['speaking','paused','buffering'].includes(engine.state))return;
  const current=read();
  if(current.status==='blocked'){invalidate('需要登录、验证或阅读权限，已停止。');return;}
  if(matches(page,current))return;
  if(canAcceptSameDom(page,current)){page={...page,url:current.url,urlKey:current.urlKey};return;}
  if(canVerifySameCanvas(page,current)){
   verifySameCanvasAndRun(page,engine.generation,['speaking','paused','buffering'],()=>{},()=>invalidate('正文或访问状态发生变化，请重新检查。'));
   return;
  }
  invalidate('正文或访问状态发生变化，请重新检查。');
 });
 observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['src','style','class']});
 window.addEventListener('resize',()=>{const size=viewportSize(),outer=outerViewport();if(navigationPending||recoveryPending||engine.state==='turning'){inspectViewport=size;inspectOuter=outer;return;}const baseline=page?.viewport||inspectViewport,baseOuter=page?.outerViewport||inspectOuter;if(baseline&&size===baseline)return;if(['extracting','formatting','buffering'].includes(engine.state)&&page?.source!=='ocr'&&baseOuter&&outer===baseOuter){inspectViewport=size;if(page)page.viewport=size;return;}inspectViewport=size;inspectOuter=outer;if(page||['extracting','formatting'].includes(engine.state))invalidate('窗口大小已变化，请重新检查本页。');});
 document.addEventListener('scroll',e=>{if(navigationPending||recoveryPending||engine.state==='turning')return;if(!e.isTrusted&&['speaking','paused','buffering'].includes(engine.state))return;if((page?.source==='ocr'||['extracting','formatting'].includes(engine.state))&&!e.composedPath().includes(host))invalidate('页面滚动后请重新检查正文。');},true);
 for(const event of ['wheel','pointerdown','touchstart'])document.addEventListener(event,e=>{if(e.isTrusted&&!e.composedPath().includes(host)&&(page||['buffering','turning','extracting','formatting'].includes(engine.state)))invalidate('页面操作已停止朗读，请重新检查。');},true);
 window.addEventListener('pagehide',()=>{cancel(undefined,!navigationPending);observer.disconnect();});
 synth?.addEventListener('voiceschanged',loadVoices);loadVoices();loadSpeech();
})();
