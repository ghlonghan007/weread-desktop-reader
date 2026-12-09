'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {MobileSyncSettings,publishMobileBook,syncOrigin,verifyMobileAutoSync,syncedMobileBookLink}=require('../desktop/mobile-sync-client.cjs');

test('手机同步只允许 HTTPS 和回环测试，保存密钥时绑定服务地址',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-mobile-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'sync.json'),key='not-a-real-key-123456789012345678';
 const secure={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from([...Buffer.from(s)].map(x=>x^42)),decryptString:b=>Buffer.from([...b].map(x=>x^42)).toString()};
 const settings=new MobileSyncSettings({file,secure});
 assert.equal(syncOrigin('https://phone.example/'),'https://phone.example');
 assert.throws(()=>syncOrigin('http://192.168.1.2:8787'),/HTTPS/);
 assert.throws(()=>syncOrigin('https://user:pass@phone.example'),/地址/);
 assert.throws(()=>syncOrigin('https://phone.example/subpath#secret'),/地址/);
 await settings.save('https://phone.example',key);
 assert.equal((await fs.readFile(file,'utf8')).includes(key),false);
 assert.deepEqual(new MobileSyncSettings({file,secure}).public(),{origin:'https://phone.example',hasKey:true});
 assert.throws(()=>settings.resolve('https://other.example',''),/密钥/);
 assert.equal(settings.resolve('https://phone.example','').key,key);
});

test('手机同步按音频摘要去重，所有音频成功后才提交书和续读位置',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weread-mobile-upload-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'fixture.wav'),contents=Buffer.from('fixture audio');
 await fs.writeFile(file,contents);
 const hash=createHash('sha256').update(contents).digest('hex');
 const calls=[],book='a'.repeat(64),key='test-key-12345678901234567890',readerKey=book+'.'+'A'.repeat(43);
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=Buffer.concat(chunks);calls.push([req.method,req.url,req.headers.authorization,body]);
  if(req.method==='HEAD'){res.writeHead(404).end();return;}
  if(req.url.endsWith('/manifest'))res.setHeader('Content-Type','application/json').end(JSON.stringify({ok:true,key:readerKey}));
  else res.writeHead(201).end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;
 const manifest={title:'测试',author:'测试作者',pages:[{id:'p',chapter:'第一章',segments:[{id:'a',text:'甲',ready:true},{id:'b',text:'乙',ready:true},{id:'c',text:'丙',ready:false}]}],start:{page:0,segment:1,time:1.5}};
 const result=await publishMobileBook({origin,key,book,manifest,resolveAudio:()=>({file,ext:'.wav'}),handoff:true});
 assert.equal(result.url,origin+'/#key='+readerKey);
 assert.deepEqual(calls.map(call=>call[0]),['HEAD','PUT','PUT']);
 assert.ok(calls.every(call=>call[2]==='Bearer '+key));
 assert.equal(calls[1][1],'/api/sync/books/'+book+'/audio/'+hash);
 assert.deepEqual(calls[1][3],contents);
 const commit=JSON.parse(calls[2][3]);
 assert.equal(commit.handoff,true);
 assert.equal(commit.author,'测试作者');
 assert.deepEqual(commit.start,manifest.start);
 assert.deepEqual(commit.pages[0].segments.map(item=>item.audioKey),[hash,hash,undefined]);
 assert.equal(JSON.stringify(commit).includes(file),false);
});

test('服务只有单书续读时仍能开启自动同步并获取稳定书籍地址',async()=>{
 const origin='https://phone.example',key='test-key-12345678901234567890',book='a'.repeat(64),reader=book+'.'+'A'.repeat(43);
 const features=await verifyMobileAutoSync({origin,key,fetchImpl:async()=>({ok:true,json:async()=>({autoSync:false})})});
 assert.deepEqual(features,{library:false});
 const link=await syncedMobileBookLink({origin,key,book,fetchImpl:async(url,options)=>{
  assert.equal(url,origin+'/api/sync/books/'+book+'/manifest');
  assert.equal(options.headers.Authorization,'Bearer '+key);
  assert.equal(options.redirect,'error');
  return {ok:true,json:async()=>({ok:true,key:reader})};
 }});
 assert.equal(link,origin+'/#key='+reader);
});
