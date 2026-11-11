'use strict';
(()=>{
 const api=window.reader,$=id=>document.getElementById(id),lines=$('lyrics-lines');
 let page=null,current=-1,follow=true,rows=[];
 function center(){if(follow&&rows[current])rows[current].scrollIntoView({block:'center',behavior:'smooth'});}
 function highlight(index){const changed=index!==current;current=index;rows.forEach((row,i)=>{row.classList.toggle('current',i===index);row.setAttribute('aria-current',String(i===index));});if(changed)center();}
 function browsing(){follow=false;$('lyrics-follow').hidden=false;}
 for(const event of ['wheel','touchstart','pointerdown'])lines.addEventListener(event,browsing,{passive:true});
 lines.addEventListener('keydown',event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))browsing();});
 $('lyrics-follow').onclick=()=>{follow=true;$('lyrics-follow').hidden=true;center();};
 api.onLyrics(value=>{
  if(!value){page=null;rows=[];current=-1;lines.replaceChildren();$('lyrics-note').textContent='点击朗读，正文会随声音展开';return;}
  const previous=page,changed=page?.id!==value.id;page=value;
  if(changed){follow=true;current=-1;$('lyrics-follow').hidden=true;lines.replaceChildren();if(previous&&value.page===previous.page+1){const label=document.createElement('p');label.className='lyric-context-label';label.textContent='上一页';lines.append(label);for(const cue of previous.cues.slice(-2)){const context=document.createElement('p');context.className='lyric-context';context.textContent=cue.text;lines.append(context);}}rows=value.cues.map(cue=>{const row=document.createElement('button');row.type='button';row.className='lyric-line';row.textContent=cue.text;row.onclick=async()=>{
    if(!page||page.id!==value.id||!page.canSelect)return;
    const id=page.id;follow=true;$('lyrics-follow').hidden=true;$('lyrics-note').textContent=page.cues[cue.index]?.ready?'正在跳转…':'正在优先准备这一段音频…';
    try{const result=await api.seekAudio({id,index:cue.index});if(page?.id===id&&result?.ok===false)$('lyrics-note').textContent=result.error||'跳播未完成';}catch{if(page?.id===id)$('lyrics-note').textContent='跳播未完成，请重试';}
   };lines.append(row);return row;});}
  rows.forEach((row,index)=>{row.disabled=!value.canSelect;row.classList.toggle('pending',!value.cues[index].ready);row.title=value.cues[index].ready?'点击从这里播放':'点击优先生成并播放';});
  $('lyrics-note').textContent=value.canSelect&&!value.cues[value.index]?.ready?`正在准备第 ${value.index+1} 段音频 · 可先浏览正文`:`第 ${value.page} 页 · ${value.paused?'已暂停 · ':''}按音频段落同步 · 点击文字跳播`;
  highlight(value.index);
 });
 api.onTimeline(value=>{if(value&&value.id===page?.id)highlight(value.index);});
 api.onContext(value=>{if(typeof value?.listening==='boolean')$('lyrics-stage').hidden=!value.listening;if(value?.bookTitle)$('lyrics-title').textContent=value.bookTitle;if(value?.mode&&value.mode!=='reader'){page=null;rows=[];current=-1;lines.replaceChildren();}});
})();
