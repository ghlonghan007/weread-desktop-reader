'use strict';
(()=>{
 const api=window.reader,$=id=>document.getElementById(id),lines=$('lyrics-lines');
 let page=null,pendingPage=null,current=-1,follow=true,rows=[],panel=null,context=null,stalePaused=false,panelVersion=0,contextVersion=0;
 function updateHeader(){
  const titleEl=$('lyrics-title');
  if(!titleEl)return;
  const book=(context?.bookTitle||'').trim(),raw=(panel?.chapter||context?.lastChapter||'').trim();
  let chapter=raw;
  if(book&&chapter){
   const escaped=book.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   chapter=chapter.replace(new RegExp(`^${escaped}\\s*[-/·:]?\\s*`,'u'),'').trim();
  }
  if(!chapter||chapter===book){
   titleEl.textContent='';
   titleEl.hidden=true;
   return;
  }
  titleEl.textContent=chapter;
  titleEl.hidden=false;
 }
 function clear(){page=null;pendingPage=null;rows=[];current=-1;follow=true;stalePaused=false;lines.replaceChildren();$('lyrics-follow').hidden=true;$('lyrics-note').textContent='点击朗读，正文会随声音展开';updateHeader();}
 function center(){if(follow&&rows[current])rows[current].scrollIntoView({block:'center',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
 function highlight(index){const changed=index!==current;current=index;rows.forEach((row,i)=>{row.classList.toggle('current',i===index);row.setAttribute('aria-current',String(i===index));});if(changed)center();}
 function browsing(){if(!page)return;follow=false;$('lyrics-follow').hidden=false;}
 for(const event of ['wheel','touchstart','pointerdown'])lines.addEventListener(event,browsing,{passive:true});
 lines.addEventListener('keydown',event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))browsing();});
 $('lyrics-follow').onclick=()=>{follow=true;$('lyrics-follow').hidden=true;if(pendingPage){const latest=pendingPage;pendingPage=null;render(latest);}else center();};
 function render(value){
  if(panel?.accessBlocked===true){if(!value)clear();$('lyrics-note').textContent='朗读已停止 · 请在微信读书中处理';return;}
  if(!value){pendingPage=null;if(page&&panel?.state==='paused'&&panel.ready){page={...page,canSelect:false};stalePaused=true;for(const row of rows)row.disabled=true;$('lyrics-note').textContent='已暂停 · 继续后更新音频';return;}clear();return;}
  if(pendingPage&&page?.id===value.id)return;
  if(page&&!follow&&page.id!==value.id){pendingPage=value;page={...page,canSelect:false};current=-1;lines.setAttribute('aria-label','之前的正文');for(const row of rows){row.disabled=true;row.title='已翻页，回到当前朗读后可跳播';row.classList.remove('current');row.setAttribute('aria-current','false');}$('lyrics-note').textContent='正在浏览之前的正文 · 回到当前朗读可查看最新内容';return;}
  stalePaused=false;
  lines.setAttribute('aria-label',value.system?'朗读正文':'点击段落跳播');
  const previous=page,changed=page?.id!==value.id;page=value;
  if(changed){current=-1;lines.replaceChildren();if(previous&&value.page===previous.page+1){const label=document.createElement('p');label.className='lyric-context-label';label.textContent='上一页';lines.append(label);for(const cue of previous.cues.slice(-2)){const context=document.createElement('p');context.className='lyric-context';context.textContent=cue.text;lines.append(context);}}rows=value.cues.map(cue=>{const row=document.createElement(value.system?'p':'button');if(!value.system)row.type='button';row.className='lyric-line';row.textContent=cue.text;if(!value.system)row.onclick=async()=>{
    if(panel?.accessBlocked===true||!page||page.id!==value.id||!page.canSelect||(page.cachedOnly&&!page.cues[cue.index]?.ready))return;
    const id=page.id;follow=true;$('lyrics-follow').hidden=true;$('lyrics-note').textContent=page.cues[cue.index]?.ready?'正在跳转…':'正在优先准备这一段音频…';
    try{const result=await api.seekAudio({id,index:cue.index});if(!pendingPage&&page?.id===id&&result?.ok===false)$('lyrics-note').textContent=result.error||'跳播未完成';}catch{if(!pendingPage&&page?.id===id)$('lyrics-note').textContent='跳播未完成，请重试';}
   };lines.append(row);return row;});}
  rows.forEach((row,index)=>{if(!value.system){const ready=value.cues[index].ready;row.disabled=!value.canSelect||(value.cachedOnly&&!ready);row.title=ready?'点击从这里播放':value.cachedOnly?'这段音频尚未缓存':'点击优先生成并播放';}row.classList.toggle('pending',!value.cues[index].ready);});
  $('lyrics-note').textContent=value.system?`${value.paused?'已暂停 · ':''}系统语音按句同步 · 暂不支持文字跳播`:value.canSelect&&!value.cues[value.index]?.ready?`正在准备第 ${value.index+1} 段音频 · 可先浏览正文`:`第 ${value.page} 页 · ${value.paused?'已暂停 · ':''}${value.cachedOnly?'播放本机缓存':'按音频段落同步 · 点击文字跳播'}`;
  highlight(value.index);
 }
 api.onLyrics(value=>{if(panel?.engine==='system'&&!panel.cloud)return;render(value);});
 api.onTimeline(value=>{if(!value||panel?.accessBlocked===true)return;if(value.id===pendingPage?.id&&Number.isSafeInteger(value.index)&&value.index>=0&&value.index<pendingPage.cues.length)pendingPage={...pendingPage,index:value.index};else if(!pendingPage&&value.id===page?.id)highlight(value.index);});
 function updatePanel(value){panel=value;updateHeader();if(value?.accessBlocked===true){lines.setAttribute('inert','');for(const row of rows){row.disabled=true;row.classList.remove('current');row.setAttribute('aria-current','false');}$('lyrics-note').textContent='朗读已停止 · 请在微信读书中处理';return;}lines.removeAttribute('inert');if(value?.engine==='system'&&!value.cloud&&value.ready&&['paused','speaking','buffering','turning'].includes(value.state)){const sentences=WeReadCore.split(value.text),index=Math.min(Math.max(0,value.index||0),Math.max(0,sentences.length-1));if(!sentences.length){clear();return;}const id='system:'+value.url+'\n'+value.text;render({id,page:1,index,paused:value.state==='paused',system:true,canSelect:false,cues:sentences.map((text,index)=>({index,text,ready:true}))});return;}if((page?.system&&(!value?.ready||value.engine!=='system'||!['paused','buffering','speaking','turning'].includes(value.state)))||(stalePaused&&(!value?.ready||!['paused','buffering','speaking'].includes(value.state))))clear();}
 function updateContext(value){context=value?{...(context||{}),...value}:context;if(typeof value?.listening==='boolean')$('lyrics-stage').hidden=!value.listening;updateHeader();if(value?.mode&&value.mode!=='reader')clear();}
 api.onPanel?.(value=>{panelVersion++;updatePanel(value);});
 api.onContext(value=>{contextVersion++;updateContext(value);});
 if(api.getContext){const initialPanel=panelVersion,initialContext=contextVersion;void api.getContext().then(value=>{if(!value||value.ok===false)return;if(contextVersion===initialContext)updateContext(value);if(panelVersion===initialPanel&&Object.hasOwn(value,'panel'))updatePanel(value.panel);}).catch(()=>{});}
})();
