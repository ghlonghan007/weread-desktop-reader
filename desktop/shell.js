'use strict';
const $=id=>document.getElementById(id),api=window.reader;
let context={mode:'home',books:[],rate:1,zoom:.5,loading:false,auto:true},panel=null,precacheState=null;
const coverPalette=['#33404C','#4C3A44','#3C4A3B','#3A3A50','#50432F','#46372E','#384848','#4B3C32','#364252','#484232','#3F354B','#3B4742'];

function status(text){if($('status')){$('status').textContent=text;$('status').title=text;}}
async function run(task){try{const result=await task();if(result&&result.ok===false)throw new Error(result.error||'操作未完成。');return result;}catch(error){status(error.message||'操作未完成，请重试。');return null;}}
const command=action=>run(()=>api.panelCommand(typeof action==='string'?{action}:action));
function open(url){return run(()=>api.openBook(url));}

function formatBytes(bytes){
 if(!Number.isFinite(bytes)||bytes<=0)return '0 MB';
 if(bytes>=1024*1024*1024)return (bytes/1024/1024/1024).toFixed(1)+' GB';
 return Math.max(0.1,bytes/1024/1024).toFixed(bytes>=10*1024*1024?0:1)+' MB';
}
function bookIdentityOf(url){
 try{const p=new URL(url).pathname.replace(/\/$/,''),part=p.slice('/web/reader/'.length),m=part.match(/^([a-z0-9]{23,24})k[a-f0-9]+$/i);return m?'/web/reader/'+m[1].toLowerCase():p;}catch{return url;}
}
function voiceLabel(){
 const p=panel;
 if(p?.engine==='breeze')return '本地 Breeze · '+(p.voiceName||'原声旁白');
 if(p?.engine==='breeze-api')return `Breeze 云端 · ${p.voice||''}`;
 if(p?.engine==='meoo')return `Meoo 云端 · ${p.voiceName||p.voice||''}`;
 if(p?.cloud)return `302 云端 · ${p.model||'tts'} · ${p.voice||''}`;
 if(p?.voices?.[p.voiceIndex]?.name)return p.voices[p.voiceIndex].name;
 return '本地 Breeze · 4bit';
}
function statusChannelText(){
 const p=panel,rate=Number(p?.rate||context.rate||1).toFixed(1)+'X';
 if(p?.engine==='breeze')return `CH BREEZE-LOCAL · ${(p.voiceName||'4BIT').toUpperCase()} · ${rate}`;
 if(p?.engine==='breeze-api')return `CH BREEZE-CLOUD · ${(p.voice||'API').toUpperCase()} · ${rate}`;
 if(p?.engine==='meoo')return `CH MEOO-CLOUD · ${(p.voice||'TTS').toUpperCase()} · ${rate}`;
 if(p?.cloud)return `CH 302-CLOUD · ${(p.model||'TTS').toUpperCase()} · ${rate}`;
 if(p?.engine==='system')return `CH MACOS-VOICE · ${rate}`;
 return `CH NIGHT-CONSOLE · ${rate}`;
}

async function enqueueBookCache(book,{openWindow=true}={}){
 if(!api.precache)return api.openPrecache?.();
 const payload={action:'enqueue',url:book.url,title:book.title||'',author:book.author||'',chapter:book.chapter||'',anchorText:book.anchorText||'',scope:{mode:'chapter',count:1}};
 let res=await api.precache(payload);
 if(res&&res.ok===false&&res.code==='CLOUD_FEE_CONFIRM_REQUIRED'){
  const ok=typeof window.confirm==='function'?window.confirm('302 / Breeze / Meoo 云端按用量扣费：预缓存会提前合成语音并计费，是否确认开启并加入预缓存队列？'):true;
  if(!ok)return;
  res=await api.precache({...payload,confirmCloudFee:true});
 }
 if(res&&res.ok===false){status(res.error||'未能加入预缓存队列。');return;}
 status(`PRECACHE · 已将《${book.title||'当前书页'}》加入后台异步缓存（播放优先）`);
 if(openWindow)await api.openPrecache?.();
}

function renderPrecacheIndicators(){
 const badge=$('precache-badge');
 if(badge){
  const active=(precacheState?.counts?.active||0)+(precacheState?.counts?.queued||0);
  badge.hidden=active<=0;
  badge.textContent=active>0?String(active):'';
 }
 const deckBtn=$('deck-precache-btn');
 if(deckBtn){
  const curId=context.url?bookIdentityOf(context.url):'';
  const task=curId?(precacheState?.tasks||[]).find(t=>t.book===curId&&['downloading','queued','completed'].includes(t.status)):null;
  const span=deckBtn.querySelector('span');
  if(span){
   if(task?.status==='downloading'){
    const textPart=task.crawling?`整理 ${task.pagesFormatted||0}页`:`已整理 ${task.pagesFormatted||task.pagesTotal||0}页`;
    span.textContent=`${textPart} · 语音 ${task.segmentsDone}/${task.segmentsTotal||'?'}`;
   }else if(task?.status==='queued'){
    span.textContent='排队缓存中';
   }else if(task?.status==='completed'){
    span.textContent='本章已缓存';
   }else{
    span.textContent='缓存本章';
   }
  }
 }
}

function renderBooks(){
 const books=context.books||[];
 $('books').replaceChildren();
 $('empty-shelf').hidden=books.length>0;
 $('recent-hero').hidden=!books.length;
 $('shelf-count').textContent=books.length?`QUEUE · ${String(books.length).padStart(2,'0')} BOOKS · 本机记录`:'QUEUE · 0 BOOKS · 本机记录';
 const rateText=Number(context.rate||1).toFixed(1)+'x';
 if($('hero-voice-text'))$('hero-voice-text').textContent=`${voiceLabel()} · ${rateText}`;
 if(books.length){
  const current=books[0],curId=bookIdentityOf(current.url);
  const cachedTask=(precacheState?.tasks||[]).find(t=>t.book===curId);
  $('recent-title').textContent=current.title;
  if($('recent-author'))$('recent-author').textContent=current.author||'';
  if($('recent-cover'))$('recent-cover').textContent=current.title;
  const metaParts=[current.author||'微信读书',cachedTask?.chapter||'最近阅读',cachedTask?.status==='completed'?`已离线缓存 ${formatBytes(cachedTask.audioBytes)}`:'阅读位置由微信读书保留','当前账号可读'].filter(Boolean);
  $('recent-meta').textContent=metaParts.join(' · ');
  if($('hero-track-fill'))$('hero-track-fill').style.width=(cachedTask?.progress?Math.max(12,cachedTask.progress):36)+'%';
  if($('hero-progress-readout'))$('hero-progress-readout').textContent=cachedTask?`${cachedTask.progress}% · ${cachedTask.scopeText||'本章'}`:'READY · 点击右侧播放继续聆听';
  $('resume-book').onclick=()=>open(current.url);
  if($('hero-cache-btn'))$('hero-cache-btn').onclick=()=>void enqueueBookCache(current);
 }
 books.forEach((book,index)=>{
  const row=document.createElement('div');
  row.className='book-card';
  row.setAttribute('role','button');
  row.tabIndex=0;
  row.title='打开 '+book.title;
  const idx=document.createElement('span');
  idx.className='book-index';
  idx.textContent=String(index+1).padStart(2,'0');
  const cover=document.createElement('span');
  cover.className='book-cover';
  cover.style.background=coverPalette[index%coverPalette.length];
  cover.textContent=book.title.slice(0,6);
  const identity=document.createElement('span');
  identity.className='book-identity';
  const name=document.createElement('strong');
  name.className='book-name';
  name.textContent=book.title;
  const author=document.createElement('span');
  author.className='book-author';
  const dateText=Number.isFinite(book.openedAt)?new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'}).format(new Date(book.openedAt)):'';
  author.textContent=[book.author||'微信读书',dateText].filter(Boolean).join(' · ');
  identity.append(name,author);

  const bookId=bookIdentityOf(book.url);
  const task=(precacheState?.tasks||[]).find(t=>t.book===bookId);
  const track=document.createElement('span');
  track.className='book-mini-track';
  const fill=document.createElement('span');
  fill.className='book-mini-fill'+(task?.status==='completed'?' cached':'');
  fill.style.width=(task?Math.max(8,task.progress):0)+'%';
  track.append(fill);

  const pct=document.createElement('span');
  pct.className='book-pct';
  pct.textContent=task?(task.status==='completed'?'已缓存':`${task.progress}%`):(dateText||'本机');

  const lampWrap=document.createElement('span');
  lampWrap.className='book-lamp';
  const dot=document.createElement('span');
  dot.className='lamp '+(task?.status==='failed'?'red':task?.status==='downloading'?'amber':'green');
  const stateLabel=document.createElement('span');
  stateLabel.textContent=task?.status==='downloading'?'缓存中':task?.status==='failed'?'待重试':'可听';
  lampWrap.append(dot,stateLabel);

  const cacheBtn=document.createElement('button');
  cacheBtn.type='button';
  cacheBtn.className='book-row-cache';
  cacheBtn.textContent=task?.status==='completed'?'管理缓存':'缓存';
  cacheBtn.onclick=event=>{event.stopPropagation();void enqueueBookCache(book);};

  row.append(idx,cover,identity,track,pct,lampWrap,cacheBtn);
  row.onclick=()=>open(book.url);
  row.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open(book.url);}};
  $('books').append(row);
 });
}

function renderSegmentTicks(count,currentIndex,active){
 const host=$('segment-ticks');if(!host)return;
 host.replaceChildren();
 const total=Math.min(24,Math.max(12,count||12));
 const mappedCurrent=count>0?Math.floor((Math.min(currentIndex,count-1)/Math.max(1,count))*total):-1;
 for(let i=0;i<total;i++){
  const tick=document.createElement('span');
  tick.className='seg-tick';
  if(active&&count>0){
   if(i<mappedCurrent)tick.classList.add('done');
   else if(i===mappedCurrent)tick.classList.add('active');
  }
  host.append(tick);
 }
}

function renderPanel(){
 const p=panel,ready=Boolean(p?.ready),active=p&&['speaking','paused','turning'].includes(p.state),busy=['extracting','formatting','buffering'].includes(p?.state);
 $('reader-deck').hidden=context.mode!=='reader';
 document.body.classList.toggle('is-playing',p?.state==='speaking');
 const phaseText=p?.state==='buffering'?'预缓存准备中':p?.state==='formatting'?'正在自动排版':busy?'正在识别本页':p?.state==='paused'?'已暂停':p?.state==='speaking'?'正在朗读 · 本页正文':p?.state==='turning'?'正在翻页':ready?(p.layoutFallback?'正文已就绪 · 本地排版':p.layoutAgent?'正文已整理 · Agent':'正文已就绪 · 可直接朗读'):'点击朗读自动识别本页';
 $('phase').textContent=phaseText;
 $('phase').className='badge '+(ready&&!busy?'success':busy||active?'busy':'');
 if($('deck-lamp'))$('deck-lamp').className='lamp '+(busy||p?.state==='speaking'?'amber':ready?'green':'');

 const count=p?.count||0,curSeg=count?Math.min((p?.index||0)+1,count):0;
 if($('seg-code'))$('seg-code').textContent=`SEG ${String(curSeg).padStart(2,'0')}/${String(count).padStart(2,'0')}`;
 renderSegmentTicks(count,p?.index||0,Boolean(active||ready));

 $('segment-info').textContent=ready?`本页约 ${p.text.length} 字 · ${p.source==='ocr'?'本机 OCR 识别':'纯文字页'}`:'点击朗读，自动识别并整理正文';
 if($('lyrics-source-label'))$('lyrics-source-label').textContent=p?.source==='ocr'?'图像识别页':'纯文字页';
 if($('lyrics-crumb-text')&&context.bookTitle)$('lyrics-crumb-text').textContent=`${context.bookTitle}${count?` / SEG ${String(curSeg).padStart(2,'0')}`:''}`;

 $('preview-snippet').textContent=ready?`“${p.text.replace(/\s+/g,' ').slice(0,72)}…”`:'识别后可在此查看本页全文预览';
 $('preview-button').disabled=!ready;

 $('start').disabled=context.loading||!p||p.state==='turning'||busy;
 const startLabel=p?.state==='speaking'?'暂停':p?.state==='paused'?'继续':busy?'准备中…':'朗读';
 if($('start-label'))$('start-label').textContent=startLabel;
 $('start').setAttribute('aria-label',startLabel);
 $('start').title=startLabel;
 if($('start-icon'))$('start-icon').src=p?.state==='speaking'?'icons/pause.svg':'icons/play.svg';

 $('inspect').disabled=context.loading||!p||busy;
 if($('deck-recheck'))$('deck-recheck').disabled=context.loading||!p||busy;
 if($('deck-sample'))$('deck-sample').disabled=context.loading||!p||busy;
 $('pause').disabled=p?.state!=='speaking';
 $('resume').disabled=p?.state!=='paused';
 $('stop').disabled=!p;
 $('check-ahead').disabled=!ready||busy||Boolean(active);
 $('prebuffer').checked=p?.prebuffer!==false;
 $('prebuffer').disabled=!p||!p.cloud||Boolean(active)||busy;

 const autoOn=p?p.auto!==false:context.auto!==false;
 $('auto').checked=autoOn;
 $('auto').disabled=!p;
 if($('auto-toggle')){
  $('auto-toggle').classList.toggle('on',autoOn);
  $('auto-toggle').setAttribute('aria-checked',String(autoOn));
  $('auto-toggle').disabled=!p;
 }

 const voice=voiceLabel();
 if($('voice-chip-text'))$('voice-chip-text').textContent=voice;
 else $('voice-chip').textContent=voice;
 $('voice-chip').title=voice;
 $('status-voice').textContent=statusChannelText();
 $('panel-status').textContent=p?.status||'图像页自动本机文字识别 · 失败即停止并说明原因 — 不自动换声音，不自动购买';
 $('panel-status').title=p?.status||'';

 const rateVal=Number(p?.rate||context.rate||1);
 $('rate').value=String(rateVal);
 $('speed').textContent=rateVal.toFixed(1)+'×';
 if($('rate-down'))$('rate-down').disabled=rateVal<=0.5;
 if($('rate-up'))$('rate-up').disabled=rateVal>=2.0;

 $('native-voice-wrap').hidden=!p||p.cloud;
 const select=$('native-voice');select.replaceChildren();
 for(const [i,v] of (p?.voices||[]).entries()){
  const option=document.createElement('option');
  option.value=String(i);
  option.textContent=v.name+(v.local?'（本机）':'（联网）');
  option.selected=i===p.voiceIndex;
  select.append(option);
 }
 select.disabled=Boolean(active)||busy;
}

function lockControls(){
 const locked=context.locked===true;
 $('home').disabled=locked;
 $('page-lock-state').hidden=!locked;
 document.body.classList.toggle('reading-locked',locked);
 $('url').readOnly=locked;
 $('book').querySelector('button[type=submit]')?.setAttribute('aria-disabled',String(locked));
 for(const id of ['back','forward','reload','home','zoom-out','zoom-in','zoom-reset'])if($(id)&&locked)$(id).disabled=true;
 const submit=$('book').querySelector('button.primary');
 if(submit)submit.disabled=locked;
}

function onContext(value){
 if(!value)return;
 context={...context,...value};
 if(Object.hasOwn(value,'panel'))panel=value.panel;
 document.body.dataset.mode=context.mode;
 $('window-title').textContent=context.mode==='reader'&&context.bookTitle?context.bookTitle:'微信读书朗读器';
 if($('window-sub'))$('window-sub').textContent=context.mode==='reader'?'READING DECK':context.mode==='official'?'OFFICIAL WEB':'NIGHT CONSOLE';
 if(context.url&&document.activeElement!==$('url'))$('url').value=context.url;
 $('back').disabled=context.mode==='home'&&!context.canBack;
 $('forward').disabled=!context.canForward;
 $('reload').disabled=context.mode==='home'||context.loading;
 const zoom=context.zoom||.5;
 $('zoom-reset').textContent=Math.round(zoom*100)+'%';
 $('zoom-reset').setAttribute('aria-label','正文缩放 '+Math.round(zoom*100)+'%，点击恢复 100%');
 $('zoom-out').disabled=context.mode!=='reader'||context.loading||zoom<=.5;
 $('zoom-in').disabled=context.mode!=='reader'||context.loading||zoom>=1.5;
 $('zoom-reset').disabled=context.mode!=='reader'||context.loading;
 renderBooks();
 renderPanel();
 renderPrecacheIndicators();
 lockControls();
}

api.onContext(onContext);
api.onPanel(value=>{panel=value;renderPanel();});
api.onStatus(status);
api.onPrecache?.(value=>{precacheState=value;renderPrecacheIndicators();renderBooks();});

void run(()=>api.getContext()).then(value=>{if(value)onContext(value);});
if(api.precache)void api.precache({action:'get'}).then(res=>{if(res?.ok){precacheState=res;renderPrecacheIndicators();renderBooks();}}).catch(()=>{});

$('book').onsubmit=event=>{event.preventDefault();return open($('url').value.trim());};
for(const name of ['back','forward','reload','home'])if($(name))$(name).onclick=()=>run(()=>api.navigate(name));
for(const id of ['account','official-shelf','official-link','empty-login'])if($(id))$(id).onclick=()=>run(()=>api.navigate('official'));
for(const id of ['settings-button','voice-chip','voice-switch-link','rail-settings','hero-voice-chip'])if($(id))$(id).onclick=()=>run(()=>api.openSpeechSettings());
for(const id of ['cache-book-button','rail-precache','open-precache-home'])if($(id))$(id).onclick=()=>run(()=>api.openPrecache?api.openPrecache():api.openSpeechSettings('precache'));

if($('rail-shelf'))$('rail-shelf').onclick=()=>{if($('link-drawer'))$('link-drawer').hidden=true;};
if($('rail-back'))$('rail-back').onclick=()=>run(()=>api.navigate('official'));
if($('rail-refresh'))$('rail-refresh').onclick=()=>{void run(()=>api.getContext()).then(value=>{if(value)onContext(value);});if(api.precache)void api.precache({action:'get'}).then(r=>{if(r?.ok){precacheState=r;renderPrecacheIndicators();renderBooks();}}).catch(()=>{});};
if($('rail-link'))$('rail-link').onclick=()=>{const d=$('link-drawer');if(d){d.hidden=!d.hidden;if(!d.hidden)$('home-url')?.focus();}};
if($('empty-paste'))$('empty-paste').onclick=()=>{const d=$('link-drawer');if(d){d.hidden=false;$('home-url')?.focus();}};
if($('home-open-url'))$('home-open-url').onclick=()=>open($('home-url').value.trim());
if($('home-url'))$('home-url').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void open($('home-url').value.trim());}};

if($('deck-precache-btn'))$('deck-precache-btn').onclick=()=>{
 if(!context.url)return;
 const curId=bookIdentityOf(context.url);
 const existing=(precacheState?.tasks||[]).find(t=>t.book===curId&&['downloading','queued','completed'].includes(t.status));
 if(existing)return run(()=>api.openPrecache?api.openPrecache():api.openSpeechSettings('precache'));
 const playing=['speaking','paused','buffering','turning'].includes(panel?.state)||context.locked===true;
 void enqueueBookCache({url:context.url,title:context.bookTitle||'当前书籍',anchorText:panel?.ready?panel.text:''},{openWindow:!playing});
};

for(const id of ['inspect','pause','resume','stop','check-ahead'])if($(id))$(id).onclick=()=>command(id);
if($('deck-recheck'))$('deck-recheck').onclick=()=>command('inspect');
if($('deck-sample'))$('deck-sample').onclick=()=>command('sample');
$('start').onclick=()=>command(panel?.state==='speaking'?'pause':panel?.state==='paused'?'resume':'start');

function stepRate(delta){
 const current=Number($('rate').value)||1;
 const next=Math.round(Math.min(2,Math.max(0.5,current+delta))*10)/10;
 $('rate').value=String(next);
 $('speed').textContent=next.toFixed(1)+'×';
 void command({action:'rate',value:next});
}
if($('rate-down'))$('rate-down').onclick=()=>stepRate(-0.1);
if($('rate-up'))$('rate-up').onclick=()=>stepRate(0.1);

$('auto').onchange=()=>command({action:'auto',value:$('auto').checked});
if($('auto-toggle'))$('auto-toggle').onclick=()=>{const next=!$('auto').checked;$('auto').checked=next;if($('auto-toggle')){$('auto-toggle').classList.toggle('on',next);$('auto-toggle').setAttribute('aria-checked',String(next));}void command({action:'auto',value:next});};
$('rate').oninput=()=>{$('speed').textContent=Number($('rate').value).toFixed(1)+'×';};
$('rate').onchange=()=>command({action:'rate',value:Number($('rate').value)});
$('native-voice').onchange=()=>command({action:'voice',value:Number($('native-voice').value)});
$('preview-button').onclick=()=>run(()=>api.openPreview());

const tick=()=>{$('clock').textContent=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());};
tick();setInterval(tick,30000);

$('layout-settings').onclick=()=>run(()=>api.openSpeechSettings('layout'));
for(const [id,action] of [['zoom-out','out'],['zoom-in','in'],['zoom-reset','reset']])$(id).onclick=()=>run(()=>api.setZoom(action));

api.onCache?.(value=>{
 const ready=value?.readyPages?.length||0,target=value?.current?Math.max(0,value.last-value.current+1):0;
 const playback=value?.lastPlayback;
 const suffix=playback?` · 第${playback.page}页${playback.hit?'命中':'生成'}${playback.turnGapMs!==null?' · 间隔'+(playback.turnGapMs/1000).toFixed(1)+'s':''}`:'';
 $('cache-status').textContent=target?`已缓存 ${ready}/${target} 页（${value.current}–${value.last}） · 已读 ${value.knownPages} 页 · 已完成 ${value.readySegments||0}/${value.totalSegments||0} 段${suffix}${value.blocked?' · '+(value.error||'预取已停止'):''}`:value?.retainedSegments>0?`本机保留 ${value.retainedSegments} 段缓存 · 点击朗读直接播放`:'自动缓存已开启 · 点击朗读后准备后5页';
 $('cache-status').title=value?.error||$('cache-status').textContent;
 $('play-now').hidden=true;
});
$('play-now').onclick=()=>command('play-now');
$('prebuffer').onchange=()=>command({action:'prebuffer',value:$('prebuffer').checked});
