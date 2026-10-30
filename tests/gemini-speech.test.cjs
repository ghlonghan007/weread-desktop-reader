'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {synthesize302}=require('../desktop/cloud-speech.cjs');const {AudioPlayer}=require('../desktop/audio-player.cjs');
const config={text:'你好，这是朗读测试。',apiKey:'test-only-key',model:'gemini-3.8-flash-tts',voice:'Kore'};
function wave(){const data=Buffer.alloc(48);data.write('RIFF');data.writeUInt32LE(40,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(24000,24);data.writeUInt32LE(48000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(4,40);return data;}
const json=(data,mimeType='audio/wav',finishReason='STOP')=>new Response(JSON.stringify({candidates:[{finishReason,content:{parts:[{inlineData:{data,mimeType}}]}}]}),{headers:{'content-type':'application/json'}});
test('Gemini使用302专用接口与Kore音色，正文中不拼接朗读指令',async()=>{
 const audio=wave();let request;
 const result=await synthesize302({...config,fetchImpl:async(url,options)=>{request={url,options};return json(audio.toString('base64'));}});
 assert.deepEqual(result,audio);assert.equal(request.url,'https://api.302.ai/google/v1/models/gemini-3.8-flash-tts');
 const body=JSON.parse(request.options.body);assert.equal(body.model,config.model);assert.equal(body.contents[0].parts[0].text,config.text);
 assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,'Kore');assert.deepEqual(body.generationConfig.responseModalities,['AUDIO']);
});
test('旧格式PCM按声明采样率封装WAV，不重复封装已有RIFF',async()=>{
 const result=await synthesize302({...config,fetchImpl:async()=>json(Buffer.from([1,0,2,0]).toString('base64'),'audio/L16;codec=pcm;rate=24000')});
 assert.equal(result.subarray(0,4).toString(),'RIFF');assert.equal(result.readUInt32LE(24),24000);assert.deepEqual(result.subarray(44),Buffer.from([1,0,2,0]));
});
test('仅允许302官方音频CDN，下载不携带API密钥也不跟随重定向',async()=>{
 const requests=[];const result=await synthesize302({...config,fetchImpl:async(url,options)=>{requests.push({url,options});return requests.length===1?json('https://file.302.ai/gpt/tts/test.wav'):new Response(wave(),{headers:{'content-type':'audio/wav'}});}});
 assert.equal(result.subarray(0,4).toString(),'RIFF');assert.equal(requests.length,2);assert.equal(requests[1].options.headers?.Authorization,undefined);assert.equal(requests[1].options.redirect,'error');
 for(const url of ['http://file.302.ai/test.wav','https://evil.example/test.wav','https://file.302.ai:8443/test.wav','https://user:secret@file.302.ai/test.wav','https://127.0.0.1/test.wav']){
  let calls=0;await assert.rejects(synthesize302({...config,fetchImpl:async()=>{calls++;return json(url);}}));assert.equal(calls,1);
 }
});
test('截断、错误JSON、无音频和非法base64不得发布为音频',async()=>{
 for(const response of [json(wave().toString('base64'),'audio/wav','MAX_TOKENS'),new Response('{"error":{"message":"private"}}',{headers:{'content-type':'application/json'}}),json('invalid!'),json(Buffer.from('not audio').toString('base64'))]){
  await assert.rejects(synthesize302({...config,fetchImpl:async()=>response}),error=>!/private/.test(error.message));
 }
});
test('WAV按正确MIME交给播放器，避免用MP3 MIME解码',async()=>{
 const commands=[],player=new AudioPlayer(command=>commands.push(command));const playing=player.play(wave(),{rate:1});
 assert.equal(commands[0].mimeType,'audio/wav');player.complete({id:commands[0].id,ok:true});await playing;
});
