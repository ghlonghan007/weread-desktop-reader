'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {SpeechSession}=require('../desktop/speech-session.cjs');
const {AudioCache,cacheKey}=require('../desktop/audio-cache.cjs');
const url='https://weread.qq.com/web/reader/lyrics-test';
async function setup(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-lyrics-'));
 const player={paused:false,resume(){this.paused=false;},stop(){},interrupt(){},pause(){this.paused=true;}};
 const service=new SpeechSession({cache:new AudioCache({dir}),settings:{public:()=>({engine:'breeze'})},player,synthesize:async()=>Buffer.from('test audio')});
 t.after(async()=>{service.cancel();await service.cache.tail;await fs.rm(dir,{recursive:true,force:true});});
 await service.begin({url,text:'第一段。'+'甲'.repeat(140)+'。第二段。',token:1});
 return {service,player};
}
test('歌词 cue 来自真实合成文本，未知时长保持 null，结束会话清除正文',async t=>{
 const {service}=await setup(t),page=service.session.pages.get(1);
 const lyrics=service.lyrics();assert.equal(lyrics.id,service.timeline().id);
 assert.deepEqual(lyrics.cues.map(c=>c.text),page.identities.map(i=>i.text));
 assert.equal(lyrics.cues[0].start,0);assert.equal(lyrics.cues[1].start,null);
 assert.equal(lyrics.cues[0].duration,null);
 await service.waitForPrefetch();service.cache.entries.get(cacheKey(page.identities[0])).duration=5;
 assert.equal(service.lyrics().cues[1].start,5);
 service.cancel();assert.equal(service.lyrics(),null);
});
test('按段点击可定位未知时长音频，严格验证索引与会话且保留暂停',async t=>{
 const {service,player}=await setup(t),id=service.timeline().id;
 service.session.playback.active=true;player.pause();
 assert.deepEqual(service.seek({url,token:1,id,index:1}),{index:1,offset:0});
 assert.equal(service.timeline().index,1);assert.equal(player.paused,true);
 for(const index of [-1,.5,999,'1',null])assert.throws(()=>service.seekTarget({id,index}));
 assert.throws(()=>service.seekTarget({id:'stale',index:0}));
 assert.throws(()=>service.seekTarget({id,index:0,seconds:0}));
 service.session.navigation={};assert.throws(()=>service.seekTarget({id,index:0}));
});
