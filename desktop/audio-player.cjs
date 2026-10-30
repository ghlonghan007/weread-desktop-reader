'use strict';
const {randomUUID}=require('node:crypto');
class AudioPlayer{
 constructor(send){this.send=send;this.pending=null;this.paused=false;}
 play(audio,{rate=1}={}){
  if(!Buffer.isBuffer(audio)||!audio.length||audio.length>8*1024*1024||!Number.isFinite(rate)||rate<.5||rate>2)return Promise.reject(new Error('音频播放参数无效。'));
  if(this.pending){this.pending.reject(new DOMException('已取消','AbortError'));this.pending=null;}
  const id=randomUUID();
  const mimeType=audio.subarray(0,4).toString()==='RIFF'&&audio.subarray(8,12).toString()==='WAVE'?'audio/wav':'audio/mpeg';
  return new Promise((resolve,reject)=>{this.pending={id,resolve,reject};this.send({type:'play',id,audio,mimeType,rate,paused:this.paused});});
 }
 complete({id,ok}={}){const pending=this.pending;if(!pending||pending.id!==id)return;this.pending=null;ok===true?pending.resolve():pending.reject(new Error('音频播放失败，请重试。'));}
 pause(){this.paused=true;this.send({type:'pause',id:this.pending?.id});}
 resume(){this.paused=false;this.send({type:'resume',id:this.pending?.id});}
 stop(){if(this.pending){const pending=this.pending;this.pending=null;pending.reject(new DOMException('已取消','AbortError'));}this.paused=false;this.send({type:'stop'});}
}
module.exports={AudioPlayer};
