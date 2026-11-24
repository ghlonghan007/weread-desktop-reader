'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');
const {SpeechSession}=require('../desktop/speech-session.cjs');const {AudioCache}=require('../desktop/audio-cache.cjs');
const url='https://weread.qq.com/web/reader/testbook';
async function setup(t,{synthesize,readAhead}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-session-test-'));
 const calls=[],played=[],statuses=[];let notifyPlaying;const ready=new Promise(resolve=>notifyPlaying=resolve);
 const player={paused:false,pause(){this.paused=true;},resume(){this.paused=false;},setRate(rate){this.rate=rate;},stop(){this.finish?.();this.finish=null;},play(data,options){this.options=options;played.push(data.toString());notifyPlaying();return new Promise(resolve=>this.finish=resolve);}};
 const service=new SpeechSession({cache:new AudioCache({dir}),settings:{public:()=>({engine:'302',hasKey:true,model:'doubao',voice:'test'}),getKey:()=> 'key'},player,status:s=>statuses.push(s),synthesize:synthesize|| (async request=>{calls.push(request.text);return Buffer.from(request.text);}),readAhead});
 t.after(async()=>{service.cancel();await service.cache.tail;await fs.rm(dir,{force:true,recursive:true});});return {service,player,calls,played,statuses,ready};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('本页时间轴跨缓存段定位保留暂停、不重合成，旧进度和旧页拖动被拒绝',async t=>{
 const {AudioPlayer}=require('../desktop/audio-player.cjs'),{wave}=require('./helpers/audio.cjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-seek-')),sent=[],updates=[];let calls=0,service;const player=new AudioPlayer(c=>sent.push(c),p=>service.audioProgress(p));service=new SpeechSession({cache:new AudioCache({dir}),settings:{public:()=>({engine:'breeze'})},player,onTimeline:p=>updates.push(p),synthesize:async()=>{calls++;return wave(10);}});t.after(async()=>{service.cancel();await service.cache.tail;await fs.rm(dir,{recursive:true,force:true});});
 await service.begin({url,text:'甲'.repeat(600)+'。乙。',token:5});await service.waitForPrefetch();const timeline=service.timeline(),count=service.session.pages.get(1).identities.length;assert.equal(timeline.duration,count*10);assert.equal(timeline.elapsed,0);const playing=service.speak({url,token:5,index:0});const rejected=assert.rejects(playing,{name:'AbortError'});while(!sent.some(c=>c.type==='play'))await settle();const old=sent.at(-1).id;player.report({id:old,time:3,duration:10});assert.equal(service.timeline().elapsed,3);service.pause();const generated=calls,target=service.seek({url,token:5,id:timeline.id,seconds:12});assert.equal(target.index,1);assert.equal(target.offset,2);await rejected;const second=service.speak({url,token:5,index:target.index,offset:target.offset});while(sent.at(-1).type!=='play')await settle();assert.equal(sent.at(-1).paused,true);assert.equal(sent.at(-1).offset,2);player.report({id:old,time:8,duration:10});assert.equal(service.timeline().elapsed,12);player.report({id:sent.at(-1).id,time:4,duration:10,paused:true});assert.equal(service.timeline().elapsed,14);player.complete({id:sent.at(-1).id,ok:true});await second;assert.equal(calls,generated);assert.ok(updates.length>0);await service.begin({url,text:'下一页。',token:6,continuous:true});assert.notEqual(service.timeline().id,timeline.id);assert.equal(service.timeline().elapsed,0);assert.throws(()=>service.seek({url,token:6,id:timeline.id,seconds:2}));service.cancel();assert.equal(service.timeline(),null);
});
test('合成完成不等于播完，实际播放器结束后才返回',async(t)=>{
 const h=await setup(t);await h.service.begin({url,text:'第一页。',token:1});let done=false;
 const playing=h.service.speak({url,token:1,index:0,rate:1}).then(()=>done=true);await h.ready;
 assert.equal(done,false);assert.deepEqual(h.played,['第一页。']);h.player.finish();await playing;assert.equal(done,true);
});
test('只听缓存时从磁盘播放，翻页后遇到缺段也不合成或另起预取',async t=>{
 const {PersistentAudioStore}=require('../desktop/book-cache.cjs'),{wave}=require('./helpers/audio.cjs');
 const {bookIdentity}=require('../desktop/policy.cjs'),{splitAudioText}=require('../desktop/audio-cache.cjs');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-cached-only-'));
 t.after(()=>fs.rm(dir,{force:true,recursive:true}));
 const store=new PersistentAudioStore({dir,getCapBytes:()=>10*1024*1024});
 let scans=0;
 const h=await setup(t,{readAhead:async function*(){scans++;}});
 h.service.cache.persistentStore=store;
 const first='缓存任务已经生成的第一页。',next='甲'.repeat(600)+'。后半段还在排队。';
 const audio=wave(1),identity={book:bookIdentity(url),engine:'302',model:'doubao',voice:'test'};
 for(const text of [first,next]){
  await store.savePage({url,text,rawText:text});
  await store.writeAudio({...identity,text:splitAudioText(text)[0]},audio);
 }
 h.player.play=async data=>{h.played.push(data);};
 await h.service.begin({url,text:first,token:1,cachedOnly:true});
 await h.service.speak({url,token:1,index:0});
 await h.service.begin({url,text:next,token:2,continuous:true});
 await h.service.speak({url,token:2,index:0});
 await assert.rejects(h.service.speak({url,token:2,index:1}),/缓存/);
 await h.service.waitForPrefetch();
 assert.deepEqual(h.played,[audio,audio]);
 assert.deepEqual(h.calls,[]);
 assert.equal(scans,0);
});
test('播放时依次准备2–6页，第4页仅新增7–10页，已合成页不重复付费',async(t)=>{
 const reads=[];
 const readAhead=async function*({page,last}){reads.push([page,last]);for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};};
 const h=await setup(t,{readAhead});await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();
 for(let n=2;n<=4;n++){await h.service.begin({url,text:`第${n}页。`,token:n,continuous:true});await h.service.waitForPrefetch();}
 assert.equal(h.calls.length,10);assert.equal(new Set(h.calls).size,10);assert.deepEqual(reads,[[1,6],[6,10]]);
});
test('暂停发生在合成期间，音频就绪仍保持暂停',async(t)=>{
 let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('sample')))});
 await h.service.begin({url,text:'测试。',token:1});const playing=h.service.speak({url,token:1,index:0,rate:1});await settle();h.service.pause();release();
 await h.ready;assert.equal(h.player.paused,true);h.service.resume();assert.equal(h.player.paused,false);h.player.finish();await playing;
});
test('合成期间暂停并调整倍速，生成完成仍保持暂停且使用新倍速',async t=>{let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('sample')))});await h.service.begin({url,text:'测试。',token:1});const playing=h.service.speak({url,token:1,index:0,rate:1});await settle();h.service.pause();h.service.setRate(1.6);release();await h.ready;assert.equal(h.player.paused,true);assert.equal(h.player.options.rate,1.6);h.player.finish();await playing;});
test('停止后旧生成结果不能播放；错误页token、越界段号和任意URL被拒绝',async(t)=>{
 let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('old')))});
 await h.service.begin({url,text:'测试。',token:1});const playing=h.service.speak({url,token:1,index:0,rate:1});const rejected=assert.rejects(playing);await settle();h.service.cancel();release();await rejected;
 assert.deepEqual(h.played,[]);
 for(const request of [{url,token:2,index:0},{url,token:1,index:99},{url:'https://example.com',token:1,index:0}])await assert.rejects(h.service.speak(request));
 await assert.rejects(h.service.begin({url:'https://example.com',text:'bad',token:2}));
});
test('预取遇到权限边界只停止预取，当前页仍可播放',async(t)=>{
 const h=await setup(t,{readAhead:async function*(){throw new Error('需要登录或阅读权限');}});
 await h.service.begin({url,text:'当前页。',token:1});await h.service.waitForPrefetch();
 assert.ok(h.statuses.some(s=>s.includes('预取')));const playing=h.service.speak({url,token:1,index:0,rate:1});await h.ready;h.player.finish();await playing;
 assert.deepEqual(h.played,['当前页。']);
});
test('格式化正文用于音频，后台锚点使用原始文字并保留后页原文',async t=>{
 const anchors=[],h=await setup(t,{readAhead:async function*(request){anchors.push(request.text);yield {number:2,url,text:'第二页整理正文。',rawText:'第二页\n原始正文。'};}});
 await h.service.begin({url,text:'第一页整理正文。',rawText:'第一页\n原始正文。',token:1});await h.service.waitForPrefetch();assert.equal(anchors[0],'第一页\n原始正文。');assert.equal(h.service.session.pages.get(2).rawText,'第二页\n原始正文。');assert.ok(h.calls.includes('第二页整理正文。'));
 await assert.rejects(h.service.begin({url,text:'有效。',rawText:'文'.repeat(50001),token:2}));
});

test('Breeze 走统一缓存播放，120字符分段，不读取或传输302密钥',async t=>{
 const h=await setup(t);const config={engine:'breeze',hasKey:false,model:'gemini-3.8-flash-tts',voice:'Kore'};h.service.settings={public:()=>config,getKey(){throw new Error('local must not read cloud key');}};const calls=[];h.service.synthesize=async r=>{calls.push(r);return Buffer.from(r.text);};await h.service.begin({url,text:'本'.repeat(250)+'。',token:9});await h.service.waitForPrefetch();assert.equal(h.service.session.pages.get(1).identities.length,3);assert.ok(calls.every(r=>r.engine==='breeze'&&[...r.text].length<=120&&r.apiKey===undefined));assert.equal(config.model,'gemini-3.8-flash-tts');assert.notEqual(calls[0].model,config.model);
});

test('连续翻页复用预取排版与音频，标点差异不重新合成；第4页从已知第6页补至10页',async t=>{const source=n=>`第${n}页包含相同位置的正文，这段文字需要保持足够长度以验证标点变化，数字顺序不能改变。`;const reads=[],h=await setup(t,{readAhead:async function*({page,last}){reads.push([page,last]);for(let n=page+1;n<=last;n++)yield {number:n,url,text:source(n)+'\n',rawText:source(n)};}});await h.service.begin({url,text:source(1),token:1});await h.service.waitForPrefetch();assert.equal(typeof h.service.peekNext,'function');const found=h.service.peekNext({url,text:source(2).replaceAll('，','')});assert.equal(found.matched,true);assert.equal(found.text,source(2)+'\n');for(let n=2;n<=4;n++){await h.service.begin({url,text:'此文本不应该替换已验证的后台排版',rawText:source(n).replaceAll('，',''),token:n,continuous:true});await h.service.waitForPrefetch();assert.equal(h.service.session.pages.get(n).text,source(n)+'\n');}assert.equal(h.calls.length,10);assert.deepEqual(reads,[[1,6],[6,10]]);});
test('预缓冲等待完整6页，可立即播放跳过等待；停止取消等候且进度只报告真实完成',async t=>{let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('audio'))),readAhead:async function*({page,last}){for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};}});assert.equal(typeof h.service.waitBuffer,'function');await h.service.begin({url,text:'第一页。',token:10,prebuffer:true});let ready=false;const waiting=h.service.waitBuffer({url,token:10}).then(()=>ready=true);await settle();assert.equal(ready,false);assert.equal(h.service.progress().readyPages.length,0);h.service.playNow({url,token:10});await waiting;assert.equal(ready,true);h.service.cancel();release();await h.service.cache.tail;assert.deepEqual(h.service.progress().readyPages,[]);});

test('首段生成失败不会在开始播放时隐式重复请求',async t=>{let count=0;const h=await setup(t,{synthesize:async()=>{count++;throw new Error('明确失败');}});await h.service.begin({url,text:'当前页。',token:7});await h.service.cache.tail;await assert.rejects(h.service.speak({url,token:7,index:0}));assert.equal(count,1);});

test('停止后重新开始补齐已有正文但尚未生成的后页音频',async t=>{let block=true,release;const h=await setup(t,{synthesize:async r=>{if(block)return new Promise(resolve=>release=()=>resolve(Buffer.from(r.text)));return Buffer.from(r.text);},readAhead:async function*({page,last}){for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};}});await h.service.begin({url,text:'第1页。',token:1});while(h.service.session.pages.size<6||!release)await settle();h.service.cancel();block=false;release();await h.service.cache.tail;await h.service.begin({url,text:'第1页。',token:2,prebuffer:true});await h.service.waitBuffer({url,token:2});assert.deepEqual(h.service.progress().readyPages,[1,2,3,4,5,6]);});

test('预缓冲等待可以取消，不发布旧音频；已预排版仅在相同配置与书籍内复用',async t=>{let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('audio')))});await h.service.begin({url,text:'当前页。',token:3,prebuffer:true});const stopped=assert.rejects(h.service.waitBuffer({url,token:3}),e=>e.name==='AbortError');await settle();h.service.cancel();await stopped;release();await h.service.cache.tail;assert.equal(h.service.cachedPage({url,text:'当前页。'}).matched,true);assert.equal(h.service.cachedPage({url:'https://weread.qq.com/web/reader/other',text:'当前页。'}).matched,false);h.service.cancel({forget:true});assert.equal(h.service.cachedPage({url,text:'当前页。'}).matched,false);});

test('计划中的同书整页导航保留接续授权，异书和停止清理授权；进度记录真实窗口',async t=>{const h=await setup(t);await h.service.begin({url,text:'第一页。',token:5});assert.equal(typeof h.service.authorizeNavigation,'function');h.service.authorizeNavigation({url,token:5,auto:true,prebuffer:true});assert.equal(h.service.continuationFor(url).auto,true);assert.equal(h.service.continuationFor('https://weread.qq.com/web/reader/other'),null);assert.deepEqual(h.service.progress().windowHistory,[{page:1,last:6}]);h.service.cancel();assert.equal(h.service.continuationFor(url),null);});

test('前台超过尚未定位完成的后台锚点时取消旧扫描，从当前可见页继续补缓存',async t=>{let staleSignal;const reads=[],h=await setup(t,{readAhead:async function*({page,last,signal}){reads.push([page,last]);if(page===6){staleSignal=signal;await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));throw new DOMException('已取消','AbortError');}for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};}});await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();for(let n=2;n<=7;n++){await h.service.begin({url,text:`第${n}页。`,token:n,continuous:true});await settle();}assert.equal(staleSignal.aborted,true);await h.service.waitForPrefetch();assert.deepEqual(reads,[[1,6],[6,10],[7,13]]);assert.equal(h.service.progress().readyPages.includes(10),true);});

test('手动翻到已缓存页后立即开播，不为补齐更远一页再次阻塞',async t=>{const h=await setup(t,{readAhead:async function*({page,last}){for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};}});await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();h.service.cancel();const next=await h.service.begin({url,text:'第2页。',token:2,prebuffer:true});assert.equal(next.buffering,false);assert.equal(next.text,'第2页。');const playing=h.service.speak({url,token:2,index:0});await h.ready;assert.equal(h.played[0],'第2页。');h.player.finish();await playing;});

test('Breeze所选声音进入合成与缓存身份，换预设不复用旧页音频',async t=>{const h=await setup(t),{getVoice}=require('../desktop/breeze-voices.cjs');let selected=getVoice('night-f');h.service.settings.public=()=>({engine:'breeze'});h.service.breezeVoice=()=>selected;await h.service.begin({url,text:'当前页。',token:1});await h.service.waitForPrefetch();assert.equal(h.service.session.config.voice,selected.cacheVoice);assert.equal(h.service.session.pages.get(1).identities[0].voice,selected.cacheVoice);selected=getVoice('steady-m');await h.service.begin({url,text:'当前页。',token:2,continuous:true});await h.service.waitForPrefetch();assert.equal(h.calls.length,2);assert.equal(h.service.session.config.voice,selected.cacheVoice);});

test('缓存进度区分已读取正文和实际已完成音频段',async t=>{const h=await setup(t,{readAhead:async function*(){yield {number:2,url,text:'第二页。'};}});await h.service.begin({url,text:'第一页。',token:1});await h.service.waitForPrefetch();const p=h.service.progress();assert.equal(p.readySegments,2);assert.equal(p.totalSegments,2);assert.deepEqual(p.knownPageNumbers,[1,2]);assert.deepEqual(p.readyPages,[1,2]);assert.equal(p.pageId,h.service.timeline().id);h.service.cancel();assert.deepEqual(h.service.progress().knownPageNumbers,[]);assert.equal(h.service.progress().pageId,null);});
test('停止后明确报告保留的真实音频段供再次点击直接朗读',async t=>{const h=await setup(t);await h.service.begin({url,text:'有缓存的本页。',token:1});await h.service.waitForPrefetch();h.service.cancel();assert.equal(h.service.progress().retainedSegments,1);});

test('后续音频失败后由用户重试，只重做缺失音频并恢复扫描',async t=>{
 const attempts=[];let fail=true;
 const h=await setup(t,{synthesize:async request=>{attempts.push(request.text);if(request.text==='第2页。'&&fail)throw new Error('服务暂不可用');return Buffer.from(request.text);},readAhead:async function*({page,last}){for(let n=page+1;n<=last;n++)yield {number:n,url,text:`第${n}页。`};}});
 await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();assert.equal(h.service.progress().blocked,true);
 const id=h.service.timeline().id;await assert.rejects(h.service.retryAhead('stale'),/状态已变化/);const before=attempts.filter(text=>text==='第1页。').length;fail=false;await h.service.retryAhead(id);await h.service.waitForPrefetch();
 assert.equal(h.service.progress().blocked,false);assert.deepEqual(h.service.progress().readyPages,[1,2,3,4,5,6]);assert.equal(attempts.filter(text=>text==='第1页。').length,before);assert.equal(attempts.filter(text=>text==='第2页。').length,2);
});

test('后续缓存重试仍失败时保留错误且不隐式重复请求',async t=>{
 let count=0;const h=await setup(t,{synthesize:async request=>{if(request.text==='第2页。'){count++;throw new Error('服务暂不可用');}return Buffer.from(request.text);},readAhead:async function*(){yield {number:2,url,text:'第2页。'};}});
 await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();await assert.rejects(h.service.retryAhead(h.service.timeline().id),/后续音频生成已停止/);assert.equal(h.service.progress().blocked,true);assert.equal(count,2);
});

test('后续页读取失败后可手动恢复扫描且不会重新生成已有音频',async t=>{
 let broken=true,reads=0;const h=await setup(t,{readAhead:async function*(){reads++;if(broken)throw new Error('页面读取失败');yield {number:2,url,text:'第2页。'};}});
 await h.service.begin({url,text:'第1页。',token:1});await h.service.waitForPrefetch();assert.equal(h.service.progress().blocked,true);broken=false;await h.service.retryAhead(h.service.timeline().id);await h.service.waitForPrefetch();assert.equal(reads,2);assert.deepEqual(h.calls,['第1页。','第2页。']);assert.equal(h.service.progress().blocked,false);
});

test('当前音频未就绪时发布真实准备状态，暂停和完成后正确更新',async t=>{let release;const h=await setup(t,{synthesize:()=>new Promise(resolve=>release=()=>resolve(Buffer.from('sample')))});await h.service.begin({url,text:'测试正文。',token:11});const playing=h.service.speak({url,token:11,index:0});await settle();assert.equal(h.service.timeline().preparing,true);h.service.pause();assert.equal(h.service.timeline().paused,true);assert.equal(h.service.timeline().preparing,true);release();await h.ready;assert.equal(h.service.timeline().preparing,false);assert.equal(h.player.paused,true);h.player.finish();await playing;});
test('当前音频生成失败后清除准备状态，停止后不发布旧状态',async t=>{let reject;const h=await setup(t,{synthesize:()=>new Promise((_resolve,fail)=>reject=fail)});await h.service.begin({url,text:'失败测试。',token:12});const playing=h.service.speak({url,token:12,index:0});const failed=assert.rejects(playing,/生成失败/);await settle();assert.equal(h.service.timeline().preparing,true);reject(new Error('生成失败'));await failed;assert.equal(h.service.timeline().preparing,false);h.service.cancel();assert.equal(h.service.timeline(),null);});

test('预读按连续可播放时长补齐，缓冲足够时暂缓后续合成',async t=>{
 const {wave}=require('./helpers/audio.cjs');
 const generated=[];
 const h=await setup(t,{
  synthesize:async ({text})=>{generated.push(text);return wave(35);},
  readAhead:async function*(){for(let number=2;number<=4;number++)yield {number,url,text:'后续第'+number+'页。'};}
 });
 await h.service.begin({url,text:'当前第一页。',token:1});
 await h.service.waitForPrefetch();
 assert.deepEqual(generated,['当前第一页。','后续第2页。']);
 const playing=h.service.speak({url,token:1,index:0,rate:1});
 await h.ready;
 h.service.audioProgress({meta:h.player.options.meta,time:15,duration:35});
 await h.service.waitForPrefetch();
 assert.deepEqual(generated,['当前第一页。','后续第2页。','后续第3页。']);
 h.player.finish();
 await playing;
});
