'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createReadAhead}=require('../desktop/read-ahead.cjs');
const {AudioPlayer}=require('../desktop/audio-player.cjs');
const url='https://weread.qq.com/web/reader/book';
test('预取先确认当前页，再按序读到第6页，始终关闭后台视图',async()=>{
 let current=1,closed=0;const result=[];
 const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:`正文${current}。`,url,nextFound:true}),advance:async()=>current++,close:()=>closed++,delay:async()=>{}});
 for await(const page of read({page:1,last:6,url,text:'正文1。',signal:new AbortController().signal}))result.push(page.number);
 assert.deepEqual(result,[2,3,4,5,6]);assert.equal(closed,1);assert.equal(current,6);
});
test('后台定位不同、权限变化、取消和不稳定翻页都停止，不重复点击',async()=>{
 for(const mode of ['mismatch','blocked','cancel','stuck']){
  let clicked=0,closed=0;const controller=new AbortController();
  const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:mode==='blocked'?'blocked':'ready',text:mode==='mismatch'?'其他页':'当前页',url,nextFound:true}),advance:async()=>{clicked++;if(mode==='cancel')controller.abort();},close:()=>closed++,delay:async()=>{}});
  await assert.rejects(async()=>{for await(const page of read({page:1,last:6,url,text:'当前页',signal:controller.signal}))void page;});
  assert.ok(clicked<=1);assert.equal(closed,1);
 }
});
test('书籍末页正常结束，不点击不存在的下一页',async()=>{
 let clicked=0;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:'末页',url,nextFound:false}),advance:async()=>clicked++,close:()=>{},delay:async()=>{}});
 const pages=[];for await(const page of read({page:1,last:6,url,text:'末页'}))pages.push(page);assert.deepEqual(pages,[]);assert.equal(clicked,0);
});
test('后台目录遮挡时立即停止，不翻页或采集内容',async()=>{let clicked=0,closed=0;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'obscured',url,text:'',nextFound:true}),advance:async()=>clicked++,close:()=>closed++,delay:async()=>{}});await assert.rejects(async()=>{for await(const page of read({page:1,last:6,url,text:'当前页'}))void page;},/目录遮挡/);assert.equal(clicked,0);assert.equal(closed,1);});
test('仅实际结束事件解锁音频，旧回调及暂停不冒充完成',async()=>{
 const sent=[],player=new AudioPlayer(command=>sent.push(command));let ended=false;
 const playing=player.play(Buffer.from('audio'),{rate:1}).then(()=>ended=true);const id=sent[0].id;
 player.pause();player.complete({id:'old',ok:true});await Promise.resolve();assert.equal(ended,false);
 player.resume();player.complete({id,ok:true});await playing;assert.equal(ended,true);
});
test('停止取消当前音频；生成期间暂停状态随新音频下发',async()=>{
 const sent=[],player=new AudioPlayer(command=>sent.push(command));player.pause();
 const playing=player.play(Buffer.from('audio'),{rate:1});const rejected=assert.rejects(playing,{name:'AbortError'});
 assert.equal(sent.at(-1).paused,true);player.stop();await rejected;
 assert.equal(sent.at(-1).type,'stop');
});

test('同页 OCR 只有标点断行变化时可对齐，并允许同书跨章预取',async()=>{const first='这是第一段具有足够长度的原始正文，我们保留所有汉字和顺序。接着是第二段，用于识别同页的稳定锚点。';const chapter='https://weread.qq.com/web/reader/8b9329607186dc198b9bdabkb73329202a0b73ce398cadd',nextURL='https://weread.qq.com/web/reader/8b9329607186dc198b9bdabkfa732c302a4fa7cdfad12d3';let n=0;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:n?'下一章完全不同的正文。':first.replaceAll('，','').replaceAll('。','\n'),url:n?nextURL:chapter,nextFound:true}),advance:async()=>n++,close:()=>{},delay:async()=>{}});const pages=[];for await(const p of read({page:1,last:2,url:chapter,text:first}))pages.push(p);assert.equal(pages.length,1);assert.equal(pages[0].url,nextURL);});

test('后台从章首打开时先有限定位当前第3页，再预取第4至8页',async()=>{let current=1;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:`正文第${current}页。`,url,nextFound:true}),advance:async()=>current++,close:()=>{},delay:async()=>{}});const result=[];for await(const p of read({page:3,last:8,url,text:'正文第3页。'}))result.push(p.text);assert.deepEqual(result,['正文第4页。','正文第5页。','正文第6页。','正文第7页。','正文第8页。']);});

test('同书正文汉字不一致且无后页时拒绝并仅返回无正文诊断；异书直接阻断',async()=>{for(const otherBook of [false,true]){const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:'另一段完全不同的正文。',url:otherBook?'https://weread.qq.com/web/reader/different':url,nextFound:false}),advance:async()=>{throw new Error('must not advance');},close:()=>{},delay:async()=>{}});let error;try{for await(const p of read({page:1,last:6,url,text:'这才是当前页原文。'}))void p;}catch(e){error=e;}assert.ok(error);assert.equal(JSON.stringify(error.diagnostics||{}).includes('正文'),false);}});

test('后台翻页等待控件稳定期间取消，不得再点击下一页',async()=>{const controller=new AbortController();let clicked=0;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:'当前正文。',url,nextFound:true}),advance:async()=>clicked++,close:()=>{},delay:async()=>{},settle:async()=>controller.abort()});await assert.rejects(async()=>{for await(const p of read({page:1,last:2,url,text:'当前正文。',signal:controller.signal}))void p;});assert.equal(clicked,0);});

test('稳定页超时仅记录白名单数值导航诊断，不记录正文或外部字段',async()=>{const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:'当前正文。',url,nextFound:true,navigation:{scrollY:450,viewportHeight:650,nextTop:590,nextHeight:40,pointerBlocked:false,extra:'private-body'}}),advance:async()=>{},close:()=>{},delay:async()=>{}});let error;try{for await(const p of read({page:1,last:2,url,text:'当前正文。'}))void p;}catch(e){error=e;}assert.equal(error.diagnostics?.scrollY,450);assert.equal(error.diagnostics?.sameText,true);assert.equal(JSON.stringify(error.diagnostics).includes('private-body'),false);assert.equal(JSON.stringify(error.diagnostics).includes('当前正文'),false);});

test('正文相同的超时区分画面已变化与按钮未翻动，不误把图像变化当作新页',async()=>{let moved=false;const read=createReadAhead({open:async()=>({}),inspect:async()=>({status:'ready',text:'相同正文。',url,nextFound:true,hash:moved?'new-frame':'old-frame'}),advance:async()=>{moved=true;},close:()=>{},delay:async()=>{}});let error;try{for await(const p of read({page:1,last:2,url,text:'相同正文。'}))void p;}catch(e){error=e;}assert.equal(error.diagnostics?.imageChanged,true);assert.equal(error.diagnostics?.sameText,true);});
