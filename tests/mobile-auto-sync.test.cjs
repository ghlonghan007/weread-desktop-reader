'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MobileAutoSync } = require('../desktop/mobile-auto-sync.cjs');
const { bookIdentity } = require('../desktop/policy.cjs');

test('后台同步首次枚举缓存，跳过未变化书籍，失败后重试，停用时中止上传', async () => {
  const url = 'https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a';
  const book = bookIdentity(url);
  const config = { engine: 'breeze', model: 'fixture', voice: 'test' };
  const page = { book, url, chapter: '测试章', title: '测试书', rawText: '已有测试正文。', text: '已有测试正文。' };
  const store = { pages: [page], entries: new Map(), catalog: () => null, getAudioMeta: () => null };
  const calls = [];
  let reject = false;
  let hold = false;
  let uploadStarted;
  const worker = new MobileAutoSync({
    store, getVoices: () => [config], getAuthor: id => id === book ? ' 测试作者 ' : '', delay: 360000,
    publish: async ({ manifest, sourceFingerprint, signal }) => {
      calls.push({ manifest, sourceFingerprint });
      if (reject) throw new Error('network');
      if (hold) return new Promise(resolve => {
        uploadStarted();
        signal.addEventListener('abort', resolve, { once: true });
      });
    }
  });
  const connection = { origin: 'https://books.example', key: 'test-key-12345678901234567890' };
  worker.configure(connection);
  await worker.flush();
  await worker.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].manifest.pages.length, 1);
  assert.equal(calls[0].manifest.author, '测试作者');
  store.pages.push({ ...page, text: '新增测试正文。', rawText: '新增测试正文。' });
  reject = true;
  await worker.flush();
  assert.equal(worker.status().failed, 1);
  reject = false;
  await worker.flush();
  assert.equal(worker.status().failed, 0);
  assert.equal(calls.at(-1).manifest.pages.length, 2);
  assert.notEqual(calls.at(-1).sourceFingerprint, calls[0].sourceFingerprint);
  store.pages.push({ ...page, text: '第三页。', rawText: '第三页。' });
  hold = true;
  const started = new Promise(resolve => { uploadStarted = resolve; });
  const running = worker.flush();
  await started;
  worker.configure(null);
  await running;
  assert.equal(worker.status().running, false);
  assert.equal(worker.status().enabled, false);
  worker.dispose();
});

test('已落盘整页触发立即同步，上传中再次落盘会紧接着同步',async()=>{
 const url='https://weread.qq.com/web/reader/test',book=bookIdentity(url);
 const pages=[];
 const store={pages,catalog:()=>null,getAudioMeta:()=>null};
 const manifests=[];
 let finishFirst;
 const controller=new MobileAutoSync({
  store,getVoices:()=>[],delay:600000,
  publish:async({manifest})=>{
   manifests.push(manifest);
   if(manifests.length===1)await new Promise(resolve=>{finishFirst=resolve;});
  }
 });
 const wait=async condition=>{
  const until=Date.now()+1000;
  while(!condition()&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(condition());
 };
 try{
  controller.configure({origin:'https://book.example',key:'fixture'});
  await controller.flush();
  const add=text=>pages.push({book,url,title:'测试书',chapter:'一',text,rawText:text});
  add('缓存完的第一页。');
  controller.schedule();
  controller.pageCached();
  await wait(()=>typeof finishFirst==='function');
  add('缓存完的第二页。');
  controller.pageCached();
  finishFirst();
  await wait(()=>manifests.length===2);
  assert.deepEqual(manifests.map(value=>value.pages.length),[1,2]);
 }finally{finishFirst?.();controller.dispose();}
});
