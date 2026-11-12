'use strict';
const $=id=>document.getElementById(id);
let state=null,currentBook=null,busy=false;

function formatGB(bytes){
 const gb=(bytes||0)/(1024*1024*1024);
 if(gb===0)return '0.0 GB';
 if(gb<0.1)return Math.max(0.1,(bytes||0)/(1024*1024)).toFixed(1)+' MB';
 return gb.toFixed(1)+' GB';
}
function formatMB(bytes){
 if(!bytes||bytes<=0)return '0 MB';
 if(bytes>=1024*1024*1024)return (bytes/1024/1024/1024).toFixed(2)+' GB';
 return Math.max(0.1,bytes/1024/1024).toFixed(1)+' MB';
}
function formatETA(seconds){
 if(!Number.isFinite(seconds)||seconds<=0)return '';
 const m=Math.floor(seconds/60),s=Math.floor(seconds%60);
 return `剩余约 ${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}
function setStatus(text){$('bar-status').textContent=text;}

async function call(payload){
 const result=await window.precache.request(payload);
 if(result&&result.ok===false){
  if(result.code==='CLOUD_FEE_CONFIRM_REQUIRED'){
   const ok=typeof window.confirm==='function'?window.confirm('云端语音按用量扣费：预缓存会提前合成语音并计费，是否确认启用云端预缓存？'):true;
   if(ok)return call({...payload,confirmCloudFee:true});
   return null;
  }
  throw new Error(result.error||'预缓存操作未完成。');
 }
 return result;
}

async function run(task){
 if(busy)return;
 busy=true;
 try{const next=await task();if(next&&next.storage)render(next);}
 catch(error){setStatus('ERROR · '+(error.message||'操作失败'));}
 finally{busy=false;}
}

function render(value){
 if(!value)return;
 state=value;
 if(Object.hasOwn(value,'currentBook')&&value.currentBook){
  currentBook=value.currentBook;
  if(!$('task-url').value)$('task-url').value=currentBook.url;
 }

 const st=value.storage||{audioBytes:0,textBytes:0,usedBytes:0,capBytes:5*1024*1024*1024,freeBytes:5*1024*1024*1024};
 const capGB=value.settings?.capGB||5;
 const usedGB=(st.usedBytes/(1024*1024*1024)).toFixed(1);
 $('meter-value').textContent=`${usedGB} GB / ${capGB} GB`;
 const audioPct=Math.min(100,(st.audioBytes/Math.max(1,st.capBytes))*100);
 const textPct=Math.min(100-audioPct,(st.textBytes/Math.max(1,st.capBytes))*100);
 $('seg-audio').style.width=audioPct.toFixed(2)+'%';
 $('seg-text').style.width=textPct.toFixed(2)+'%';
 $('legend-audio').textContent=`语音 ${formatGB(st.audioBytes)}`;
 $('legend-text').textContent=`文字 ${formatGB(st.textBytes)}`;
 $('legend-free').textContent=`剩余 ${formatGB(st.freeBytes)}`;
 $('bar-summary').textContent=`缓存 ${usedGB}/${capGB} GB`;

 const wifiOn=value.settings?.wifiOnly!==false;
 $('sw-wifi').classList.toggle('on',wifiOn);
 $('toggle-wifi').setAttribute('aria-checked',String(wifiOn));

 const autoNext=value.settings?.autoNextChapter!==false;
 $('sw-next-chapter').classList.toggle('on',autoNext);
 $('toggle-next-chapter').setAttribute('aria-checked',String(autoNext));

 $('cap-value').textContent=`${capGB} GB`;
 $('cap-down').disabled=capGB<=1;
 $('cap-up').disabled=capGB>=10;

 const tasks=value.tasks||[];
 const list=$('tasks-list');
 list.replaceChildren();
 $('empty-tasks').hidden=tasks.length>0;

 const hasRunning=tasks.some(t=>['downloading','queued'].includes(t.status));
 const hasPaused=tasks.some(t=>t.status==='paused');
 $('pause-all').hidden=!hasRunning&&hasPaused;
 $('pause-all').disabled=!hasRunning;
 $('resume-all').hidden=!hasPaused;

 for(const t of tasks){
  const row=document.createElement('div');
  row.className='task-row';
  row.setAttribute('role','listitem');

  if(t.status==='downloading'){
   const icon=document.createElement('img');icon.src='icons/arrow-down.svg';icon.className='task-icon amber';icon.alt='';
   row.append(icon);
  }else if(t.status==='queued'||t.status==='paused'){
   const icon=document.createElement('img');icon.src='icons/timer.svg';icon.className='task-icon dim';icon.alt='';
   row.append(icon);
  }else{
   const dot=document.createElement('span');
   dot.className='task-dot '+(t.status==='completed'?'green':'red');
   row.append(dot);
  }

  const identity=document.createElement('div');
  identity.className='task-identity';
  const title=document.createElement('div');
  title.className='task-title';
  title.textContent=[t.title,t.chapter||t.scopeText].filter(Boolean).join(' · ');
  const sub=document.createElement('div');
  sub.className='task-sub';

  if(t.status==='downloading'){
   const textStage=t.crawling?`文字整理中 (${t.pagesFormatted||0} 页)`:`文字已整理 ${t.pagesFormatted||t.pagesTotal||0} 页`;
   const audioStage=`语音合成 (${t.segmentsDone}/${t.segmentsTotal||'?'} 段)`;
   const rateStr=t.bps>0?`${(t.bps/1024/1024).toFixed(1)} MB/S`:'并行准备中';
   const etaStr=formatETA(t.etaSeconds);
   sub.textContent=[t.scopeText,textStage,audioStage,rateStr,etaStr].filter(Boolean).join(' · ');
  }else if(t.status==='queued'){
   sub.textContent=`${t.scopeText} · 等待中 · ${t.voiceLabel||t.engine}`;
  }else if(t.status==='paused'){
   sub.textContent=`${t.scopeText} · 已暂停 · 文字 ${t.pagesFormatted||t.pagesDone||0} 页 · 语音 ${t.segmentsDone}/${t.segmentsTotal||0} 段`;
  }else if(t.status==='completed'){
   sub.textContent=`${t.scopeText} · 正文已排版 (${t.pagesTotal||t.pagesDone||1} 页) · 语音 ${formatMB(t.audioBytes)} · 可离线朗读`;
  }else{
   sub.textContent=`${t.scopeText} · 已停止 — 见原因`;
  }
  identity.append(title,sub);
  row.append(identity);

  if(t.status==='downloading'||(t.status==='paused'&&t.progress>0)){
   const track=document.createElement('div');track.className='task-track';
   const fill=document.createElement('div');fill.className='task-track-fill';fill.style.width=t.progress+'%';
   track.append(fill);
   const pct=document.createElement('span');pct.className='task-pct';pct.textContent=t.progress+'%';
   row.append(track,pct);
  }else if(t.status==='queued'||t.status==='paused'){
   const q=document.createElement('span');q.className='task-queue-tag';q.textContent=t.status==='paused'?'已暂停':'排队';
   row.append(q);
  }

  if(t.status==='downloading'){
   const pauseBtn=document.createElement('button');pauseBtn.type='button';pauseBtn.className='icon-sq';pauseBtn.title='暂停任务';pauseBtn.setAttribute('aria-label','暂停任务');
   const pImg=document.createElement('img');pImg.src='icons/pause.svg';pImg.alt='';pauseBtn.append(pImg);
   pauseBtn.onclick=()=>run(()=>call({action:'pause',id:t.id}));
   const cancelBtn=document.createElement('button');cancelBtn.type='button';cancelBtn.className='icon-sq';cancelBtn.title='取消任务';cancelBtn.setAttribute('aria-label','取消任务');
   const xImg=document.createElement('img');xImg.src='icons/x.svg';xImg.alt='';cancelBtn.append(xImg);
   cancelBtn.onclick=()=>run(()=>call({action:'cancel',id:t.id}));
   row.append(pauseBtn,cancelBtn);
  }else if(t.status==='queued'||t.status==='paused'){
   if(t.status==='paused'){
    const resumeBtn=document.createElement('button');resumeBtn.type='button';resumeBtn.className='icon-sq';resumeBtn.title='继续任务';resumeBtn.setAttribute('aria-label','继续任务');
    const rImg=document.createElement('img');rImg.src='icons/play.svg';rImg.alt='';resumeBtn.append(rImg);
    resumeBtn.onclick=()=>run(()=>call({action:'resume',id:t.id}));
    row.append(resumeBtn);
   }
   const cancelBtn=document.createElement('button');cancelBtn.type='button';cancelBtn.className='icon-sq';cancelBtn.title='移除任务';cancelBtn.setAttribute('aria-label','移除任务');
   const xImg=document.createElement('img');xImg.src='icons/x.svg';xImg.alt='';cancelBtn.append(xImg);
   cancelBtn.onclick=()=>run(()=>call({action:'cancel',id:t.id}));
   row.append(cancelBtn);
  }else if(t.status==='completed'){
   const playBtn=document.createElement('button');playBtn.type='button';playBtn.className='play-badge';
   const pImg=document.createElement('img');pImg.src='icons/play.svg';pImg.alt='';
   const pTxt=document.createElement('span');pTxt.textContent='立即朗读';
   playBtn.append(pImg,pTxt);
   playBtn.onclick=()=>run(()=>call({action:'play',url:t.url}));
   const delBtn=document.createElement('button');delBtn.type='button';delBtn.className='icon-sq';delBtn.title='移除记录';
   const xImg=document.createElement('img');xImg.src='icons/x.svg';xImg.alt='';delBtn.append(xImg);
   delBtn.onclick=()=>run(()=>call({action:'cancel',id:t.id}));
   row.append(playBtn,delBtn);
  }else if(t.status==='failed'){
   const retryBtn=document.createElement('button');retryBtn.type='button';retryBtn.className='retry-btn';
   const rImg=document.createElement('img');rImg.src='icons/rotate-ccw.svg';rImg.alt='';
   const rTxt=document.createElement('span');rTxt.textContent='重试';
   retryBtn.append(rImg,rTxt);
   retryBtn.onclick=()=>run(()=>call({action:'resume',id:t.id}));
   const delBtn=document.createElement('button');delBtn.type='button';delBtn.className='icon-sq';delBtn.title='移除任务';
   const xImg=document.createElement('img');xImg.src='icons/x.svg';xImg.alt='';delBtn.append(xImg);
   delBtn.onclick=()=>run(()=>call({action:'cancel',id:t.id}));
   row.append(retryBtn,delBtn);
  }
  list.append(row);
 }

 const fail=value.latestFailure;
 $('failure-banner').hidden=!fail;
 if(fail){
  $('failure-text').textContent=`失败原因（${fail.title}${fail.chapter?' · '+fail.chapter:''}）：${fail.error} — 不会自动重试、不会自动换渠道、不会自动购买。`;
 }

 const counts=value.counts||{active:0,queued:0,paused:0};
 const netLabel=value.network?.online?(value.network?.wifi?'WI-FI 已连接':'网络已连接'):'离线';
 $('bar-lamp').className='lamp '+(counts.active>0?'amber':'green');
 if(counts.active>0){
  setStatus(`DOWNLOADING · ${counts.active} 个任务进行中 · ${counts.queued} 排队 · ${netLabel}`);
 }else if(counts.paused>0){
  setStatus(`PAUSED · ${counts.paused} 个任务已暂停 · ${netLabel}`);
 }else{
  setStatus(`IDLE · 本地预缓存就绪 · ${st.pageCount||0} 页正文 / ${st.audioCount||0} 段语音 · ${netLabel}`);
 }
}

$('enqueue-bar').onsubmit=event=>{
 event.preventDefault();
 const url=$('task-url').value.trim();
 if(!url){setStatus('请粘贴微信读书书页 HTTPS 链接后再加入队列。');return;}
 const [mode,countRaw]=($('task-scope').value||'chapter:1').split(':');
 const sameCurrent=currentBook&&currentBook.url===url;
 return run(()=>call({
  action:'enqueue',
  url,
  title:sameCurrent?currentBook.title:'',
  author:sameCurrent?currentBook.author:'',
  chapter:sameCurrent?currentBook.chapter:'',
  scope:{mode,count:Number(countRaw)||1}
 }));
};

$('pause-all').onclick=()=>run(()=>call({action:'pause-all'}));
$('resume-all').onclick=()=>run(()=>call({action:'resume-all'}));
$('toggle-wifi').onclick=()=>run(()=>call({action:'settings',wifiOnly:state?.settings?.wifiOnly===false}));
$('toggle-next-chapter').onclick=()=>run(()=>call({action:'settings',autoNextChapter:state?.settings?.autoNextChapter===false}));
$('cap-down').onclick=()=>run(()=>call({action:'settings',capStep:'down'}));
$('cap-up').onclick=()=>run(()=>call({action:'settings',capStep:'up'}));
$('clear-all').onclick=()=>run(()=>call({action:'clear'}));

window.precache.onState(render);
void call({action:'get'}).then(res=>{if(res)render(res);}).catch(err=>setStatus(err.message));
