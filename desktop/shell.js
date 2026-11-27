'use strict';
const $=id=>document.getElementById(id),api=window.reader;
let libraryTab='recent',verifiedLibrary=[],libraryLoading=false,libraryError='',libraryVersion=0;
let context={mode:'home',books:[],bookmarks:[],rate:1,zoom:.5,loading:false,auto:true,lastChapter:''},panel=null,precacheState=null;
let retryPageId=null,retryCache=null,retryBusy=false,retryAttempt=0,retryMessage='';
function renderRetry(){const same=Boolean(retryPageId&&retryCache?.pageId===retryPageId),blocked=same&&retryCache?.blocked===true,show=context.mode==='reader'&&context.listening===true&&panel?.cloud===true&&panel?.accessBlocked!==true&&(blocked||retryBusy);$('retry-card').hidden=!show;$('retry-message').textContent=!show?'':retryBusy?'正在重试后续缓存…':retryMessage||retryCache?.error||'请检查网络或声音服务后重试。';$('retry-ahead').hidden=!show||panel?.state!=='paused';$('retry-ahead').disabled=retryBusy||!blocked;}
let pendingDetailReturn=null;
let pendingCacheClear=null;
let voicePickerRequest=0,voicePickerBusy=false;
let audioPreparing=false;
let preparationReturnFocus=null;
function renderPreparation(){const overlay=$('listening-preparation-overlay'),show=context.mode==='reader'&&context.listening===true&&['extracting','formatting'].includes(panel?.state);if(show){$('preparation-title').textContent=panel.state==='formatting'?'正在整理正文':'正在识别正文';if(overlay.hidden){preparationReturnFocus=document.activeElement;overlay.hidden=false;$('listening-preparation-stop').focus();}}else if(!overlay.hidden){overlay.hidden=true;if(context.listening===true&&preparationReturnFocus?.isConnected)preparationReturnFocus.focus();preparationReturnFocus=null;}}
function renderAudioWait(){$('listening-audio-wait').hidden=!(audioPreparing&&context.mode==='reader'&&context.listening===true&&panel?.cloud===true&&panel.state==='speaking');}
const coverPalette=['#d6c9b2','#bfcec5','#d9d0c1','#cbd1c7','#d7c8bc','#c8c9bd','#d7d3c5','#c7d1ce'];
const textSizes=['small','medium','large'];let textSize='medium';try{const saved=window.localStorage?.getItem('weread-listening-text-size');if(textSizes.includes(saved))textSize=saved;}catch{}document.body.dataset.textSize=textSize;$('listening-text-size').value=textSize;$('listening-text-size').onchange=()=>{const next=$('listening-text-size').value;if(!textSizes.includes(next)){$('listening-text-size').value=textSize;return;}textSize=next;document.body.dataset.textSize=next;try{window.localStorage?.setItem('weread-listening-text-size',next);}catch{}};

function status(text){if($('status')){$('status').textContent=text;$('status').title=text;}}
async function run(task){try{const result=await task();if(result&&result.ok===false)throw new Error(result.error||'操作未完成。');return result;}catch(error){status(error.message||'操作未完成，请重试。');return null;}}
const command=action=>run(()=>api.panelCommand(typeof action==='string'?{action}:action));
let failedBookURL='',failedBookListen=false,failedBookChapter='',failedBookCachedOnly=false,bookOpenSerial=0,bookErrorFocus=null,pendingBookStart=null;
function cancelBookStart(){if(pendingBookStart){clearTimeout(pendingBookStart.timer);clearTimeout(pendingBookStart.stableTimer);pendingBookStart=null;}}
function maybeStartBook(){
 const pending=pendingBookStart;if(!pending)return;
 if(context.mode==='official'&&!context.loading){cancelBookStart();status('请先在微信读书登录并打开书籍，再点击朗读。');return;}
 if(context.mode==='home'&&pending.seenReader){cancelBookStart();return;}
 if(context.mode!=='reader'||context.loading||!context.url){clearTimeout(pending.stableTimer);pending.stableTimer=null;return;}
 pending.seenReader=true;if(bookIdentityOf(context.url)!==pending.book||(pending.chapter&&chapterPath(context.url)!==pending.path)){cancelBookStart();if(pending.chapter)status('章节链接已变化，请在微信读书确认后重新朗读。');return;}
 if(panel?.url===context.url&&panel.state!=='idle'){cancelBookStart();return;}
 if(!panel||panel.url!==context.url||(pending.chapter&&panel.chapter!==pending.chapter)){clearTimeout(pending.stableTimer);pending.stableTimer=null;return;}
 if(pending.stableTimer!==null)return;
 pending.stableTimer=setTimeout(()=>{if(pendingBookStart!==pending)return;pending.stableTimer=null;if(context.mode!=='reader'||context.loading||bookIdentityOf(context.url)!==pending.book||!panel||panel.url!==context.url||panel.state!=='idle'||(pending.chapter&&(chapterPath(context.url)!==pending.path||panel.chapter!==pending.chapter))){maybeStartBook();return;}cancelBookStart();void command(pending.cachedOnly?'start-cached':'start');},1500);
}
function closeBookError(){bookOpenSerial++;cancelBookStart();failedBookURL='';failedBookListen=false;failedBookChapter='';failedBookCachedOnly=false;$('book-error-overlay').hidden=true;bookErrorFocus?.focus();bookErrorFocus=null;}
async function open(url,{listen=false,expectedChapter='',cachedOnly=false}={}){
 cancelBookStart();closeTopOverlays();
 const serial=++bookOpenSerial,fromHome=context.mode==='home';let result;
 try{result=await api.openBook(url);}catch{result={ok:false,error:'书页加载失败，请检查网络后重试。'};}
 if(serial!==bookOpenSerial||result?.code==='SUPERSEDED')return null;
 if(result?.ok!==false){closeLinkDialog(false);$('book-error-overlay').hidden=true;failedBookURL='';failedBookListen=false;failedBookChapter='';bookErrorFocus=null;if(listen){const pending={book:bookIdentityOf(url),path:chapterPath(url),chapter:expectedChapter,cachedOnly,seenReader:false,timer:null,stableTimer:null};pendingBookStart=pending;pending.timer=setTimeout(()=>{if(pendingBookStart===pending){cancelBookStart();status(pending.chapter?'未能确认目标章节，请在微信读书检查后再朗读。':'书页已打开，但朗读尚未准备好，请点击朗读重试。');}},15000);maybeStartBook();}return result;}
 const error=result.error||'请检查链接或网络后重试。';status(error);
 if(fromHome&&(context.mode==='home'||result.returnedToShelf===true)){failedBookURL=url;failedBookListen=listen;failedBookChapter=expectedChapter;failedBookCachedOnly=cachedOnly;if($('book-error-overlay').hidden)bookErrorFocus=document.activeElement;$('book-error-message').textContent=error;$('book-error-overlay').hidden=false;$('book-error-close').focus();}
 return null;
}
$('book-error-close').onclick=closeBookError;
$('book-error-retry').onclick=()=>{if(failedBookURL)return open(failedBookURL,{listen:failedBookListen,expectedChapter:failedBookChapter,cachedOnly:failedBookCachedOnly});};
$('book-error-overlay').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeBookError();}else if(event.key==='Tab'){const first=$('book-error-close'),last=$('book-error-retry');if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}};

function formatBytes(bytes){
 if(!Number.isFinite(bytes)||bytes<=0)return '0 MB';
 if(bytes>=1024*1024*1024)return (bytes/1024/1024/1024).toFixed(1)+' GB';
 return Math.max(0.1,bytes/1024/1024).toFixed(bytes>=10*1024*1024?0:1)+' MB';
}
function bookIdentityOf(url){
 try{const p=new URL(url).pathname.replace(/\/$/,''),part=p.slice('/web/reader/'.length),m=part.match(/^([a-z0-9]{23,24})k[a-f0-9]+$/i);return m?'/web/reader/'+m[1].toLowerCase():p;}catch{return url;}
}
function chapterPath(value){try{const u=new URL(value);return u.origin+u.pathname.replace(/\/$/,'');}catch{return '';}}
function safeChapterURL(value,bookURL){try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='weread.qq.com'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/web\/reader\/[a-z0-9]{23,24}k[a-f0-9]+$/i.test(u.pathname)&&bookIdentityOf(u.href)===bookIdentityOf(bookURL)?u.href:'';}catch{return '';}}
function voiceLabel(){
 const p=panel;
 if(p?.engine==='breeze')return '本地 Breeze · '+(p.voiceName||'原声旁白');
 if(p?.engine==='breeze-api')return `Breeze 云端 · ${p.voice||''}`;
 if(p?.engine==='meoo')return `Meoo 云端 · ${p.voiceName||p.voice||''}`;
 if(p?.cloud)return `302 云端 · ${p.model||'tts'} · ${p.voice||''}`;
 if(p?.voices?.[p.voiceIndex]?.name)return p.voices[p.voiceIndex].name;
 return '语音设置';
}
function statusChannelText(){
 const p=panel,rate=Number(p?.rate||context.rate||1).toFixed(1)+'×';
 if(p?.engine==='breeze')return `BREEZE-LOCAL · ${p.voiceName||'4BIT'} · ${rate}`;
 if(p?.engine==='breeze-api')return `BREEZE-CLOUD · ${(p.voice||'API').toUpperCase()} · ${rate}`;
 if(p?.engine==='meoo')return `MEOO-CLOUD · ${p.voiceName||(p.voice||'TTS').toUpperCase()} · ${rate}`;
 if(p?.cloud)return `302-CLOUD · ${(p.model||'TTS').toUpperCase()} · ${rate}`;
 if(p?.engine==='system')return `MACOS-VOICE · ${rate}`;
 return `BREEZE-LOCAL · ${rate}`;
}
function cleanURLPath(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.hostname!=='weread.qq.com'||!/^\/web\/reader\/[^/]+\/?$/.test(u.pathname))return '';u.search='';u.hash='';return u.href;}catch{return '';}}
function syncOverlayState(){const anyOpen=['reader','official'].includes(context.mode)&&context.listening!==true&&(!$('account-menu')?.hidden||($('history-popover')&&!$('history-popover').hidden)||($('bookmarks-popover')&&!$('bookmarks-popover').hidden));void api.setOverlayOpen?.(anyOpen);}
function closeTopOverlays({restoreFocus=null}={}){if($('account-menu'))$('account-menu').hidden=true;$('account')?.setAttribute('aria-expanded','false');if($('history-popover'))$('history-popover').hidden=true;$('reader-history')?.setAttribute('aria-expanded','false');if($('bookmarks-popover'))$('bookmarks-popover').hidden=true;$('reader-bookmarks')?.setAttribute('aria-expanded','false');syncOverlayState();if(restoreFocus?.isConnected)restoreFocus.focus();}
function renderHistoryPopover(){
 const list=$('history-list'),empty=$('history-empty');if(!list||!empty)return;
 const books=context.books||[];list.replaceChildren();empty.hidden=books.length>0;
 for(const book of books){
  const btn=document.createElement('button'),title=document.createElement('strong'),meta=document.createElement('small');
  btn.type='button';btn.className='popover-item';title.textContent=book.title;
  const parts=[book.author||'',book.lastChapter?`上次听到 ${book.lastChapter}`:''].filter(Boolean);
  meta.textContent=parts.join(' · ')||'最近打开';meta.hidden=!parts.length;
  btn.append(title,meta);btn.onclick=()=>{closeTopOverlays();return open(book.url);};
  list.append(btn);
 }
}
function renderBookmarksPopover(){
 const list=$('bookmarks-list'),empty=$('bookmarks-empty'),toggle=$('bookmark-toggle-current'),count=$('bookmarks-count');
 if(!list||!empty||!toggle||!count)return;
 const bookmarks=context.bookmarks||[],cleanCurrent=context.mode==='reader'?cleanURLPath(context.url):'';
 const bookmarked=Boolean(cleanCurrent&&bookmarks.some(item=>item.url===cleanCurrent));
 count.textContent=`${bookmarks.length} 项`;
 toggle.disabled=!cleanCurrent||!api.bookmark;
 toggle.textContent=!cleanCurrent?'打开书籍后可收藏':bookmarked?'取消收藏当前页':'收藏当前页';
 list.replaceChildren();empty.hidden=bookmarks.length>0;
 for(const item of bookmarks){
  const row=document.createElement('div'),btn=document.createElement('button'),title=document.createElement('strong'),meta=document.createElement('small'),remove=document.createElement('button');
  row.className='popover-row';btn.type='button';btn.className='popover-item';title.textContent=item.title;
  const parts=[item.author||'',item.chapter||''].filter(Boolean);
  meta.textContent=parts.join(' · ')||'已收藏书页';
  btn.append(title,meta);btn.onclick=()=>{closeTopOverlays();return open(item.url);};
  remove.type='button';remove.className='popover-remove';remove.textContent='移除';remove.setAttribute('aria-label',`移除收藏 ${item.title}`);
  remove.onclick=async event=>{event?.stopPropagation?.();if(!api.bookmark)return;const fb=$('bookmark-feedback');try{const res=await api.bookmark({action:'remove',url:item.url});if(!res||res.ok===false)throw new Error(res?.error||'移除失败。');if(fb)fb.textContent='已移除收藏';}catch(error){if(fb)fb.textContent=error.message||'移除失败。';}};
  row.append(btn,remove);list.append(row);
 }
}

async function enqueueBookCache(book,{openWindow=true,scope={mode:'chapter',count:1},chapterOnly=false}={}){
 if(!api.precache){await api.openPrecache?.();return {ok:false,error:'请在缓存任务中添加。'};}
 const metadata={url:book.url,title:book.title||'',author:book.author||'',chapter:book.chapter||''};
 const payload=chapterOnly?{action:'enqueue-chapter',...metadata}:{action:'enqueue',...metadata,anchorText:book.anchorText||'',scope};
 try{
  let res=await api.precache(payload);
  if(res?.ok===false&&res.code==='CLOUD_FEE_CONFIRM_REQUIRED'){
   const ok=typeof window.confirm==='function'&&window.confirm('302 / Breeze / Meoo 云端按用量扣费：预缓存会提前合成语音并计费，是否确认开启并加入预缓存队列？');
   if(!ok)return {ok:false,cancelled:true,error:'未确认云端费用，未加入缓存任务。'};
   res=await api.precache({...payload,confirmCloudFee:true});
  }
  if(!res||res.ok===false)throw new Error(res?.error||'未能加入预缓存队列。');
  status(`PRECACHE · 已将《${book.title||'当前书页'}》加入后台异步缓存（播放优先）`);
  if(openWindow)await api.openPrecache?.();
  return {ok:true};
 }catch(error){const message=error.message||'未能加入预缓存队列。';status(message);return {ok:false,error:message};}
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
    span.textContent='查看缓存任务';
   }else{
    span.textContent='缓存本章';
   }
  }
 }
}

function renderBooks(){
 const allBooks=context.books||[],cachedBooks=new Map();
 for(const item of verifiedLibrary){if(!item.url||!item.title||!(item.segments>0))continue;const id=bookIdentityOf(item.url);if(!cachedBooks.has(id)){const book=allBooks.find(value=>bookIdentityOf(value.url)===id)||{url:item.url,title:item.title,author:item.author||'',openedAt:0};cachedBooks.set(id,{...book,currentSegments:item.currentSegments});}}
 const books=libraryTab==='cached'?(libraryLoading?[]:[...cachedBooks.values()]):allBooks;
 document.body.dataset.shelfEmpty=String(books.length===0);
 $('library-heading').textContent=libraryTab==='cached'?'已缓存':'最近阅读';
 $('library-recent').setAttribute('aria-pressed',String(libraryTab==='recent'));$('library-cached').setAttribute('aria-pressed',String(libraryTab==='cached'));
 $('empty-cache').hidden=libraryTab!=='cached'||books.length>0;$('empty-cache').querySelector('h2').textContent=libraryLoading?'正在检查缓存':libraryError?'无法读取缓存':'还没有缓存的书';$('empty-cache').querySelector('p').textContent=libraryLoading?'正在确认本机缓存，请稍候。':libraryError||'缓存音频后，书籍会显示在这里。';
 $('library-retry').hidden=libraryLoading||!libraryError;
 $('books').replaceChildren();
 $('empty-shelf').hidden=books.length>0||libraryTab==='cached';
 $('recent-hero').hidden=libraryTab==='cached'||!books.length;
 $('shelf-count').textContent=libraryTab==='cached'?`本机缓存 · ${books.length} 本`:`本机最近打开 · ${books.length} 本`;
 const rateText=Number(context.rate||1).toFixed(1)+'x';
 if($('hero-voice-text'))$('hero-voice-text').textContent=`${voiceLabel()} · ${rateText}`;
 if(books.length){
  const current=books[0],curId=bookIdentityOf(current.url);
  const cachedTask=(precacheState?.tasks||[]).find(t=>t.book===curId);
  $('recent-title').textContent=current.title;
  if($('recent-author'))$('recent-author').textContent=current.author||'';
  if($('recent-cover'))$('recent-cover').textContent=current.title;
  const hasAudio=cachedBooks.has(curId);
  const metaParts=[current.author||'微信读书',cachedTask?.chapter||'最近阅读',hasAudio?'本机有缓存音频':'阅读位置由微信读书保留'].filter(Boolean);
  $('recent-meta').textContent=metaParts.join(' · ');
  if($('hero-track-fill'))$('hero-track-fill').style.width=(cachedTask?.progressKnown===true&&Number.isFinite(cachedTask.progress)?Math.max(0,Math.min(100,cachedTask.progress)):0)+'%';
  if($('hero-progress-readout'))$('hero-progress-readout').textContent=cachedTask?(cachedTask.progressKnown===true?`缓存任务 ${cachedTask.progress}% · ${cachedTask.scopeText||'本章'}`:'缓存任务进度待确定'):'READY · 点击右侧播放继续聆听';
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
  const dateText=Number.isFinite(book.openedAt)&&book.openedAt>0&&book.openedAt<=8640000000000000?new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'}).format(new Date(book.openedAt)):'';
  author.textContent=[book.author||'微信读书',dateText?'上次打开 · '+dateText:''].filter(Boolean).join(' · ');
  identity.append(name,author);

  const bookId=bookIdentityOf(book.url);
  const task=(precacheState?.tasks||[]).find(t=>t.book===bookId);
  const track=document.createElement('span');
  track.className='book-mini-track';
  const fill=document.createElement('span');
  const hasAudio=cachedBooks.has(bookId),working=task&&['downloading','queued','paused'].includes(task.status);
  fill.className='book-mini-fill'+(hasAudio?' cached':'');
  fill.style.width=(working&&task.progressKnown===true?Math.max(0,Math.min(100,Number(task.progress)||0)):0)+'%';
  track.append(fill);

  const pct=document.createElement('span');
  pct.className='book-pct';
  const currentSegments=cachedBooks.get(bookId)?.currentSegments;
  pct.textContent=working?(task.progressKnown===true?`缓存 ${task.progress||0}%`:task.status==='paused'?'缓存已暂停':task.status==='queued'?'等待缓存':'正在缓存'):hasAudio?(Number.isSafeInteger(currentSegments)?currentSegments>0?'当前声音有缓存':'其他声音缓存':'缓存声音未确认'):(dateText||'本机');

  const lampWrap=document.createElement('span');
  lampWrap.className='book-lamp';
  const dot=document.createElement('span');
  dot.className='lamp '+(task?.status==='failed'?'red':task?.status==='downloading'?'amber':'green');
  const stateLabel=document.createElement('span');
  stateLabel.textContent=task?.status==='downloading'?'缓存中':task?.status==='failed'?'待重试':hasAudio?'有缓存':'最近打开';
  lampWrap.append(dot,stateLabel);

  const cacheBtn=document.createElement('button');
  cacheBtn.type='button';
  cacheBtn.className='book-row-cache';
  cacheBtn.textContent=libraryTab==='cached'?'查看详情':'打开书籍';
  cacheBtn.onclick=event=>{event.stopPropagation();if(libraryTab==='cached')void showBookDetail(book);else void open(book.url);};

  row.append(idx,cover,identity,track,pct,lampWrap,cacheBtn);
  const more=document.createElement('button'),menu=document.createElement('div');more.type='button';more.className='book-more';more.textContent='···';more.setAttribute('aria-label',book.title+(libraryTab==='cached'?'的缓存操作':'的书籍操作'));more.setAttribute('aria-expanded','false');menu.className='book-menu';menu.hidden=true;
  const close=()=>{menu.hidden=true;more.setAttribute('aria-expanded','false');};
  const menuActions=libraryTab==='cached'?[['查看缓存',()=>showBookDetail(book)],['继续缓存',()=>openCacheScope(book,more)],['清除本书缓存',()=>clearShelfCache(book,more)]]:[['查看缓存',()=>showBookDetail(book)],['缓存更多',()=>openCacheScope(book,more)],...(task||hasAudio?[['管理缓存',()=>run(()=>api.openPrecache?.())]]:[])];
  for(const [label,action] of menuActions){const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=event=>{event.stopPropagation();close();void action();};menu.append(button);}
  more.onclick=event=>{event.stopPropagation();const opening=menu.hidden;document.querySelectorAll('.book-menu').forEach(item=>{item.hidden=true;item.previousElementSibling?.setAttribute('aria-expanded','false');});menu.hidden=!opening;more.setAttribute('aria-expanded',String(opening));if(opening)menu.querySelector('button')?.focus();};
  menu.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();more.focus();}};row.append(more,menu);
  const selectBook=()=>libraryTab==='cached'?showBookDetail(book):open(book.url);
  row.onclick=selectBook;
  row.onkeydown=event=>{if(event.target===row&&(event.key==='Enter'||event.key===' ')){event.preventDefault();void selectBook();}};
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

let mobileTarget=null,mobileRequest=0,mobileSyncBusy=false;
function closeMobileListen(focus=true){
 const target=mobileTarget;
 mobileTarget=null;mobileRequest++;
 $('mobile-listen-overlay').hidden=true;
 $('mobile-listen-key').value='';
 $('mobile-listen-url').value='';
 $('mobile-listen-qr').removeAttribute('src');
 if(focus&&target?.button.isConnected&&!target.button.hidden)target.button.focus();
}
async function showMobileListen(target){
 if(!api.mobileListen||!target.url)return;
 const version=++mobileRequest;
 mobileTarget=target;
 $('mobile-listen-book').textContent=target.title||'当前书籍';
 $('mobile-listen-form').hidden=false;
 $('mobile-listen-address').hidden=true;
 $('mobile-listen-qr').hidden=true;
 $('mobile-listen-start').disabled=true;
 $('mobile-listen-key').value='';
 $('mobile-listen-status').textContent='';
 $('mobile-listen-overlay').hidden=false;
 $('mobile-listen-close').focus();
 try{
  const settings=await api.mobileListen({action:'get'});
  if(version!==mobileRequest)return;
  $('mobile-listen-origin').value=settings?.origin||'';
  $('mobile-listen-key').placeholder=settings?.hasKey?'已保存的密钥':'填写服务管理员密钥';
  $('mobile-listen-start').textContent=settings?.auto?(settings.library?'显示历史书架地址':'显示本书续读地址'):'同步并生成地址';
 }catch{
  if(version===mobileRequest)$('mobile-listen-status').textContent='同步设置暂时无法读取。';
 }finally{if(version===mobileRequest)$('mobile-listen-start').disabled=mobileSyncBusy;}
}
async function syncMobileListen(event){
 event?.preventDefault();
 if(mobileSyncBusy||!mobileTarget)return;
 const version=mobileRequest,{source,url,title}=mobileTarget;
 mobileSyncBusy=true;
 $('mobile-listen-start').disabled=true;
 $('mobile-listen-status').textContent='正在同步正文和已有音频…';
 try{
  const result=await api.mobileListen({action:'sync',source,url,title,origin:$('mobile-listen-origin').value,key:$('mobile-listen-key').value});
  if(version!==mobileRequest)return;
  if(!result?.ok||!result.url)throw new Error(result?.error||'手机同步未完成。');
  $('mobile-listen-url').value=result.url;
  if(/^data:image\/gif;base64,[A-Za-z0-9+/=]+$/u.test(result.qr||'')){
   $('mobile-listen-qr').src=result.qr;$('mobile-listen-qr').hidden=false;
  }
  $('mobile-listen-key').value='';
  $('mobile-listen-form').hidden=true;
  $('mobile-listen-address').hidden=false;
  $('mobile-listen-status').textContent=result.library?'手机打开固定地址，在历史书架选书。':'用手机打开地址继续读。';
  $('mobile-listen-copy').focus();
 }catch(error){
  if(version===mobileRequest)$('mobile-listen-status').textContent=error.message||'手机同步未完成。';
 }finally{
  mobileSyncBusy=false;
  $('mobile-listen-start').disabled=false;
 }
}
$('mobile-listen-close').onclick=()=>closeMobileListen();
$('mobile-listen-form').onsubmit=syncMobileListen;
$('mobile-listen-start').onclick=syncMobileListen;
$('mobile-listen-copy').onclick=async()=>{
 const version=mobileRequest;
 try{
  const result=await api.mobileListen({action:'copy'});
  if(version===mobileRequest)$('mobile-listen-status').textContent=result?.ok?'已复制手机续读地址。':'请手动复制地址。';
 }catch{if(version===mobileRequest)$('mobile-listen-status').textContent='请手动复制地址。';}
};
$('mobile-listen-overlay').onkeydown=event=>{
 if(event.key==='Escape'){event.preventDefault();closeMobileListen();return;}
 if(event.key!=='Tab')return;
 const controls=[...$('mobile-listen-overlay').querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(item=>!item.closest('[hidden]'));
 if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1)?.focus();}
 else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0]?.focus();}
};
$('listening-mobile').onclick=()=>showMobileListen({source:'current',url:context.url,title:context.bookTitle,button:$('listening-mobile')});

function renderPanel(){
 const p=panel;document.body.dataset.playback=p?.state||'idle';document.body.dataset.engine=p?.engine||'unknown';const toggle=$('listening-toggle');toggle.setAttribute('aria-label',p?.state==='paused'?'继续朗读':'暂停朗读');toggle.title=p?.state==='paused'?'继续朗读':'暂停朗读';const ready=Boolean(p?.ready),active=p&&['speaking','paused','turning'].includes(p.state),busy=['extracting','formatting','buffering'].includes(p?.state);
 const mobileVisible=Boolean(api.mobileListen&&context.mode==='reader'&&context.listening===true&&!context.loading&&p?.state==='paused'&&p.ready&&p.url===context.url&&!p.accessBlocked);
 $('listening-mobile').hidden=!mobileVisible;
 if(mobileTarget?.source==='current'&&!mobileVisible)closeMobileListen(false);
 document.body.dataset.accessBlocked=String(p?.accessBlocked===true);$('listening-access').hidden=!(context.mode==='reader'&&context.listening===true&&p?.accessBlocked===true);
 renderAudioWait();
 renderPreparation();
 renderRetry();
 $('reader-deck').hidden=context.mode!=='reader';
 document.body.classList.toggle('is-playing',p?.state==='speaking');
 const phaseText=p?.state==='buffering'?'预缓存准备中':p?.state==='formatting'?'正在自动排版':busy?'正在识别本页':p?.state==='paused'?'已暂停':p?.state==='speaking'?'正在朗读 · 本页正文':p?.state==='turning'?'正在翻页':ready?(p.layoutFallback?'正文已就绪 · 本地排版':p.layoutAgent?'正文已整理 · Agent':'正文已就绪 · 可直接朗读'):'点击朗读自动识别本页';
 const preparing=$('listening-preparing');preparing.hidden=(!busy&&p?.state!=='turning')||!$('listening-preparation-overlay').hidden;preparing.textContent=preparing.hidden?'':p?.state==='buffering'?'正在准备音频…':p?.state==='turning'?'正在翻页…':p?.state==='formatting'?'正在整理正文…':'正在识别正文…';
 $('listening-cancel').hidden=preparing.hidden;
 $('phase').textContent=phaseText;
 $('phase').className='badge '+(ready&&!busy?'success':busy||active?'busy':'');
 if($('deck-lamp'))$('deck-lamp').className='lamp '+(busy||p?.state==='speaking'?'amber':ready?'green':'');

 const count=p?.count||0,curSeg=count?Math.min((p?.index||0)+1,count):0;
 if($('seg-code'))$('seg-code').textContent=`SEG ${String(curSeg).padStart(2,'0')}/${String(count).padStart(2,'0')}`;
 renderSegmentTicks(count,p?.index||0,Boolean(active||ready));

 $('segment-info').textContent=ready?`本页约 ${p.text.length} 字 · ${p.source==='ocr'?'本机 OCR 识别':'纯文字页'}`:'点击朗读，自动识别并整理正文';
 if($('lyrics-source-label'))$('lyrics-source-label').textContent=p?.source==='ocr'?'图像识别页':'纯文字页';
 if($('lyrics-crumb-text'))$('lyrics-crumb-text').textContent='';

 $('preview-snippet').textContent=ready?`“${p.text.replace(/\s+/g,' ').slice(0,72)}…”`:'识别后可在此查看本页全文预览';
 $('preview-button').disabled=!ready;

 $('start').disabled=context.loading||!p||p.state==='turning'||busy;
 const startLabel=p?.state==='speaking'?'暂停':p?.state==='paused'?'继续播放':busy?'准备中…':'开始朗读';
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
 const panelStatus=$('panel-status'),accessBlocked=p?.accessBlocked===true;
 const idleGeneric=!p||(p.state==='idle'&&!accessBlocked&&(!p.status||p.status==='等待检查'));
 const pausedWaiting=context.listening===true&&p?.state==='paused'&&retryCache?.waiting===true&&(!p.status||p.status==='已暂停');
 panelStatus.textContent=accessBlocked?'请在上方微信读书页面完成登录、验证或确认阅读权限，然后点击朗读。':pausedWaiting?'后续内容准备中':idleGeneric?'自动识别、整理并播放，后续内容随播随准备':context.listening===true&&p?.state==='paused'&&p.status==='已暂停'?'':p.status;
 panelStatus.title=panelStatus.textContent;panelStatus.classList.toggle('attention',accessBlocked);
 const voiceNote=$('voice-change-note'),voiceStatus=typeof p?.status==='string'&&/^(正在更新声音|声音设置|无法读取语音设置|语速已更新)/u.test(p.status);voiceNote.hidden=p?.state!=='paused'||!voiceStatus;voiceNote.textContent=voiceNote.hidden?'':p.status;

 const rateVal=Number(p?.rate||context.rate||1);
 $('rate').value=String(rateVal);
 $('speed').textContent=rateVal.toFixed(1)+'×';
 if($('rate-popover-value'))$('rate-popover-value').textContent=rateVal.toFixed(1)+'×';
 if($('rate-down'))$('rate-down').disabled=rateVal<=0.5;
 if($('rate-up'))$('rate-up').disabled=rateVal>=2.0;
 if(p?.state!=='paused'&&$('rate-popover')&&!$('rate-popover').hidden){$('rate-popover').hidden=true;$('rate-toggle')?.setAttribute('aria-expanded','false');}

 $('native-voice-wrap').hidden=!p||p.cloud;
 const select=$('native-voice');select.replaceChildren();
 for(const [i,v] of (p?.voices||[]).entries()){
  const option=document.createElement('option');
  option.value=String(i);
  option.textContent=v.name+(v.local?'（本机）':'（联网）');
  option.selected=i===p.voiceIndex;
  select.append(option);
 }
 select.disabled=Boolean(active&&p?.state!=='paused')||busy;
}

function lockControls(){
 const locked=context.locked===true;
 $('home').disabled=locked;
 $('page-lock-state').hidden=!locked;
 document.body.classList.toggle('reading-locked',locked);
 $('url').readOnly=locked;
 $('book').querySelector('button[type=submit]')?.setAttribute('aria-disabled',String(locked));
 for(const id of ['back','forward','reload','home','zoom-out','zoom-in','zoom-reset'])if($(id)&&locked)$(id).disabled=true;
 const submit=$('book').querySelector('button[type=submit]');
 if(submit)submit.disabled=locked;
}

function onContext(value){
 if(!value)return;
 const oldUrl=context.url,oldMode=context.mode,oldListening=context.listening===true;context={...context,...value};
 if(context.mode!==oldMode||(context.listening===true&&!oldListening))closeTopOverlays();
 if(context.mode!==oldMode&&pendingCacheClear)finishCacheClear(false,false);
 if((context.mode!=='reader'||context.listening!==true)&&!$('voice-picker-overlay').hidden)closeVoicePicker(false,true);
 if(context.mode!==oldMode||(oldUrl&&context.url!==oldUrl)){retryPageId=null;retryCache=null;retryBusy=false;retryMessage='';retryAttempt++;$('listening-error').textContent='';}
 if(context.mode!==oldMode||(context.mode==='reader'&&oldUrl&&context.url!==oldUrl)){closeChapterDrawer(false);if(context.mode!=='home')hideBookDetail(false);}else if((context.mode!=='reader'||context.listening!==true)&&!$('chapter-drawer').hidden)closeChapterDrawer(false);
 if(Object.hasOwn(value,'panel'))panel=value.panel;
 document.body.dataset.mode=context.mode;document.body.dataset.listening=String(context.listening===true);
 if(context.mode!=='reader')audioPreparing=false;renderAudioWait();
 if($('cache-book-button'))$('cache-book-button').hidden=context.mode!=='reader'||context.listening===true;
 if($('reload'))$('reload').hidden=!['reader','official'].includes(context.mode)||context.listening===true;
 $('account').setAttribute('aria-label','设置与管理');$('account').title='设置与管理';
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
 const curStatus=$('status')?.textContent||'';
 if(context.mode==='reader'&&!context.loading&&context.listening!==true&&(context.mode!==oldMode||oldUrl!==context.url||curStatus==='正在打开官方页面…'||curStatus==='书页已打开 · 点击开始朗读'||curStatus.startsWith('书页已打开 · 上次听到 '))){
  status(context.lastChapter?`书页已打开 · 上次听到 ${context.lastChapter}`:'书页已打开 · 点击开始朗读');
 }else if(context.mode==='official'&&!context.loading&&(context.mode!==oldMode||oldUrl!==context.url)){
  status('请在官方页面登录或打开书籍。');
 }
 renderBooks();
 renderHistoryPopover();
 renderBookmarksPopover();
 renderPanel();
 renderPrecacheIndicators();
 lockControls();
 maybeStartBook();
 advanceDetailReturn();
}

api.onContext(onContext);
api.onPlayCachedBook?.(request=>{if(typeof request?.url==='string')void open(request.url,{listen:true,expectedChapter:request.chapter||'',cachedOnly:true});});
api.onPanel(value=>{panel=value;renderPanel();if(value?.state!=='paused'&&!$('voice-picker-overlay').hidden)closeVoicePicker(false,true);if(value?.state!=='paused'&&!$('chapter-drawer').hidden)closeChapterDrawer(false);maybeStartBook();});
api.onStatus(status);
api.onPrecache?.(value=>{
 const oldStorage=precacheState?.storage,oldVoice=precacheState?.voiceRevision;
 precacheState=value;renderPrecacheIndicators();renderDetailTask();
 const nextVoice=Number.isSafeInteger(value?.voiceRevision)?value.voiceRevision:undefined;
 const voiceChanged=nextVoice!==undefined&&(oldVoice!==undefined?oldVoice!==nextVoice:nextVoice>0);
 const audioChanged=oldStorage?.audioCount!==value?.storage?.audioCount;
 if(audioChanged||voiceChanged)void loadVerifiedLibrary();else renderBooks();
 if(detailBook&&!detailClearing){
  if(voiceChanged)void refreshDetailChapters();
  else if(audioChanged||oldStorage?.pageCount!==value?.storage?.pageCount)queueDetailProgressRefresh();
 }
});

void run(()=>api.getContext()).then(value=>{if(value)onContext(value);});
if(api.precache)void api.precache({action:'get'}).then(res=>{if(res?.ok){precacheState=res;renderPrecacheIndicators();renderBooks();}}).catch(()=>{});
if(api.precache)void loadVerifiedLibrary();

$('book').onsubmit=event=>{event.preventDefault();return open($('url').value.trim());};
for(const name of ['back','forward','reload','home'])if($(name))$(name).onclick=()=>{closeTopOverlays();return run(()=>api.navigate(name));};
for(const id of ['official-shelf','official-link','empty-login','header-official'])if($(id))$(id).onclick=()=>run(()=>api.navigate('official'));
for(const id of ['settings-button','voice-switch-link','rail-settings','hero-voice-chip'])if($(id))$(id).onclick=()=>run(()=>api.openSpeechSettings());
$('voice-chip').onclick=()=>{if(context.listening===true&&panel?.state==='paused')return openVoicePicker();return run(()=>api.openSpeechSettings());};
function closeVoicePicker(focus=true,force=false){if(voicePickerBusy&&!force)return;voicePickerRequest++;$('voice-picker-overlay').hidden=true;if(focus)$('voice-chip').focus();}
async function openVoicePicker(){
 const p=panel,request=++voicePickerRequest;if(!p||p.state!=='paused')return;
 $('voice-picker-overlay').hidden=false;$('voice-picker-close').focus();$('voice-picker-list').replaceChildren();$('voice-picker-status').textContent='';
 let voices=[],current;
 if(p.engine==='system'||!p.cloud){voices=(p.voices||[]).map((voice,index)=>({id:index,name:voice.name,description:voice.local?'本机声音':'联网声音'}));current=p.voiceIndex;}
 else if(p.engine==='breeze'&&api.quickBreezeVoice){$('voice-picker-status').textContent='正在读取声音…';try{const result=await api.quickBreezeVoice({action:'list'});if(!result?.ok)throw new Error(result?.error||'无法读取声音。');voices=result.voices;current=result.current;}catch(error){if(request===voicePickerRequest)$('voice-picker-status').textContent=error.message;return;}}
 else {$('voice-picker-status').textContent='当前渠道的音色可在声音设置中调整。';return;}
 if(request!==voicePickerRequest||$('voice-picker-overlay').hidden)return;$('voice-picker-status').textContent=voices.length?'':'暂无可用声音。';
 for(const voice of voices){const button=document.createElement('button'),info=document.createElement('span'),name=document.createElement('strong'),description=document.createElement('small'),mark=document.createElement('em');button.type='button';name.textContent=voice.name;description.textContent=voice.description||'';mark.textContent=voice.id===current?'当前使用':'';info.append(name,description);button.append(info,mark);button.onclick=async()=>{if(voicePickerBusy)return;if(voice.id===current){closeVoicePicker();return;}voicePickerBusy=true;for(const item of $('voice-picker-list').querySelectorAll('button'))item.disabled=true;$('voice-picker-status').textContent='正在更新声音…';try{const result=p.engine==='breeze'?await api.quickBreezeVoice({action:'select',id:voice.id}):await api.panelCommand({action:'voice',value:voice.id});if(!result?.ok)throw new Error(result?.error||'声音切换未完成。');if(request===voicePickerRequest)closeVoicePicker(true,true);}catch(error){if(request===voicePickerRequest)$('voice-picker-status').textContent=error.message||'声音切换未完成。';}finally{voicePickerBusy=false;for(const item of $('voice-picker-list').querySelectorAll('button'))item.disabled=false;}};$('voice-picker-list').append(button);}
}
$('voice-picker-close').onclick=()=>closeVoicePicker();
$('voice-picker-settings').onclick=()=>{if(voicePickerBusy)return;closeVoicePicker(false);return run(()=>api.openSpeechSettings());};
$('voice-picker-overlay').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeVoicePicker();}else if(event.key==='Tab'){const controls=[...$('voice-picker-overlay').querySelectorAll('button:not(:disabled)')],first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};
for(const id of ['rail-precache','open-precache-home','header-cache','menu-tasks'])if($(id))$(id).onclick=()=>{closeTopOverlays();return run(()=>api.openPrecache?api.openPrecache():api.openSpeechSettings('precache'));};
if($('cache-book-button'))$('cache-book-button').onclick=()=>{
 closeTopOverlays();
 if(context.mode==='reader'&&context.url){
  const curId=bookIdentityOf(context.url),curClean=cleanURLPath(context.url),curChapter=panel?.url===context.url?panel?.chapter||'':'';
  const existing=(precacheState?.tasks||[]).find(t=>t.book===curId&&(['downloading','queued'].includes(t.status)||(t.status==='completed'&&cleanURLPath(t.url)===curClean&&(!curChapter||!t.chapter||t.chapter===curChapter))));
  if(!existing)return enqueueBookCache({url:context.url,title:context.bookTitle||'当前书籍',chapter:curChapter,anchorText:panel?.ready?panel.text:''},{openWindow:true});
 }
 return run(()=>api.openPrecache?api.openPrecache():api.openSpeechSettings('precache'));
};

if($('rail-shelf'))$('rail-shelf').onclick=()=>closeLinkDialog();
if($('rail-back'))$('rail-back').onclick=()=>run(()=>api.navigate('official'));
if($('rail-refresh'))$('rail-refresh').onclick=()=>{void run(()=>api.getContext()).then(value=>{if(value)onContext(value);});if(api.precache)void api.precache({action:'get'}).then(r=>{if(r?.ok){precacheState=r;renderPrecacheIndicators();renderBooks();}}).catch(()=>{});};
let linkReturnFocus=null;
function syncLinkButton(){$('home-open-url').disabled=!$('home-url').value.trim();}
function openLinkDialog(){linkReturnFocus=document.activeElement;syncLinkButton();$('link-drawer').hidden=false;$('home-url').focus();}
function closeLinkDialog(focus=true){if($('link-drawer').hidden)return;$('link-drawer').hidden=true;if(focus)linkReturnFocus?.focus();linkReturnFocus=null;}
if($('rail-link'))$('rail-link').onclick=openLinkDialog;
if($('header-link'))$('header-link').onclick=openLinkDialog;
$('link-close').onclick=$('link-cancel').onclick=()=>closeLinkDialog();
$('link-drawer').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeLinkDialog();}else if(event.key==='Tab'){const controls=[$('link-close'),$('home-url'),$('link-cancel'),$('home-open-url')].filter(control=>!control.disabled),first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}};
$('link-drawer').onclick=event=>{if(event.target===$('link-drawer'))closeLinkDialog();};
$('account').onclick=()=>{
 const menu=$('account-menu'),willOpen=menu.hidden;
 closeTopOverlays();
 if(willOpen){menu.hidden=false;$('account').setAttribute('aria-expanded','true');syncOverlayState();const first=[...menu.querySelectorAll('button:not([hidden]):not(:disabled)')][0];first?.focus();}
};
if($('reader-history'))$('reader-history').onclick=()=>{
 const pop=$('history-popover'),willOpen=pop.hidden;
 closeTopOverlays();
 if(willOpen){renderHistoryPopover();pop.hidden=false;$('reader-history').setAttribute('aria-expanded','true');syncOverlayState();$('history-close')?.focus();}
};
if($('history-close'))$('history-close').onclick=()=>closeTopOverlays({restoreFocus:$('reader-history')});
if($('history-popover'))$('history-popover').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeTopOverlays({restoreFocus:$('reader-history')});}};
if($('reader-bookmarks'))$('reader-bookmarks').onclick=()=>{
 const pop=$('bookmarks-popover'),willOpen=pop.hidden;
 closeTopOverlays();
 if(willOpen){if($('bookmark-feedback'))$('bookmark-feedback').textContent='';renderBookmarksPopover();pop.hidden=false;$('reader-bookmarks').setAttribute('aria-expanded','true');syncOverlayState();$('bookmarks-close')?.focus();}
};
if($('bookmarks-close'))$('bookmarks-close').onclick=()=>closeTopOverlays({restoreFocus:$('reader-bookmarks')});
if($('bookmarks-popover'))$('bookmarks-popover').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeTopOverlays({restoreFocus:$('reader-bookmarks')});}};
if($('bookmark-toggle-current'))$('bookmark-toggle-current').onclick=async()=>{
 if(!api.bookmark||context.mode!=='reader'||!cleanURLPath(context.url))return;
 const fb=$('bookmark-feedback');
 try{
  const res=await api.bookmark({action:'toggle',url:context.url,title:context.bookTitle,chapter:panel?.url===context.url?panel?.chapter:''});
  if(!res||res.ok===false)throw new Error(res?.error||'收藏操作未完成。');
  if(fb)fb.textContent=res.bookmarked?'已加入收藏夹':'已取消收藏';
 }catch(error){if(fb)fb.textContent=error.message||'收藏操作未完成。';}
};
for(const [id,section] of [['menu-speech','speech'],['menu-layout','layout'],['menu-cache','cache']])$(id).onclick=()=>{closeTopOverlays();return run(()=>api.openSpeechSettings(section));};
$('account-menu').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeTopOverlays({restoreFocus:$('account')});}};
document.addEventListener('click',event=>{
 if(!$('account-menu').hidden&&!$('account-menu').contains(event.target)&&!$('account').contains(event.target))closeTopOverlays();
 if($('history-popover')&&!$('history-popover').hidden&&!$('history-popover').contains(event.target)&&!$('reader-history')?.contains(event.target))closeTopOverlays();
 if($('bookmarks-popover')&&!$('bookmarks-popover').hidden&&!$('bookmarks-popover').contains(event.target)&&!$('reader-bookmarks')?.contains(event.target))closeTopOverlays();
 if($('rate-popover')&&!$('rate-popover').hidden&&!$('rate-popover').contains(event.target)&&!$('rate-toggle')?.contains(event.target)){$('rate-popover').hidden=true;$('rate-toggle')?.setAttribute('aria-expanded','false');}
});
document.addEventListener('click',event=>{for(const menu of document.querySelectorAll('.book-menu'))if(!menu.hidden&&!menu.contains(event.target)&&menu.previousElementSibling!==event.target){menu.hidden=true;menu.previousElementSibling?.setAttribute('aria-expanded','false');}});
if($('empty-paste'))$('empty-paste').onclick=openLinkDialog;
if($('home-open-url'))$('home-open-url').onclick=()=>{const value=$('home-url').value.trim();if(value)return open(value);};
if($('home-url')){$('home-url').oninput=syncLinkButton;$('home-url').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();const value=$('home-url').value.trim();if(value)void open(value);}};}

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
$('start').onclick=()=>{cancelBookStart();return command(panel?.state==='speaking'?'pause':panel?.state==='paused'?'resume':'start');};
$('listening-toggle').onclick=()=>command(panel?.state==='paused'?'resume':'pause');
$('listening-cancel').onclick=()=>command('stop');
$('listening-preparation-stop').onclick=()=>command('stop');
$('listening-open-blocked').onclick=()=>run(()=>api.openBlockedPage());
$('listening-preparation-overlay').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();void command('stop');}else if(event.key==='Tab'){event.preventDefault();$('listening-preparation-stop').focus();}};

function stepRate(delta){
 const current=Number($('rate').value)||1;
 const next=Math.round(Math.min(2,Math.max(0.5,current+delta))*10)/10;
 $('rate').value=String(next);
 $('speed').textContent=next.toFixed(1)+'×';
 if($('rate-popover-value'))$('rate-popover-value').textContent=next.toFixed(1)+'×';
 void command({action:'rate',value:next});
}
if($('rate-toggle'))$('rate-toggle').onclick=()=>{const pop=$('rate-popover');if(!pop)return;const open=pop.hidden;pop.hidden=!open;$('rate-toggle').setAttribute('aria-expanded',String(open));if(open)$('rate-down')?.focus();};
if($('rate-popover'))$('rate-popover').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();$('rate-popover').hidden=true;$('rate-toggle')?.setAttribute('aria-expanded','false');$('rate-toggle')?.focus();}};
if($('rate-down'))$('rate-down').onclick=()=>stepRate(-0.1);
if($('rate-up'))$('rate-up').onclick=()=>stepRate(0.1);

$('auto').onchange=()=>command({action:'auto',value:$('auto').checked});
if($('auto-toggle'))$('auto-toggle').onclick=()=>{const next=!$('auto').checked;$('auto').checked=next;if($('auto-toggle')){$('auto-toggle').classList.toggle('on',next);$('auto-toggle').setAttribute('aria-checked',String(next));}void command({action:'auto',value:next});};
$('rate').oninput=()=>{$('speed').textContent=Number($('rate').value).toFixed(1)+'×';if($('rate-popover-value'))$('rate-popover-value').textContent=Number($('rate').value).toFixed(1)+'×';};
$('rate').onchange=()=>command({action:'rate',value:Number($('rate').value)});
$('native-voice').onchange=()=>command({action:'voice',value:Number($('native-voice').value)});
$('preview-button').onclick=()=>run(()=>api.openPreview());

const tick=()=>{$('clock').textContent=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());};
tick();setInterval(tick,30000);

$('layout-settings').onclick=()=>run(()=>api.openSpeechSettings('layout'));
for(const [id,action] of [['zoom-out','out'],['zoom-in','in'],['zoom-reset','reset']])$(id).onclick=()=>run(()=>api.setZoom(action));

api.onTimeline?.(value=>{const id=value?.id||null;if(id!==retryPageId){retryPageId=id;retryBusy=false;retryMessage='';retryAttempt++;}audioPreparing=value?.active===true&&value?.preparing===true;renderAudioWait();renderRetry();});
api.onCache?.(value=>{
 retryCache=value;if(value?.blocked===false&&!retryBusy)retryMessage='';renderRetry();
 if(context.listening===true&&panel?.state==='paused')renderPanel();
 const ready=value?.readyPages?.length||0,target=value?.current?Math.max(0,value.last-value.current+1):0;
 const playback=value?.lastPlayback;
 const suffix=playback?` · 第${playback.page}页${playback.hit?'命中':'生成'}${playback.turnGapMs!==null?' · 间隔'+(playback.turnGapMs/1000).toFixed(1)+'s':''}`:'';
 $('cache-status').textContent=target?`已缓存 ${ready}/${target} 页（${value.current}–${value.last}） · 已读 ${value.knownPages} 页 · 已完成 ${value.readySegments||0}/${value.totalSegments||0} 段${suffix}${value.blocked?' · '+(value.error||'预取已停止'):''}`:value?.retainedSegments>0?`本机保留 ${value.retainedSegments} 段缓存 · 点击朗读直接播放`:'自动缓存已开启 · 点击朗读后准备后5页';
 $('cache-status').title=value?.error||$('cache-status').textContent;
 $('play-now').hidden=true;
});
$('retry-ahead').onclick=async()=>{if(retryBusy||panel?.state!=='paused'||!retryPageId||retryCache?.pageId!==retryPageId||retryCache?.blocked!==true||!api.retryAhead)return;const id=retryPageId,attempt=++retryAttempt;retryBusy=true;retryMessage='';renderRetry();try{const result=await api.retryAhead(id);if(attempt===retryAttempt&&id===retryPageId&&result?.ok===false)retryMessage=result.error||'重试未完成。';}catch{if(attempt===retryAttempt&&id===retryPageId)retryMessage='重试未完成，请稍后再试。';}finally{if(attempt===retryAttempt&&id===retryPageId){retryBusy=false;renderRetry();}}};
$('play-now').onclick=()=>command('play-now');
$('prebuffer').onchange=()=>command({action:'prebuffer',value:$('prebuffer').checked});

$('library-recent').onclick=()=>{libraryTab='recent';renderBooks();};
$('library-cached').onclick=()=>{libraryTab='cached';return loadVerifiedLibrary();};
$('library-retry').onclick=()=>loadVerifiedLibrary();
async function loadVerifiedLibrary(){const version=++libraryVersion;libraryLoading=true;libraryError='';renderBooks();try{const result=await api.precache?.({action:'library'});if(!result?.ok||!Array.isArray(result.books))throw new Error('请稍后重试。');if(version===libraryVersion)verifiedLibrary=result.books;}catch{if(version===libraryVersion){verifiedLibrary=[];libraryError='缓存信息读取失败，请稍后重试。';}}finally{if(version===libraryVersion){libraryLoading=false;renderBooks();}}}

let chapterItems=[],chapterRequest=0,chapterReturnFocus=null;
function chapterStatus(item){const audio=item.currentSegments>0?`当前声音 ${item.currentSegments} 段${item.audioSegments>=item.currentSegments?` · 合计 ${item.audioSegments} 段`:''}`:item.audioSegments>0?(Number.isSafeInteger(item.currentSegments)?`其他声音 ${item.audioSegments} 段`:`已保存 ${item.audioSegments} 段音频`):item.localOnly?'仅有正文记录':'';return [item.selected?'当前章节':'',item.locked?'需阅读权限':'',audio].filter(Boolean).join(' · ');}
function chapterRow(item,className,toggle=null,collapsed=false,onSelect=null){const row=document.createElement('div');row.className=className+(item.selected?' is-current':'');if(item.selected)row.setAttribute('aria-current','location');row.style.paddingLeft=`${Math.max(0,(item.level||1)-1)*16+4}px`;const name=document.createElement(onSelect?'button':'span'),state=document.createElement('small');name.textContent=item.title;if(onSelect){name.type='button';name.className='chapter-select';name.onclick=()=>onSelect(item);}state.textContent=chapterStatus(item);if(toggle){const button=document.createElement('button');button.type='button';button.className='chapter-toggle';button.textContent=collapsed?'▸':'▾';button.setAttribute('aria-expanded',String(!collapsed));button.setAttribute('aria-label',(collapsed?'展开':'收起')+item.title);button.onclick=toggle;row.append(button);}row.append(name,state);return row;}
function chapterRows(items,filter,list,className,collapsed,render,onSelect=null){list.replaceChildren();const parents=[];for(let i=0;i<items.length;i++){const item=items[i],level=item.level||1;while(parents.length&&parents.at(-1).level>=level)parents.pop();const hidden=!filter&&parents.some(parent=>collapsed.has(parent.index)),hasChildren=i+1<items.length&&(items[i+1].level||1)>level;if(!hidden&&(!filter||item.title.toLocaleLowerCase().includes(filter))){const key=item.index??i;const row=chapterRow(item,className,hasChildren&&!filter?()=>{collapsed.has(key)?collapsed.delete(key):collapsed.add(key);render();list.querySelector(`[data-chapter-index="${key}"] .chapter-toggle`)?.focus();}:null,collapsed.has(key),onSelect&&item.jumpToken&&!item.locked&&!item.selected?onSelect:null);row.dataset.chapterIndex=String(key);list.append(row);}if(hasChildren)parents.push({index:item.index??i,level});}}
function chapterSourceText(result){return result.official?'来自微信读书页面 · 章节跳转暂不可用':result.saved?'上次读取的官方目录 · 阅读权限和当前位置需重新确认':'仅显示本机有记录的章节，非完整目录';}
function cachedChapters(result){return result?.ok&&Array.isArray(result.chapters)?result.chapters.filter(item=>item&&typeof item.title==='string'&&item.title.length<=200).slice(0,1500):[];}
function chapterCacheStats(item){return {audioSegments:item?.audioSegments||0,currentSegments:item?.currentSegments,knownSegments:item?.knownSegments};}
async function readChapterList(url){
 const [official,local]=await Promise.allSettled([api.catalog?api.catalog(url):Promise.resolve(null),api.precache?api.precache({action:'cache-chapters',url}):Promise.resolve(null)]);
 const a=official.status==='fulfilled'?official.value:null,b=local.status==='fulfilled'?local.value:null,cached=cachedChapters(b);
 const live=a?.ok&&Array.isArray(a.chapters)?a.chapters:null,saved=!live&&Array.isArray(b?.savedCatalog?.chapters)?b.savedCatalog.chapters:null,items=live||saved;
 if(items){const counts=new Map();for(const item of items)counts.set(item.title,(counts.get(item.title)||0)+1);const byTitle=new Map(cached.map(item=>[item.title,item]));const mapped=items.map(item=>{const match=counts.get(item.title)===1?byTitle.get(item.title):null;return {...item,...(live?{jumpToken:a.token,jumpURL:a.url}:{selected:false,locked:false}),...chapterCacheStats(match),chapterURL:safeChapterURL(match?.chapterURL,url),canEnqueue:b?.chapterEnqueue===true,canClear:Boolean(match)};});if(!live)for(const item of cached)if(!counts.has(item.title))mapped.push({...item,index:mapped.length,level:1,localOnly:true,canEnqueue:b?.chapterEnqueue===true,canClear:false});return {official:Boolean(live),saved:Boolean(saved),items:mapped};}
 if(!b?.ok)throw new Error('无法读取章节记录');return {official:false,saved:false,items:cached.map((item,index)=>({...item,index,chapterURL:safeChapterURL(item.chapterURL,url),level:1,localOnly:true,canEnqueue:b.chapterEnqueue===true}))};
}
const chapterCollapsed=new Set(),detailCollapsed=new Set();
let chapterJumpBusy=false;
async function selectChapter(item){if(chapterJumpBusy||!api.jumpChapter)return;chapterJumpBusy=true;$('chapter-source').textContent='正在定位章节…';try{const result=await api.jumpChapter({url:item.jumpURL,token:item.jumpToken,index:item.index});if(!result?.ok)throw new Error(result?.error||'章节定位未完成。');closeChapterDrawer();}catch(error){$('chapter-source').textContent=error.message||'章节定位未完成。';status(error.message||'章节定位未完成。');}finally{chapterJumpBusy=false;}}
function renderChapters(){const filter=$('chapter-search').value.trim().toLocaleLowerCase(),list=$('chapter-list');chapterRows(chapterItems,filter,list,'chapter-row',chapterCollapsed,renderChapters);$('chapter-empty').hidden=list.children.length>0;$('chapter-empty').textContent=filter?'没有匹配的章节':'当前没有可显示的章节。';}
function closeChapterDrawer(focus=true){chapterRequest++;$('chapter-drawer').hidden=true;$('chapter-scrim').hidden=true;if(focus&&chapterReturnFocus?.isConnected)chapterReturnFocus.focus();chapterReturnFocus=null;}
async function showChapterDrawer(url,title,returnFocus){const request=++chapterRequest;chapterReturnFocus=returnFocus;chapterCollapsed.clear();$('chapter-drawer').hidden=false;$('chapter-scrim').hidden=false;const book=(context.books||[]).find(item=>bookIdentityOf(item.url)===bookIdentityOf(url));$('chapter-book-title').textContent=(title||'当前书籍')+(book?.author?' · '+book.author:'');$('chapter-source').textContent='正在读取章节记录…';$('chapter-search').value='';$('chapter-list').replaceChildren();$('chapter-empty').hidden=false;$('chapter-empty').textContent='正在读取…';$('chapter-search').focus();try{const result=await readChapterList(url);if(request!==chapterRequest)return;chapterItems=result.items;$('chapter-source').textContent=chapterSourceText(result);renderChapters();}catch{if(request===chapterRequest){$('chapter-source').textContent='章节目录暂时无法读取。';$('chapter-empty').textContent='请关闭后重试。';}}}
$('listening-chapters').onclick=()=>showChapterDrawer(context.url,context.bookTitle,$('listening-chapters'));
$('chapter-search').oninput=renderChapters;$('chapter-close').onclick=()=>closeChapterDrawer();$('chapter-scrim').onclick=()=>closeChapterDrawer();$('chapter-drawer').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeChapterDrawer();}else if(event.key==='Tab'){const controls=[...$('chapter-drawer').querySelectorAll('button:not(:disabled),input:not(:disabled)')],first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};

let detailRequest=0,detailSession=0,detailItems=[],detailBook=null,detailClearing=false,detailTaskBusy=false;
let detailProgressRevision=0,detailProgressRefreshing=false;
function updateDetailProgress(row,item){
 const progress=row.querySelector('.detail-chapter-progress'),done=item.currentSegments,total=item.knownSegments;
 progress.hidden=!(Number.isSafeInteger(total)&&total>0&&Number.isSafeInteger(done)&&done>=0&&done<=total);
 if(!progress.hidden){
  const label=`已整理正文的音频缓存 ${done}/${total} 段`;
  progress.setAttribute('max',String(total));progress.setAttribute('value',String(done));
  progress.setAttribute('aria-label',label);progress.title=label;
 }
 row.querySelector('small').textContent=chapterStatus(item);
}
function queueDetailProgressRefresh(){
 detailProgressRevision++;
 if(!detailProgressRefreshing)void refreshDetailProgress();
}
async function refreshDetailProgress(){
 const book=detailBook,request=detailRequest,revision=detailProgressRevision;
 if(!book||detailClearing||!detailItems.length||!api.precache)return;
 detailProgressRefreshing=true;
 try{
  const result=await api.precache({action:'cache-chapters',url:book.url});
  if(!result?.ok||detailBook!==book||detailRequest!==request||detailClearing)return;
  const localByTitle=new Map(cachedChapters(result).map(item=>[item.title,item]));
  const titleCounts=new Map();
  for(const item of detailItems)titleCounts.set(item.title,(titleCounts.get(item.title)||0)+1);
  const byIndex=new Map();
  for(const item of detailItems){
   if(titleCounts.get(item.title)===1)Object.assign(item,chapterCacheStats(localByTitle.get(item.title)));
   byIndex.set(String(item.index),item);
  }
  for(const row of $('detail-chapters').children)updateDetailProgress(row,byIndex.get(row.dataset.chapterIndex));
 }catch{}finally{
  detailProgressRefreshing=false;
  if(revision!==detailProgressRevision)void refreshDetailProgress();
 }
}
function renderDetailTask(){
 const section=$('detail-task');if(!detailBook){section.hidden=true;return;}
 const identity=bookIdentityOf(detailBook.url),tasks=(precacheState?.tasks||[]).filter(task=>task.book===identity&&['downloading','queued','paused','failed'].includes(task.status));
 const task=tasks.find(item=>item.status==='downloading')||tasks[0];section.hidden=!task;if(!task)return;
 $('detail-task-title').textContent={downloading:'正在缓存后续内容',queued:'缓存任务排队中',paused:'缓存已暂停',failed:'缓存未完成'}[task.status];
 const known=task.progressKnown===true&&Number.isFinite(task.progress)&&task.progress>=0&&task.progress<=100;
 $('detail-task-info').textContent=[task.scopeText||'',known?`${task.progress}%`:'进度将在可计算时显示',task.segmentsDone>0?(known?`语音 ${task.segmentsDone}/${task.segmentsTotal} 段`:`已生成 ${task.segmentsDone} 段语音`):''].filter(Boolean).join(' · ');
 const progress=$('detail-task-progress');progress.hidden=!known;if(known)progress.setAttribute('value',String(task.progress));else progress.removeAttribute('value');
 $('detail-task-error').textContent=task.status==='failed'?(task.error||'原因暂不可用，请在缓存任务中查看。'):'';
 const action=$('detail-task-action');action.textContent=['downloading','queued'].includes(task.status)?'暂停':task.status==='paused'?'继续':'重试';action.disabled=detailTaskBusy||typeof task.id!=='string'||!task.id;action.onclick=()=>changeDetailTask(task);
}
async function changeDetailTask(task){
 if(detailTaskBusy||!detailBook||!api.precache)return;const book=detailBook,action=['downloading','queued'].includes(task.status)?'pause':'resume';detailTaskBusy=true;renderDetailTask();let failure='';
 try{let result=await api.precache({action,id:task.id});if(result?.code==='CLOUD_FEE_CONFIRM_REQUIRED'){if(typeof window.confirm!=='function'||!window.confirm('云端语音按用量扣费：继续缓存会提前合成语音并计费，是否确认？'))throw new Error('未确认云端费用，缓存仍未继续。');result=await api.precache({action,id:task.id,confirmCloudFee:true});}if(!result?.ok)throw new Error(result?.error||'缓存任务操作未完成。');}catch(error){failure=error.message||'缓存任务操作未完成。';}finally{detailTaskBusy=false;renderDetailTask();if(detailBook===book&&failure)$('detail-task-error').textContent=failure;}
}
async function refreshDetailChapters(){
 const book=detailBook,request=++detailRequest,storage=precacheState?.storage;
 if(!book)return;
 try{
  const result=await readChapterList(book.url);
  if(request!==detailRequest||detailBook!==book)return;
  detailItems=result.items;$('detail-source').textContent=chapterSourceText(result);renderDetailChapters();
  if(storage!==precacheState?.storage)queueDetailProgressRefresh();
 }catch{if(request===detailRequest){detailItems=[];renderDetailChapters();$('detail-empty').textContent='章节目录暂时无法读取。';}}
}
function finishCacheClear(confirmed,focus=true){const pending=pendingCacheClear;if(!pending)return;pendingCacheClear=null;$('cache-clear-overlay').hidden=true;if(focus&&pending.focus?.isConnected)pending.focus.focus();pending.resolve(confirmed===true);}
function requestCacheClear(book,chapter='',focus=document.activeElement){if(pendingCacheClear)return Promise.resolve(false);$('cache-clear-title').textContent=chapter?'清除本章缓存？':'清除本书缓存？';$('cache-clear-description').textContent=chapter?`将删除《${book.title}》中“${chapter}”已确认归属的本机正文和音频缓存；其他书及被其他章节共用的音频会保留。再次收听可能需要重新生成。`:`将删除《${book.title}》已确认归属的本机正文和音频缓存；其他书及被其他章节共用的音频会保留。再次收听可能需要重新生成。`;$('cache-clear-overlay').hidden=false;return new Promise(resolve=>{pendingCacheClear={resolve,focus};$('cache-clear-cancel').focus();});}
$('cache-clear-cancel').onclick=()=>finishCacheClear(false);$('cache-clear-confirm').onclick=()=>finishCacheClear(true);$('cache-clear-overlay').onclick=event=>{if(event.target===$('cache-clear-overlay'))finishCacheClear(false);};$('cache-clear-overlay').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();finishCacheClear(false);}else if(event.key==='Tab'){const first=$('cache-clear-cancel'),last=$('cache-clear-confirm');if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}};
async function clearShelfCache(book,focus){
 if(detailClearing||pendingCacheClear||!api.precache)return;
 if(!await requestCacheClear(book,'',focus)||context.mode!=='home'||libraryTab!=='cached'||detailBook||detailClearing)return;
 detailClearing=true;const output=$('library-action-status');output.textContent='正在清理缓存…';
 try{const result=await api.precache({action:'clear-scope',url:book.url});if(!result?.ok)throw new Error(result?.error||'缓存清理未完成。');output.textContent=`已清理《${book.title}》的 ${result.removedPages} 页正文、${result.removedAudio} 段音频。`;await loadVerifiedLibrary();}catch(error){output.textContent=error.message||'缓存清理未完成。';}finally{detailClearing=false;}
}
function hideBookDetail(focus=true){if(mobileTarget?.source==='book')closeMobileListen(false);detailSession++;detailRequest++;detailBook=null;closeCacheScope(false);if(pendingCacheClear)finishCacheClear(false,false);document.body.dataset.detail='false';$('book-detail').hidden=true;$('library-tabs').hidden=false;$('library-queue').hidden=false;if(focus)$('library-cached').focus();}
function finishDetailReturn(pending,error=''){if(pendingDetailReturn!==pending)return;clearTimeout(pending.timer);pendingDetailReturn=null;$('listening-back').disabled=false;if(error){$('listening-error').textContent=error;status(error);}}
function advanceDetailReturn(){const pending=pendingDetailReturn;if(!pending)return;if(context.mode==='home'){finishDetailReturn(pending);void showBookDetail(pending.book);return;}if(context.mode!=='reader'||context.url!==pending.url){finishDetailReturn(pending);return;}if(pending.stage!=='stopping'||context.locked===true)return;pending.stage='navigating';void api.navigate('home').then(result=>{if(pendingDetailReturn===pending&&result===false)finishDetailReturn(pending,'无法返回书籍详情，请重试。');}).catch(()=>finishDetailReturn(pending,'无法返回书籍详情，请重试。'));}
$('listening-back').onclick=async()=>{if(pendingDetailReturn||context.mode!=='reader'||!context.url)return;const url=context.url,book=(context.books||[]).find(item=>bookIdentityOf(item.url)===bookIdentityOf(url))||{url,title:context.bookTitle||'当前书籍',author:''};const pending={url,book,stage:'stopping',timer:null};pendingDetailReturn=pending;$('listening-back').disabled=true;pending.timer=setTimeout(()=>finishDetailReturn(pending,'停止朗读超时，请重试。'),10000);const result=await command('stop');if(pendingDetailReturn!==pending)return;if(!result){finishDetailReturn(pending,'未能停止朗读，请重试。');return;}advanceDetailReturn();};
function closeDetailChapterMenus(){for(const action of document.querySelectorAll('.detail-chapter-actions')){action.querySelector('.detail-chapter-menu').hidden=true;action.querySelector('.detail-chapter-more').setAttribute('aria-expanded','false');}}
let chapterEnqueueBusy=false;
async function enqueueDetailChapter(book,item){
 if(chapterEnqueueBusy||detailBook!==book||!detailItems.includes(item))return;
 const session=detailSession,output=$('detail-action-status');
 chapterEnqueueBusy=true;output.dataset.state='working';output.textContent='正在加入缓存任务…';
 try{
  const result=await enqueueBookCache({...book,chapter:item.title},{openWindow:false,chapterOnly:true});
  if(session!==detailSession)return;
  output.dataset.state=result.ok?'success':'error';
  output.textContent=result.ok?`「${item.title}」已加入缓存任务。`:result.error||'未能加入缓存任务。';
 }finally{chapterEnqueueBusy=false;}
}
function renderDetailChapters(){
 const filter=$('detail-search').value.trim().toLocaleLowerCase(),list=$('detail-chapters'),book=detailBook;
 chapterRows(detailItems,filter,list,'detail-chapter',detailCollapsed,renderDetailChapters);
 const itemsByIndex=new Map(detailItems.map(item=>[String(item.index),item]));
 for(const row of list.children){
  const item=itemsByIndex.get(row.dataset.chapterIndex);if(!item)continue;
  const label=row.querySelector('span'),title=document.createElement('div'),progress=document.createElement('progress');
  title.className='detail-chapter-name';progress.className='detail-chapter-progress';
  label.replaceWith(title);
  if(item.chapterURL&&!item.locked){
   const select=document.createElement('button');select.type='button';select.className='chapter-select';select.textContent=item.title;
   select.title='打开已记录的章节并开始朗读';select.onclick=()=>{if(detailBook===book&&detailItems.includes(item))return open(item.chapterURL,{listen:true,expectedChapter:item.title});};
   title.append(select);
  }else title.append(label);
  title.append(progress);updateDetailProgress(row,item);
  const canEnqueue=Boolean(item.canEnqueue&&item.chapterURL&&!item.locked);
  if(!canEnqueue&&!item.canClear)continue;
  const wrapper=document.createElement('div'),more=document.createElement('button'),menu=document.createElement('div');
  wrapper.className='detail-chapter-actions';more.type='button';more.className='detail-chapter-more';more.textContent='···';more.setAttribute('aria-label',item.title+'的章节操作');more.setAttribute('aria-haspopup','true');more.setAttribute('aria-expanded','false');
  menu.className='detail-chapter-menu';menu.setAttribute('role','menu');menu.hidden=true;
  const addAction=(className,label,accessibleLabel,action)=>{
   const button=document.createElement('button');
   button.type='button';button.className=className;button.textContent=label;
   button.setAttribute('role','menuitem');button.setAttribute('aria-label',accessibleLabel);
   button.onclick=()=>{closeDetailChapterMenus();more.focus();if(detailBook===book&&detailItems.includes(item))return action();};
   menu.append(button);
  };
  if(canEnqueue)addAction('detail-chapter-enqueue','加入缓存任务','将'+item.title+'加入缓存任务',()=>enqueueDetailChapter(book,item));
  if(item.canClear)addAction('detail-chapter-clear','清除本章缓存','清除'+item.title+'的本机缓存',()=>clearDetailCache(item.title));
  more.onclick=()=>{const opening=menu.hidden;closeDetailChapterMenus();menu.hidden=!opening;more.setAttribute('aria-expanded',String(opening));if(opening)menu.firstElementChild.focus();};
  menu.onkeydown=event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeDetailChapterMenus();more.focus();return;}
   if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
   event.preventDefault();
   const controls=[...menu.children],index=controls.indexOf(document.activeElement),last=controls.length-1;
   if(event.key==='Home'||event.key==='ArrowDown'&&(index===last||index===-1))controls[0].focus();
   else if(event.key==='End'||event.key==='ArrowUp'&&index<=0)controls[last].focus();
   else controls[index+(event.key==='ArrowDown'?1:-1)].focus();
  };
  wrapper.append(more,menu);row.append(wrapper);
 }
 $('detail-empty').hidden=list.children.length>0;$('detail-empty').textContent=filter?'没有匹配的章节':'当前没有可显示的章节。';
}
document.addEventListener('click',event=>{for(const action of document.querySelectorAll('.detail-chapter-actions'))if(!action.contains(event.target)){action.querySelector('.detail-chapter-menu').hidden=true;action.querySelector('.detail-chapter-more').setAttribute('aria-expanded','false');}});
document.addEventListener('focusin',event=>{for(const action of document.querySelectorAll('.detail-chapter-actions'))if(!action.contains(event.target)){action.querySelector('.detail-chapter-menu').hidden=true;action.querySelector('.detail-chapter-more').setAttribute('aria-expanded','false');}});
async function showBookDetail(book){detailSession++;detailBook=book;detailItems=[];$('detail-mobile').hidden=!api.mobileListen;$('detail-mobile').onclick=()=>showMobileListen({source:'book',url:book.url,title:book.title,button:$('detail-mobile')});renderDetailTask();detailCollapsed.clear();document.body.dataset.detail='true';$('library-tabs').hidden=true;$('library-queue').hidden=true;$('book-detail').hidden=false;$('detail-title').textContent=book.title;$('detail-cover').textContent=book.title;$('detail-author').textContent=book.author||'微信读书';$('detail-action-status').textContent='';$('detail-search').value='';$('detail-chapters').replaceChildren();$('detail-empty').hidden=false;$('detail-empty').textContent='正在读取…';$('detail-open-book').onclick=()=>open(book.url,{listen:true});$('detail-cache-more').onclick=()=>openCacheScope(book);$('detail-cache-manager').onclick=()=>run(()=>api.openPrecache?.());$('detail-back').focus();return refreshDetailChapters();}
$('detail-back').onclick=()=>hideBookDetail();$('detail-search').oninput=renderDetailChapters;
async function clearDetailCache(chapter){
 const book=detailBook,session=detailSession;if(!book||detailClearing||pendingCacheClear||!api.precache)return;
 if(!await requestCacheClear(book,chapter)||detailBook!==book||detailSession!==session||detailClearing)return;
 detailClearing=true;let cleared=false;$('detail-clear-book').disabled=true;$('detail-action-status').dataset.state='working';$('detail-action-status').textContent='正在清理缓存…';
 try{const payload={action:'clear-scope',url:book.url};if(chapter)payload.chapter=chapter;const result=await api.precache(payload);if(!result?.ok)throw new Error(result?.error||'缓存清理未完成。');cleared=true;void loadVerifiedLibrary();if(detailSession!==session)return;const refresh=++detailRequest;const list=await readChapterList(book.url);if(detailSession!==session||refresh!==detailRequest)return;detailItems=list.items;$('detail-source').textContent=chapterSourceText(list);renderDetailChapters();$('detail-action-status').dataset.state='success';$('detail-action-status').textContent=`已清理 ${result.removedPages} 页正文、${result.removedAudio} 段音频。`;}catch(error){if(detailSession===session){$('detail-action-status').dataset.state='error';$('detail-action-status').textContent=cleared?'缓存已清理，但目录刷新失败，请重新打开书籍详情。':error.message||'缓存清理未完成。';}}finally{detailClearing=false;$('detail-clear-book').disabled=false;}
}
$('detail-clear-book').onclick=()=>clearDetailCache();
let scopeBook=null,scopeRequest=0,scopeBusy=false,scopeReturnFocus=null;
function openCacheScope(book,returnFocus=$('detail-cache-more')){scopeBook=book;scopeReturnFocus=returnFocus;scopeRequest++;$('cache-scope-overlay').hidden=false;$('cache-scope-error').textContent=scopeBusy?'正在处理上一项缓存请求…':'';const options=document.querySelectorAll('input[name="cache-scope"]');for(const option of options)option.checked=option.value==='1';$('cache-scope-start').disabled=scopeBusy;$('cache-scope-close').focus();}
function closeCacheScope(focus=true){scopeRequest++;scopeBook=null;$('cache-scope-overlay').hidden=true;if(focus&&scopeReturnFocus?.isConnected)scopeReturnFocus.focus();scopeReturnFocus=null;}
$('cache-scope-close').onclick=$('cache-scope-cancel').onclick=()=>closeCacheScope();
$('cache-scope-overlay').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeCacheScope();}else if(event.key==='Tab'){const controls=[...$('cache-scope-overlay').querySelectorAll('button:not(:disabled),input:not(:disabled)')];const first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};
$('cache-scope-start').onclick=async()=>{if(scopeBusy||!scopeBook)return;scopeBusy=true;const request=scopeRequest,book=scopeBook,chosen=[...document.querySelectorAll('input[name="cache-scope"]')].find(option=>option.checked)?.value,count=chosen==='5'?5:1,mode=['book','remainder'].includes(chosen)?chosen:count===1?'chapter':'chapters';$('cache-scope-start').disabled=true;$('cache-scope-error').textContent='正在加入缓存任务…';const result=await enqueueBookCache(book,{openWindow:false,scope:{mode,count}});scopeBusy=false;if(request!==scopeRequest){if(scopeBook){$('cache-scope-start').disabled=false;$('cache-scope-error').textContent='';}return;}$('cache-scope-start').disabled=false;if(result.ok){closeCacheScope();const output=detailBook===book?$('detail-action-status'):$('library-action-status');output.dataset.state='success';output.textContent=mode==='book'?'已加入整本缓存任务。':mode==='remainder'?'已加入缓存任务：从当前页到书末。':`已加入缓存任务：接下来 ${count} 章。`;}else $('cache-scope-error').textContent=result.error||'未能加入缓存任务。';};
