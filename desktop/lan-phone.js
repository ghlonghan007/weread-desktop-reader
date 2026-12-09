'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const audio=$('audio');
 const PLAYING=new Set(['speaking','buffering','extracting','formatting','turning']);
 let state=null,receivedAt=0,loadedId='',startAt=null,chasing=false,listening=false,busy=false,timer=null,failed='',notice={text:'',until:0};

 async function api(path,body){
  const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.error||'请求未完成。');error.status=response.status;throw error;}
  return data;
 }
 function show(paired){$('pair').hidden=paired;$('player').hidden=!paired;if(paired&&!timer){void poll();timer=setInterval(poll,500);}if(!paired&&timer){clearInterval(timer);timer=null;}}
 async function pair(code){
  $('pair-status').textContent='正在连接…';
  try{await api('/api/pair',{code});$('pair-status').textContent='';show(true);}
  catch(error){$('pair-status').textContent=error.message;show(false);}
 }
 function expected(){
  if(!state?.segment)return 0;
  const elapsed=state.paused?0:(Date.now()-receivedAt+state.age)/1000*state.playbackRate;
  return state.time+elapsed;
 }
 function statusText(){
  if(notice.until>Date.now())return notice.text;
  if(!state)return '正在连接电脑…';
  if(state.message)return state.message;
  if(state.engine==='system')return '当前是系统语音，无法传到手机。请在电脑的语音设置中改用 Breeze 或云端声音。';
  if(!state.title)return '电脑上还没有打开书籍。';
  if(state.state==='paused')return '已暂停';
  if(state.state==='idle')return '电脑尚未开始朗读，点播放开始。';
  if(!state.segment)return '电脑正在准备音频…';
  if(!listening)return '电脑正在朗读。点「在手机上收听」后由手机播放声音。';
  return failed||'正在收听';
 }
 function render(){
  $('title').textContent=state?.title||'未打开书籍';
  $('chapter').textContent=state?.chapter||'';
  $('status').textContent=statusText();
  const playing=PLAYING.has(state?.state)&&!state?.paused;
  $('toggle').textContent=playing?'暂停':'播放';
  $('listen').hidden=listening;
  for(const id of ['previous','next','toggle'])$(id).disabled=busy||!state?.title;
  if(document.activeElement!==$('rate')&&Number.isFinite(state?.rate)){$('rate').value=String(state.rate);$('rate-value').textContent=state.rate.toFixed(1)+'×';}
  if('mediaSession' in navigator){
   try{navigator.mediaSession.metadata=new MediaMetadata({title:state?.chapter||state?.title||'手机收听',artist:state?.title||'',album:'微信读书朗读器'});navigator.mediaSession.playbackState=playing?'playing':'paused';}catch{}
  }
 }
 // The desktop stays the clock. The phone finishes the segment it is playing, starts the
 // next one from its beginning and catches up slightly faster instead of skipping words.
 function load(id,position){loadedId=id;failed='';startAt=Math.max(0,position);audio.src='/audio/'+id;audio.load();}
 function next(segment){return segment.previous===loadedId?segment.offset:expected();}
 function applyRate(){if(state){const value=state.playbackRate*(chasing?1.06:1);if(Math.abs(audio.playbackRate-value)>.001)audio.playbackRate=value;}}
 function start(){void audio.play().catch(()=>{failed='浏览器阻止了自动播放，请点一下「在手机上收听」。';listening=false;render();});}
 function sync(){
  if(!listening||!state)return;
  const segment=state.segment;
  if(state.paused){if(!audio.paused)audio.pause();return;}
  if(!segment){if(!PLAYING.has(state.state)&&!audio.paused)audio.pause();return;}
  if(segment.id!==loadedId){
   if(loadedId&&loadedId===segment.previous&&!audio.ended&&!audio.paused)chasing=true;
   else{chasing=false;load(segment.id,audio.ended?next(segment):expected());}
  }else if(startAt===null&&audio.readyState>=1&&!audio.ended){
   const drift=expected()-audio.currentTime;
   if(Math.abs(drift)>2.5){chasing=false;try{audio.currentTime=Math.min(expected(),Math.max(0,audio.duration-.05));}catch{}}
   else chasing=drift>.25;
  }
  applyRate();
  if(audio.paused&&!audio.ended&&startAt===null&&audio.readyState>=2)start();
 }
 async function poll(){
  try{const next=await api('/api/state');state=next;receivedAt=Date.now();sync();}
  catch(error){if(error.status===401){listening=false;audio.pause();show(false);$('pair-status').textContent='连接已失效，请重新输入配对码。';return;}notice={text:'与电脑的连接中断，正在重试…',until:Date.now()+1500};}
  render();
 }
 audio.addEventListener('loadedmetadata',()=>{
  if(startAt===null||audio.src.endsWith('/silence.wav'))return;
  try{audio.currentTime=Math.min(startAt,Math.max(0,audio.duration-.05));}catch{}
  startAt=null;applyRate();if(listening&&state&&!state.paused)start();
 });
 audio.addEventListener('ended',()=>{
  chasing=false;const segment=state?.segment;
  if(listening&&segment&&segment.id!==loadedId&&!state.paused)load(segment.id,next(segment));else void poll();
 });
 audio.addEventListener('error',()=>{if(audio.src&&!audio.src.endsWith('/silence.wav'))failed='本段音频暂时无法播放，等待下一段…';});
 async function control(action,value){
  busy=true;render();
  if(action.endsWith('-chapter')){audio.pause();loadedId='';}
  try{await api('/api/control',value===undefined?{action}:{action,value});}
  catch(error){notice={text:error.message,until:Date.now()+4000};}
  finally{busy=false;render();setTimeout(poll,300);}
 }
 function unlock(){
  listening=true;failed='';
  if(!state?.segment){audio.src='/silence.wav';loadedId='';}
  void audio.play().catch(()=>{});
  sync();render();
 }
 $('listen').onclick=unlock;
 $('toggle').onclick=()=>{const playing=PLAYING.has(state?.state)&&!state?.paused;if(!listening)unlock();void control(playing?'pause':'play');};
 $('previous').onclick=()=>void control('previous-chapter');
 $('next').onclick=()=>void control('next-chapter');
 $('rate').oninput=()=>{$('rate-value').textContent=Number($('rate').value).toFixed(1)+'×';};
 $('rate').onchange=()=>void control('rate',Number($('rate').value));
 $('pair-form').onsubmit=event=>{event.preventDefault();void pair($('code').value.trim());};
 if('mediaSession' in navigator){
  const handlers={play:()=>void control('play'),pause:()=>void control('pause'),nexttrack:()=>void control('next-chapter'),previoustrack:()=>void control('previous-chapter')};
  for(const [name,fn] of Object.entries(handlers)){try{navigator.mediaSession.setActionHandler(name,fn);}catch{}}
 }
 function linkCode(){const code=/^#c=(\d{6})$/.exec(location.hash)?.[1];if(code){history.replaceState(null,'',location.pathname);void pair(code);}return Boolean(code);}
 window.addEventListener('hashchange',linkCode);
 if(!linkCode())void api('/api/session').then(result=>show(result.paired===true),()=>show(false));
})();
