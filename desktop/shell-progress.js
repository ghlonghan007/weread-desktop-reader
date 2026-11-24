'use strict';
(()=>{
 const api=window.reader,$=id=>document.getElementById(id),sliders=[$('playback-progress'),$('listening-progress')];let timeline=null,panel=null,cache=null,cacheSignature='',mode='home',draft=null;
 const clock=value=>{if(!Number.isFinite(value)||value<0)return '--:--';const seconds=Math.floor(value);return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');};
 function render(){
  const t=timeline,seconds=draft&&draft.id===t?.id?draft.seconds:t?.elapsed,disabled=mode!=='reader'||!panel?.cloud||!t?.canSeek;
  const complete=Number.isFinite(t?.duration),end=complete?t.duration:t?.available||0;
  const endLabel=complete?clock(end):end>0?'已缓存 '+clock(end):'--:--';
  for(const slider of sliders){
   slider.min='0';
   slider.max=String(end||1);
   slider.disabled=disabled;
   slider.value=String(Number.isFinite(seconds)?Math.min(seconds,end):0);
   slider.setAttribute('aria-label',complete?'本页播放位置':'已缓存音频中的播放位置');
   slider.setAttribute('aria-valuetext',clock(seconds??0)+' / '+endLabel);
  }
  for(const id of ['elapsed-time','listening-elapsed'])$(id).textContent=clock(seconds??0);
  for(const id of ['total-time','listening-total'])$(id).textContent=endLabel;
  $('listening-progress-wrap').hidden=mode!=='reader'||panel?.cloud!==true||panel?.state!=='speaking';
  const note=!panel?.cloud?'系统语音不提供音频时间轴':!t?'开始朗读后显示本页进度':!complete?'本页总时长待生成，滑块范围为已缓存音频':t.canSeek?'本页音频 · 拖动可回听已缓存位置':'本页音频';
  $('playback-note').textContent=note;$('listening-progress-note').textContent=note;
  const pages=$('listening-cache-pages'),pausedPages=$('paused-cache-pages'),valid=Boolean(mode==='reader'&&panel?.cloud===true&&t?.id&&cache?.pageId===t.id&&cache.current===t.page&&Number.isSafeInteger(cache.last)&&cache.last>=cache.current&&cache.last-cache.current<=6&&Array.isArray(cache.knownPageNumbers)&&Array.isArray(cache.readyPages));pages.hidden=!valid;$('listening-cache-legend').hidden=true;$('paused-cache').hidden=!valid;
  const summary=$('paused-cache-summary');
  if(summary){if(valid){const total=cache.last-cache.current+1,known=new Set(cache.knownPageNumbers),ready=new Set(cache.readyPages);let readyCount=0,knownCount=0;for(let p=cache.current;p<=cache.last;p++){if(ready.has(p))readyCount++;if(known.has(p))knownCount++;}summary.textContent=`声音 ${readyCount}/${total} 页 · 文稿 ${knownCount}/${total} 页`;}else summary.textContent='当前页及后续页';}
  const signature=valid?JSON.stringify([cache.pageId,cache.current,cache.last,cache.knownPageNumbers,cache.readyPages]):'';if(signature!==cacheSignature){cacheSignature=signature;for(const host of [pages,pausedPages]){host.replaceChildren();if(valid){const known=new Set(cache.knownPageNumbers),ready=new Set(cache.readyPages),labels=[];for(let page=cache.current;page<=cache.last;page++){const status=known.has(page)?ready.has(page)?'音频已就绪':'正文已读取':'尚未确认';const label=(page===cache.current?'当前页':`后第 ${page-cache.current} 页`)+'：'+status;const bar=document.createElement('span');bar.className='listening-cache-page '+(status==='音频已就绪'?'ready':status==='正文已读取'?'text':'unknown');bar.title=label;host.append(bar);labels.push(label);}host.setAttribute('aria-label','预缓存窗口，'+labels.join('，'));}}}
 }
 api.onTimeline(value=>{if(value?.id!==timeline?.id){draft=null;$('listening-seek-error').textContent='';}timeline=value;render();});
 api.onPanel(value=>{panel=value;if(!value?.cloud)timeline=null;render();});
 api.onCache?.(value=>{cache=value;render();});
 api.onContext(value=>{if(value?.mode)mode=value.mode;if(mode!=='reader'){timeline=null;draft=null;}render();});
 for(const slider of sliders){
  slider.oninput=()=>{if(slider.disabled||!timeline)return;$('listening-seek-error').textContent='';draft={id:timeline.id,seconds:Math.max(0,Math.min(Number(slider.value)||0,timeline.available))};render();};
  slider.onchange=async()=>{const request=draft;draft=null;if(!request||request.id!==timeline?.id||slider.disabled){render();return;}try{const result=await api.seekAudio(request);if(result?.ok===false&&request.id===timeline?.id){$('playback-note').textContent=result.error||'未能跳转，请重试。';$('listening-seek-error').textContent=$('playback-note').textContent;}}catch{if(request.id===timeline?.id){$('playback-note').textContent='未能跳转，请重试。';$('listening-seek-error').textContent=$('playback-note').textContent;}}};
  slider.onkeydown=event=>{if(event.key==='Escape'){draft=null;render();}};
 }
 render();
})();
