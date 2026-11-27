// Runs only in the isolated preload world of an app-owned temporary reader.
(()=>{
 'use strict';
 const visible=el=>{const style=getComputedStyle(el);return style.display!=='none'&&style.visibility!=='hidden'&&el.getClientRects().length>0;};
 nativeIPC.on('reader:prefetch-request',(_event,request)=>{
  if(!request||typeof request.nonce!=='string'||!['inspect','next','previous'].includes(request.action))return;
  let response={status:'loading',url:location.href,text:'',nextFound:false};
  try{
   if(location.origin!=='https://weread.qq.com'||!location.pathname.startsWith('/web/reader/'))throw new Error();
   const result=WeReadAdapter.inspect(document,visible);
   if(request.action==='next'||request.action==='previous'){
    const button=request.action==='next'?result.next:result.previous;
    if(['blocked','obscured'].includes(result.status)||!button)throw new Error();button.click();response={...response,url:location.href,advanced:true};
   }else{
    const box=result.root?.getBoundingClientRect();
    const nextBox=result.next?.getBoundingClientRect(),nextStyle=result.next?getComputedStyle(result.next):null;
    response={chapter:WeReadAdapter.currentChapter(document),status:result.status,url:location.href,text:result.text,nextFound:result.nextFound,rect:box?{x:box.x,y:box.y,width:box.width,height:box.height}:null,navigation:{previousFound:Boolean(result.previous),bookStart:result.bookStart,bookEnd:result.bookEnd,scrollY:window.scrollY,scrollHeight:document.documentElement.scrollHeight,viewportHeight:window.innerHeight,nextTop:nextBox?.top,nextHeight:nextBox?.height,rootTop:box?.top,rootHeight:box?.height,pointerBlocked:nextStyle?.pointerEvents==='none',nextChapter:result.next?.textContent.trim()==='下一章',nextAnchor:result.next?.tagName==='A',canvasCount:result.root?.querySelectorAll('canvas').length||0,rootScrollTop:result.root?.scrollTop||0}};
   }
  }catch{response={...response,status:'blocked'};}
  nativeIPC.send('reader:prefetch-response',{nonce:request.nonce,response});
 });
})();
