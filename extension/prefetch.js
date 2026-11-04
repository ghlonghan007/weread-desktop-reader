// Runs only in the isolated preload world of an app-owned temporary reader.
(()=>{
 'use strict';
 const visible=el=>{const style=getComputedStyle(el);return style.display!=='none'&&style.visibility!=='hidden'&&el.getClientRects().length>0;};
 nativeIPC.on('reader:prefetch-request',(_event,request)=>{
  if(!request||typeof request.nonce!=='string'||!['inspect','next'].includes(request.action))return;
  let response={status:'loading',url:location.href,text:'',nextFound:false};
  try{
   if(location.origin!=='https://weread.qq.com'||!location.pathname.startsWith('/web/reader/'))throw new Error();
   const result=WeReadAdapter.inspect(document,visible);
   if(request.action==='next'){
    if(result.status==='blocked'||!result.next)throw new Error();result.next.click();response={...response,url:location.href,advanced:true};
   }else{
    const box=result.root?.getBoundingClientRect();
    response={chapter:(document.title||'').split(/\s+-\s+/u)[1]?.slice(0,200)||'',status:result.status,url:location.href,text:result.text,nextFound:result.nextFound,rect:box?{x:box.x,y:box.y,width:box.width,height:box.height}:null};
   }
  }catch{response={...response,status:'blocked'};}
  nativeIPC.send('reader:prefetch-response',{nonce:request.nonce,response});
 });
})();
