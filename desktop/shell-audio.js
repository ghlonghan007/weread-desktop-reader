'use strict';
let current=null,muted=false;
function clear(){if(!current)return;const old=current;current=null;for(const event of ['ended','error','loadedmetadata','durationchange','timeupdate','play','pause','seeking','seeked','canplay'])old.audio['on'+event]=null;old.audio.pause();old.audio.removeAttribute('src');old.audio.load();URL.revokeObjectURL(old.url);}
window.reader.onAudio(command=>{
 if(command.type==='mute'){muted=command.muted===true;if(current)current.audio.muted=muted;return;}
 if(command.type==='stop'){clear();return;}
 if(command.type==='play'){
  if(typeof command.muted==='boolean')muted=command.muted;
  clear();const url=URL.createObjectURL(new Blob([command.audio],{type:command.mimeType==='audio/wav'?'audio/wav':'audio/mpeg'})),audio=new Audio(url),id=command.id,entry={audio,id,url,paused:command.paused===true,initialized:false};current=entry;audio.muted=muted;
  const complete=ok=>{if(current?.id!==id)return;clear();window.reader.audioComplete({id,ok});};
  const progress=()=>{if(current!==entry||!Number.isFinite(audio.duration)||audio.duration<=0||!Number.isFinite(audio.currentTime))return;window.reader.audioProgress?.({id,time:audio.currentTime,duration:audio.duration,paused:audio.paused});};
  const play=()=>{if(current===entry)void audio.play().catch(()=>complete(false));};
  const initialize=()=>{if(current!==entry||!Number.isFinite(audio.duration)||audio.duration<=0)return;if(!entry.initialized){entry.initialized=true;try{audio.currentTime=Math.min(Math.max(0,Number(command.offset)||0),Math.max(0,audio.duration-.01));}catch{complete(false);return;}progress();if(!entry.paused)play();}else progress();};
  audio.preload='auto';audio.playbackRate=command.rate;audio.preservesPitch=true;audio.onloadedmetadata=initialize;audio.ondurationchange=initialize;audio.oncanplay=initialize;audio.ontimeupdate=progress;audio.onplay=progress;audio.onpause=progress;audio.onseeking=progress;audio.onseeked=progress;audio.onended=()=>{progress();complete(true);};audio.onerror=()=>complete(false);return;
 }
 if(!current||current.id!==command.id)return;
 if(command.type==='rate'&&Number.isFinite(command.rate)&&command.rate>=.5&&command.rate<=2){current.audio.playbackRate=command.rate;return;}
 if(command.type==='pause'){current.paused=true;current.audio.pause();}
 if(command.type==='resume'){const entry=current;entry.paused=false;if(entry.initialized)void entry.audio.play().catch(()=>{if(current===entry){clear();window.reader.audioComplete({id:entry.id,ok:false});}});}
});
