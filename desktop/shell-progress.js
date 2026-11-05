'use strict';
(()=>{
 const api=window.reader,$=id=>document.getElementById(id),slider=$('playback-progress');let timeline=null,panel=null,mode='home',draft=null;
 const clock=value=>{if(!Number.isFinite(value)||value<0)return '--:--';const seconds=Math.floor(value);return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');};
 function render(){const t=timeline,seconds=draft&&draft.id===t?.id?draft.seconds:t?.elapsed;slider.min='0';slider.max=String(t?.available||1);slider.disabled=mode!=='reader'||!panel?.cloud||!t?.canSeek;slider.value=String(Number.isFinite(seconds)?Math.min(seconds,t?.available||0):0);slider.setAttribute('aria-valuetext',clock(seconds||0)+' / '+clock(t?.duration));$('elapsed-time').textContent=clock(seconds??0);$('total-time').textContent=clock(t?.duration);$('playback-note').textContent=!panel?.cloud?'系统语音不提供音频时间轴':!t?'开始朗读后显示本页进度':t.duration===null?`总时长待生成 · 已知 ${t.ready}/${t.count} 段 · 可拖至 ${clock(t.available)}`:t.canSeek?'本页音频 · 拖动可回听已缓存位置':'本页音频';}
 api.onTimeline(value=>{if(value?.id!==timeline?.id)draft=null;timeline=value;render();});
 api.onPanel(value=>{panel=value;if(!value?.cloud)timeline=null;render();});
 api.onContext(value=>{if(value?.mode)mode=value.mode;if(mode!=='reader'){timeline=null;draft=null;}render();});
 slider.oninput=()=>{if(slider.disabled||!timeline)return;draft={id:timeline.id,seconds:Math.max(0,Math.min(Number(slider.value)||0,timeline.available))};render();};
 slider.onchange=async()=>{const request=draft;draft=null;if(!request||request.id!==timeline?.id||slider.disabled){render();return;}try{const result=await api.seekAudio(request);if(result?.ok===false&&request.id===timeline?.id)$('playback-note').textContent=result.error||'未能跳转，请重试。';}catch{if(request.id===timeline?.id)$('playback-note').textContent='未能跳转，请重试。';}};
 slider.onkeydown=event=>{if(event.key==='Escape'){draft=null;render();}};
 render();
})();
