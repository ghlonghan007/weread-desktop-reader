'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {RollingWindow,AudioCache,cacheKey,splitAudioText}=require('../desktop/audio-cache.cjs');
const identity={book:'book1',text:'当前内容。',model:'doubao',voice:'voice1'};
test('缓存只保存实际音频时长数字，不额外常驻PCM或重复生成',async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-duration-')),cache=new AudioCache({dir});t.after(()=>fs.rm(dir,{recursive:true,force:true}));let calls=0;await cache.ensure(identity,async()=>{calls++;return require('./helpers/audio.cjs').wave(2.5);});assert.equal(cache.entries.get(cacheKey(identity)).duration,2.5);await cache.ensure(identity,async()=>{throw new Error('must reuse');});assert.equal(calls,1);assert.equal(cache.entries.get(cacheKey(identity)).audio,undefined);});
test('首次缓存2–6页，第4页补到10页，重叠页不重复准备',()=>{
 const window=new RollingWindow();assert.deepEqual(window.enter(1),{first:1,last:6});
 assert.deepEqual(window.enter(2),{first:1,last:6});assert.deepEqual(window.enter(3),{first:2,last:6});
 assert.deepEqual(window.enter(4),{first:3,last:10});assert.deepEqual(window.missing([4,5,6]),[7,8,9,10]);
 assert.deepEqual(window.enter(7),{first:6,last:13});
 assert.throws(()=>window.enter(0));
});
test('长句、诗歌、标点和表情分段不丢字，单段不超过600字',()=>{
 const text='标题\n'+'长句'.repeat(700)+'。下一句！🌿'.repeat(20);
 const parts=splitAudioText(text);assert.ok(parts.length>1);assert.ok(parts.every(x=>[...x].length<=600));
 assert.equal(parts.join(''),text.replace(/\s+/gu,''));assert.deepEqual(splitAudioText('   '),[]);
});
test('缓存键含书籍、正文、模型和音色，不使用页码作为唯一依据',()=>{
 assert.equal(cacheKey(identity),cacheKey({...identity}));
 for(const change of [{book:'book2'},{text:'其他正文。'},{voice:'voice2'},{model:'other'}])assert.notEqual(cacheKey(identity),cacheKey({...identity,...change}));
 assert.match(cacheKey(identity),/^[a-f0-9]{64}$/);
});
async function setup(t,options={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-cache-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return {dir,cache:new AudioCache({dir,...options})};
}
test('相同作业并发命中，只合成一次，完成后才发布音频',async(t)=>{
 const {cache,dir}=await setup(t);let calls=0,release;const waiting=new Promise(resolve=>release=resolve);
 const generate=async()=>{calls++;await waiting;return Buffer.from('audio');};
 const a=cache.ensure(identity,generate),b=cache.ensure(identity,generate);
 assert.equal(await cache.has(identity),false);release();assert.equal(await a,await b);assert.equal(calls,1);
 assert.equal(await cache.has(identity),true);assert.deepEqual(await cache.read(identity),Buffer.from('audio'));
 assert.ok((await fs.readdir(dir)).every(name=>name.endsWith('.mp3')&&!name.includes('当前')));
});
test('取消后旧生成结果不得落盘，换书清理不会复活旧文件',async(t)=>{
 const {cache,dir}=await setup(t);let release;const waiting=new Promise(resolve=>release=resolve);
 const pending=cache.ensure(identity,async()=>{await waiting;return Buffer.from('old');});
 await Promise.resolve();await cache.clear();release();await assert.rejects(pending,{name:'AbortError'});assert.deepEqual(await fs.readdir(dir),[]);
});
test('串行合成避免同时常驻多个响应；窗口外清理和磁盘上限有效',async(t)=>{
 const {cache}=await setup(t,{maxBytes:8});let active=0,peak=0;
 const generate=async()=>{active++;peak=Math.max(active,peak);await new Promise(r=>setImmediate(r));active--;return Buffer.from('1234');};
 const second={...identity,text:'第二段'};
 await Promise.all([cache.ensure(identity,generate),cache.ensure(second,generate)]);assert.equal(peak,1);
 await assert.rejects(cache.ensure({...identity,text:'第三段'},generate),/缓存空间/);
 await cache.retain([cacheKey(second)]);assert.equal(await cache.has(identity),false);assert.equal(await cache.has(second),true);
 await cache.ensure({...identity,text:'第三段'},generate);
});
test('生成失败清理在途作业，下次用户重试可重新生成',async(t)=>{
 const {cache}=await setup(t);await assert.rejects(cache.ensure(identity,async()=>{throw new Error('failed');}));
 await cache.ensure(identity,async()=>Buffer.from('new'));assert.equal((await cache.read(identity)).toString(),'new');
});

test('不同引擎的同文音频缓存隔离，低内存分段保留原文且不超过120字符',()=>{
 const {cacheKey,splitAudioText}=require('../desktop/audio-cache.cjs');const identity={book:'book',text:'测试。',model:'same',voice:'same'};assert.notEqual(cacheKey({...identity,engine:'302'}),cacheKey({...identity,engine:'breeze'}));const source='长'.repeat(250)+'。下一句。';const parts=splitAudioText(source,120);assert.equal(parts.join(''),source);assert.ok(parts.every(s=>[...s].length<=120));
});

test('正文跳播优先提升待生成段，不中断当前生成且同一段不重复请求',async t=>{
 const {cache}=await setup(t),order=[];let release,started;
 const gate=new Promise(r=>release=r),ready=new Promise(r=>started=r);
 const ids=['first','second','third'].map(text=>({...identity,text}));
 const jobs=ids.map((id,n)=>cache.ensure(id,async()=>{order.push(id.text);if(n===0){started();await gate;}return Buffer.from('audio');}));
 await ready;cache.prioritize(ids[2]);assert.equal(cache.ensure(ids[2],()=>{throw Error('duplicate');}),jobs[2]);release();await Promise.all(jobs);
 assert.deepEqual(order,['first','third','second']);
});
