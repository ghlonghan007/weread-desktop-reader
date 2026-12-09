'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {parseHTML}=require('linkedom');

const key='A'.repeat(43);
const manifest={
 id:'sample-session',
 title:'测试书',
 pages:[
  {chapter:'起章',segments:[{text:'第一段',ready:true,duration:8},{text:'<img src=untrusted>第二段',ready:true,duration:10}]},
  {chapter:'续章',segments:[{text:'第三段',ready:true,duration:6},{text:'第四段',ready:false,duration:null},{text:'第五段',ready:true,duration:3}]}
 ],
 stream:{duration:24,cues:[{page:0,segment:0,start:0,duration:8},{page:0,segment:1,start:8,duration:10},{page:1,segment:0,start:18,duration:6}]},
 start:{page:0,segment:1,time:5}
};

async function mobilePage({session=manifest,status=200,storage=new Map(),hash='#key='+key,pathname='/',libraryBooks=[],librarySignedIn=false,progressStatuses=[],history={pushState(){}}}={}){
 const {document,Event}=parseHTML(fs.readFileSync('desktop/mobile-listen.html','utf8'));
 const requests=[],polls=[];
 const audio=document.getElementById('audio');
 let playCount=0,loadCount=0;
 Object.assign(audio,{
  currentTime:0,duration:24,paused:true,
  load(){loadCount++;},
  pause(){this.paused=true;},
  play(){this.paused=false;playCount++;return Promise.resolve();}
 });
 const localStorage={
  getItem:name=>storage.get(name)??null,
  setItem:(name,value)=>storage.set(name,value)
 };
 vm.runInNewContext(fs.readFileSync('desktop/mobile-listen.js','utf8'),{
  document,location:{hash,pathname},URLSearchParams,
  window:{localStorage,history,addEventListener(){},setInterval(fn){polls.push(fn);}},
  fetch:async(url,options)=>{
   requests.push({url,options});
   if(url==='/api/library')return {ok:librarySignedIn,status:librarySignedIn?200:401,json:async()=>({books:libraryBooks})};
   if(url==='/api/library/login'){
    librarySignedIn=true;
    return {ok:true,status:200};
   }
   if(url.startsWith('/api/progress')){
    const status=progressStatuses.shift()??200;
    if(status===0)throw new TypeError('offline');
    return {ok:status===200,status,json:async()=>({progress:{...JSON.parse(options.body),updatedAt:200}})};
   }
   const value=typeof session==='function'?session(url):session;
   return {ok:status===200,status,headers:{get:name=>({'x-weread-revision':value.revision,'x-weread-cached-pages':String(value.pages.filter(page=>page.segments.every(item=>item.ready)).length)})[name]},json:async()=>value};
  }
 });
 await new Promise(resolve=>setImmediate(resolve));
 return {document,audio,requests,storage,Event,polls,plays:()=>playCount,loads:()=>loadCount};
}

test('手机从桌面位置打开一个音频流，连续跨页播放并在未缓存段落停下',async()=>{
 const {document:d,audio,requests,Event,plays,loads}=await mobilePage();
 assert.equal(requests[0].url,'/api/session');
 assert.equal(requests[0].options.headers.Authorization,'Bearer '+key);
 assert.equal(d.getElementById('book-title').textContent,'测试书');
 assert.equal(d.querySelector('#segments img'),null);
 assert.equal(d.querySelector('#segments [aria-current="true"]').textContent,'<img src=untrusted>第二段');
 const src='/api/stream?key='+key;
 assert.equal(audio.getAttribute('src'),src);
 audio.dispatchEvent(new Event('loadedmetadata'));
 assert.equal(audio.currentTime,13);
 assert.equal(plays(),0);
 const initialLoads=loads();
 d.querySelector('#segments [aria-current="true"]').onclick();
 assert.equal(plays(),1);
 assert.equal(audio.currentTime,8);
 audio.currentTime=19;
 audio.dispatchEvent(new Event('timeupdate'));
 assert.match(d.getElementById('chapter-title').textContent,/续章/);
 assert.equal(d.querySelector('#segments [aria-current="true"]').textContent,'第三段');
 assert.equal(plays(),1);
 audio.currentTime=24;
 audio.paused=true;
 audio.dispatchEvent(new Event('ended'));
 assert.equal(d.querySelector('#segments [aria-current="true"]').textContent,'第四段');
 assert.match(d.getElementById('playback-status').textContent,/音频/);
 d.getElementById('next-segment').onclick();
 assert.equal(d.querySelector('#segments [aria-current="true"]').textContent,'第五段');
 assert.equal(d.getElementById('audio-toggle').disabled,true);
 assert.equal(audio.getAttribute('src'),src);
 assert.equal(loads(),initialLoads);
 assert.equal(plays(),1);
});

test('手机联网后补传未同步位置，若另一设备已保存更新位置则采用服务器进度',async()=>{
 const session={...manifest,sync:true,revision:'book-edition',progress:{page:0,segment:0,time:2,updatedAt:100}};
 const offline=await mobilePage({session,progressStatuses:[503]});
 offline.document.getElementById('next-page').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(offline.document.getElementById('sync-status').textContent,/重试/);
 const pending=new Map(offline.storage);

 const sameRemote=await mobilePage({session,storage:offline.storage});
 assert.match(sameRemote.document.getElementById('chapter-title').textContent,/续章/);
 assert.deepEqual(JSON.parse(sameRemote.requests[1].options.body),{page:1,segment:0,time:0,revision:'book-edition'});

 const newerRemote=await mobilePage({session:{...session,progress:{...session.progress,segment:1,updatedAt:150}},storage:pending});
 assert.match(newerRemote.document.getElementById('chapter-title').textContent,/起章/);
 assert.equal(newerRemote.audio.getAttribute('src'),'/api/stream?key='+key+'&revision=book-edition');
 assert.equal(newerRemote.requests.length,1);
});

test('手机听读位置只在对应分享会话恢复，失效链接不显示正文或音频',async()=>{
 const first=await mobilePage();
 first.document.getElementById('next-page').onclick();
 assert.match(first.document.getElementById('chapter-title').textContent,/续章/);
 const resumed=await mobilePage({storage:first.storage});
 assert.match(resumed.document.getElementById('chapter-title').textContent,/续章/);
 const separate=await mobilePage({storage:first.storage,session:{...manifest,id:'another-session'}});
 assert.match(separate.document.getElementById('chapter-title').textContent,/起章/);
 const expired=await mobilePage({status:410});
 assert.equal(expired.document.getElementById('reader').hidden,true);
 assert.equal(expired.audio.hasAttribute('src'),false);
 assert.match(expired.document.getElementById('session-message').textContent,/已结束|失效/);
 const missing=await mobilePage({hash:'#key=invalid'});
 assert.equal(missing.requests.length,0);
 assert.match(missing.document.getElementById('session-message').textContent,/桌面端/);
});

test('手机优先恢复跨设备进度，保存位置时缺省不发送正文或密钥',async()=>{
 const session={...manifest,sync:true,revision:'book-edition',progress:{page:1,segment:0,time:3}};
 const storage=new Map([['weread-mobile:sample-session:book-edition',JSON.stringify({page:0,segment:0,time:2})]]);
 const signedKey='book1234.'+key;
 const {document:d,audio,requests,Event}=await mobilePage({
  session,storage,hash:'#key='+signedKey,progressStatuses:[200,409]
 });
 assert.match(d.getElementById('chapter-title').textContent,/续章/);
 assert.equal(audio.getAttribute('src'),'/api/stream?key='+signedKey+'&revision=book-edition');
 audio.dispatchEvent(new Event('loadedmetadata'));
 assert.equal(audio.currentTime,21);
 assert.equal(requests.length,1);
 audio.currentTime=22;
 audio.dispatchEvent(new Event('pause'));
 await new Promise(resolve=>setImmediate(resolve));
 const first=requests[1];
 assert.equal(first.url,'/api/progress');
 assert.equal(first.options.headers.Authorization,'Bearer '+signedKey);
 assert.equal(first.options.method,'POST');
 assert.deepEqual(JSON.parse(first.options.body),{page:1,segment:0,time:4,revision:'book-edition'});
 d.getElementById('previous-page').onclick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(d.getElementById('sync-status').textContent,/加载新版/);
 assert.equal(d.getElementById('reload-publication').hidden,false);
 d.getElementById('next-page').onclick();
 assert.equal(requests.filter(item=>item.url==='/api/progress').length,2);
});

test('同一播放进度条覆盖整条流，可拖回前文并更新选中的段落', async () => {
 const {document, audio, Event, plays}=await mobilePage();
 const controls=document.getElementById('audio-controls');
 const toggle=document.getElementById('audio-toggle');
 const seek=document.getElementById('audio-seek');
 assert.equal(audio.hasAttribute('controls'),false);
 assert.equal(controls.hidden,false);
 audio.dispatchEvent(new Event('loadedmetadata'));
 assert.equal(Number(seek.value),13);
 assert.equal(Number(seek.max),24);
 await toggle.onclick();
 audio.dispatchEvent(new Event('play'));
 assert.equal(plays(),1);
 assert.equal(toggle.textContent,'暂停');
 seek.value='7';
 seek.dispatchEvent(new Event('change'));
 assert.equal(audio.currentTime,7);
 assert.equal(document.querySelector('#segments [aria-current="true"]').textContent,'第一段');
 await toggle.onclick();
 audio.dispatchEvent(new Event('pause'));
 assert.equal(toggle.textContent,'播放');
 assert.equal(controls.hidden,false);
});

test('没有连续流的旧版缓存仍可读，并提示重新同步音频', async () => {
 const {document,audio,requests}=await mobilePage({session:{...manifest,stream:null}});
 assert.equal(document.getElementById('reader').hidden,false);
 assert.equal(document.getElementById('audio-controls').hidden,true);
 assert.equal(audio.hasAttribute('src'),false);
 assert.match(document.getElementById('playback-status').textContent,/重新同步/);
 assert.equal(requests.length,1);
});

test('手机首页按口令解锁历史，选择书名后通过会话加载断点',async()=>{
 const book={id:'book-123',title:'<我的书>',chapter:'第三章',listeningAt:100};
 const home=await mobilePage({hash:'',libraryBooks:[book]});
 assert.equal(home.requests[0].url,'/api/library');
 const field=home.document.getElementById('library-passphrase');
 field.value='fixture-password';
 await home.document.getElementById('library-login').onsubmit({preventDefault(){}});
 assert.equal(field.value,'');
 const link=home.document.querySelector('#library-books a');
 assert.equal(link.getAttribute('href'),'/book/book-123');
 assert.match(link.textContent,/<我的书>/);
 const reader=await mobilePage({hash:'',pathname:link.getAttribute('href'),session:{...manifest,sync:true,revision:'edition',progress:{page:0,segment:1,time:4}}});
 assert.equal(reader.requests[0].url,'/api/session?book=book-123');
 assert.equal(reader.requests[0].options.credentials,'same-origin');
 assert.equal(reader.requests[0].options.headers.Authorization,undefined);
 reader.audio.dispatchEvent(new reader.Event('loadedmetadata'));
 assert.equal(reader.audio.currentTime,12);
 assert.equal(reader.audio.getAttribute('src'),'/api/stream?book=book-123&revision=edition');
});

test('手机显示已缓存并自动接收新完成的书页，播放时保持旧流',async()=>{
 const page=structuredClone(manifest.pages[0]);
 page.id='p0';
 page.segments.forEach((item,i)=>{item.id='s'+i;});
 const next={id:'p1',chapter:'续章',segments:[{id:'s0',text:'新完成的一页',ready:true}]};
 let session={...manifest,pages:[page],stream:{duration:18,cues:manifest.stream.cues.slice(0,2)},revision:'older'};
 const h=await mobilePage({session:()=>session});
 const {document:d,audio,Event,polls}=h;
 const wait=()=>new Promise(resolve=>setImmediate(resolve));
 audio.dispatchEvent(new Event('loadedmetadata'));
 assert.match(d.getElementById('mobile-cache-state').textContent,/本页已缓存/);
 audio.paused=false;
 const src=audio.getAttribute('src');
 session={...session,pages:[page,next],stream:manifest.stream,revision:'newer'};
 await polls[0]();
 assert.equal(audio.getAttribute('src'),src);
 assert.match(d.getElementById('mobile-cache-state').textContent,/已缓存 2 页/);
 audio.paused=true;
 audio.dispatchEvent(new Event('pause'));
 await wait();
 assert.notEqual(audio.getAttribute('src'),src);
 assert.match(d.getElementById('page-position').textContent,/\/ 2 页/);
});

function bookSession(id,title,{revision='r1',progress=null}={}){
 const pages=manifest.pages.map((page,p)=>({...page,id:id+'-p'+p,segments:page.segments.map((item,i)=>({...item,id:'s'+i}))}));
 return {...manifest,id,title,pages,sync:true,revision,progress};
}
const settle=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
const bookOf=url=>new URL(url,'https://reader.test').searchParams.get('book');
const shelf=[
 {id:'book-a',title:'甲书',author:'作者甲',syncedChapter:'续章',cachedPages:1,totalPages:2,chapter:'起章',listeningAt:100},
 {id:'book-b',title:'<乙书>',author:'',syncedChapter:'起章',cachedPages:1,totalPages:2,chapter:'起章',listeningAt:null}
];

test('听书页内换书：书架显示作者与同步章节，换书前保存位置，换回后恢复原书位置',async()=>{
 let h;
 const remembered=id=>{
  const sent=h?.requests.filter(item=>item.url==='/api/progress?book='+id).at(-1);
  return sent?{...JSON.parse(sent.options.body),updatedAt:300}:null;
 };
 const pushed=[];
 h=await mobilePage({pathname:'/book/book-a',hash:'',librarySignedIn:true,libraryBooks:shelf,
  session:url=>{const id=bookOf(url);return bookSession(id,id==='book-a'?'甲书':'<乙书>',{progress:remembered(id)});},
  history:{pushState:(state,title,url)=>pushed.push(url)}});
 const {document:d,audio,Event,requests}=h;
 assert.equal(d.getElementById('switch-book').hidden,false);
 audio.dispatchEvent(new Event('loadedmetadata'));
 d.getElementById('next-page').onclick();
 await settle();
 assert.match(d.getElementById('chapter-title').textContent,/续章/);
 audio.paused=false;

 d.getElementById('switch-book').onclick();
 await settle();
 assert.equal(d.getElementById('library').hidden,false);
 assert.equal(d.getElementById('reader').hidden,true);
 assert.equal(d.getElementById('library-close').hidden,false);
 const [first,second]=d.querySelectorAll('#library-books a');
 assert.equal(first.getAttribute('aria-current'),'true');
 assert.match(first.textContent,/正在听/);
 assert.match(first.textContent,/作者甲/);
 assert.match(first.textContent,/已同步至 续章/);
 assert.match(first.textContent,/已缓存 1 \/ 2 页/);
 assert.match(first.textContent,/上次听到 起章/);
 assert.equal(second.hasAttribute('aria-current'),false);
 assert.match(second.textContent,/<乙书>/);
 assert.match(second.textContent,/尚未收听/);
 assert.equal(d.querySelector('#library-books img'),null);

 const playsBefore=h.plays();
 second.onclick({preventDefault(){}});
 await settle();
 assert.deepEqual(pushed,['/book/book-b']);
 assert.equal(d.getElementById('book-title').textContent,'<乙书>');
 assert.equal(d.getElementById('library').hidden,true);
 assert.equal(audio.getAttribute('src'),'/api/stream?book=book-b&revision=r1');
 const savedA=requests.findIndex(item=>item.url==='/api/progress?book=book-a');
 assert.ok(savedA>=0&&savedA<requests.findIndex(item=>item.url==='/api/session?book=book-b'));
 assert.equal(h.plays(),playsBefore+1);

 d.getElementById('switch-book').onclick();
 await settle();
 d.querySelectorAll('#library-books a')[0].onclick({preventDefault(){}});
 await settle();
 assert.deepEqual(pushed,['/book/book-b','/book/book-a']);
 assert.equal(d.getElementById('book-title').textContent,'甲书');
 assert.match(d.getElementById('chapter-title').textContent,/续章/);
});

test('离线换书后再换回，按书保存的本地位置在新版本中仍能恢复',async()=>{
 let revisionA='r1';
 const h=await mobilePage({pathname:'/book/book-a',hash:'',librarySignedIn:true,libraryBooks:shelf,
  progressStatuses:Array(10).fill(0),
  session:url=>{const id=bookOf(url);return bookSession(id,id,{revision:id==='book-a'?revisionA:'r1'});}});
 const {document:d}=h;
 d.getElementById('next-page').onclick();
 await settle();
 assert.match(d.getElementById('sync-status').textContent,/重试/);
 assert.deepEqual(JSON.parse(h.storage.get('weread-mobile-book:book-a')),{pageId:'book-a-p1',segmentId:'s0',time:0});

 d.getElementById('switch-book').onclick();
 await settle();
 d.querySelectorAll('#library-books a')[1].onclick({preventDefault(){}});
 await settle();
 assert.equal(d.getElementById('book-title').textContent,'book-b');
 assert.match(d.getElementById('chapter-title').textContent,/起章/);

 revisionA='r2';
 d.getElementById('switch-book').onclick();
 await settle();
 d.querySelectorAll('#library-books a')[0].onclick({preventDefault(){}});
 await settle();
 assert.equal(d.getElementById('book-title').textContent,'book-a');
 assert.match(d.getElementById('chapter-title').textContent,/续章/);
});

test('书架会话失效时回到口令登录，返回收听保留当前书',async()=>{
 const h=await mobilePage({pathname:'/book/book-a',hash:'',libraryBooks:shelf,session:bookSession('book-a','甲书')});
 const {document:d}=h;
 d.getElementById('switch-book').onclick();
 await settle();
 assert.equal(d.getElementById('library-login').hidden,false);
 assert.equal(d.getElementById('library-heading').textContent,'换书');
 d.getElementById('library-close').onclick();
 assert.equal(d.getElementById('library').hidden,true);
 assert.equal(d.getElementById('reader').hidden,false);
 assert.equal(d.getElementById('switch-book').hidden,false);
});
