'use strict';
let current=null;
function clear(){if(!current)return;const old=current;current=null;old.audio.onended=null;old.audio.onerror=null;old.audio.pause();old.audio.removeAttribute('src');old.audio.load();URL.revokeObjectURL(old.url);}
window.reader.onAudio(command=>{
 if(command.type==='stop'){clear();return;}
 if(command.type==='play'){
  clear();const url=URL.createObjectURL(new Blob([command.audio],{type:command.mimeType==='audio/wav'?'audio/wav':'audio/mpeg'})),audio=new Audio(url),id=command.id;current={audio,id,url};
  const complete=ok=>{if(current?.id!==id)return;clear();window.reader.audioComplete({id,ok});};
  audio.playbackRate=command.rate;audio.preservesPitch=true;audio.onended=()=>complete(true);audio.onerror=()=>complete(false);
  if(!command.paused)void audio.play().catch(()=>complete(false));return;
 }
 if(!current||current.id!==command.id)return;
 if(command.type==='pause')current.audio.pause();
 if(command.type==='resume'){const entry=current;void entry.audio.play().catch(()=>{if(current===entry){clear();window.reader.audioComplete({id:entry.id,ok:false});}});}
});
