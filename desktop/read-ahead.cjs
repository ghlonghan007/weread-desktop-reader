'use strict';
const {isBookURL,bookIdentity}=require('./policy.cjs');const {samePageText}=require('../extension/core.js');
const abort=signal=>{if(signal?.aborted)throw new DOMException('已取消','AbortError');};
const normalized=text=>text.replace(/\s+/gu,'');
function createReadAhead({open,inspect,advance,close,delay=(signal)=>new Promise((resolve,reject)=>{
 const timer=setTimeout(done,300);function done(){signal?.removeEventListener('abort',cancel);resolve();}function cancel(){clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(new DOMException('已取消','AbortError'));}signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
}),settle=async signal=>{for(let tick=0;tick<6;tick++)await delay(signal);}}){
 return async function*({page,last,url,text,signal,ownerSignal}){
  if(!isBookURL(url)||!Number.isSafeInteger(page)||!Number.isSafeInteger(last)||last<=page||last-page>6)throw new Error('后台缓存窗口无效。');
  let worker;const book=bookIdentity(url);
  try{
   abort(signal);worker=await open(url,signal,ownerSignal);
   async function step(){await settle(signal);abort(signal);await advance(worker,signal);}
   async function stable(old,oldHash){
    let previous='',same=0,latest;
    for(let attempt=0;attempt<40;attempt++){
     abort(signal);const state=await inspect(worker,signal);latest=state;abort(signal);
     if(state.status==='blocked')throw new Error('需要登录、验证或阅读权限。');
     if(state.status==='obscured')throw new Error('后台目录遮挡正文，已停止预缓存。');
     if(!isBookURL(state.url)||bookIdentity(state.url)!==book)throw new Error('后台已离开当前书籍位置。');
     if(state.status==='ready'&&typeof state.text==='string'&&state.text.trim()){
      const key=state.hash||state.url+'|'+state.text;
      same=key===previous?same+1:0;previous=key;
      if(same>=2&&(!old||!samePageText(state.text,old)))return state;
     }
     await delay(signal);
    }
    const error=new Error('未识别到稳定的新书页，请手动翻页。');error.diagnostics={sameText:Boolean(old&&samePageText(latest?.text||'',old)),imageChanged:Boolean(oldHash&&latest?.hash&&oldHash!==latest.hash),nextFound:latest?.nextFound===true,characters:latest?.text?.length||0};for(const key of ['ocrLines','ocrCharacters','frameChanged','titleOnly','scrollY','scrollHeight','viewportHeight','nextTop','nextHeight','rootTop','rootHeight','pointerBlocked','nextChapter','nextAnchor','canvasCount','rootScrollTop']){const value=latest?.navigation?.[key];if(typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))error.diagnostics[key]=value;}throw error;
   }
   let current=await stable();
   for(let seek=0;!samePageText(current.text,text)&&seek<32&&current.nextFound;seek++){await step();current=await stable(current.text,current.hash);}
   if(!samePageText(current.text,text)){
    const a=normalized(text),b=normalized(current.text);let prefix=0,suffix=0;while(prefix<Math.min(a.length,b.length)&&a[prefix]===b[prefix])prefix++;while(suffix<Math.min(a.length,b.length)&&a[a.length-1-suffix]===b[b.length-1-suffix])suffix++;
    const pairs=value=>new Set(Array.from({length:Math.max(0,value.length-1)},(_,i)=>value.slice(i,i+2))),ap=pairs(a),bp=pairs(b);let common=0;for(const pair of ap)if(bp.has(pair))common++;
    const error=new Error('后台定位与当前页不一致，暂只缓存当前页。');error.diagnostics={expectedCharacters:a.length,backgroundCharacters:b.length,matchingPrefix:prefix,matchingSuffix:suffix,overlapPercent:Math.round(20000*common/Math.max(1,ap.size+bp.size))/100};throw error;
   }
   for(let number=page+1;number<=last;number++){
    abort(signal);if(!current.nextFound)return;
    await step();const next=await stable(current.text,current.hash);current=next;
    yield {number,text:next.text,url:next.url,...(typeof next.chapter==='string'?{chapter:next.chapter.slice(0,200)}:{})};
   }
  }finally{if(worker)await close(worker);}
 };
}
module.exports={createReadAhead};
