'use strict';
const validDuration=value=>Number.isFinite(value)&&value>0&&value<=3600;
async function audioDuration(data){
 if(!Buffer.isBuffer(data)||data.length<12||data.length>8*1024*1024)return null;
 const wave=data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WAVE',mp3=data.subarray(0,3).toString()==='ID3'||(data[0]===0xff&&(data[1]&0xe0)===0xe0);
 if(!wave&&!mp3)return null;
 try{const {parseBuffer}=await import('music-metadata'),result=await parseBuffer(data,{mimeType:wave?'audio/wav':'audio/mpeg',size:data.length},{duration:true,skipCovers:true});return validDuration(result.format.duration)?result.format.duration:null;}catch{return null;}
}
function pageTime(durations,index=0,time=0){
 const known=durations.map(value=>validDuration(value)?value:null);let available=0;
 for(const duration of known){if(duration===null)break;available+=duration;}
 const before=known.slice(0,index),elapsed=before.every(validDuration)?before.reduce((a,b)=>a+b,0)+Math.max(0,Math.min(Number.isFinite(time)?time:0,known[index]||3600)):null;
 return {duration:known.length&&known.every(validDuration)?known.reduce((a,b)=>a+b,0):null,elapsed,available,ready:known.filter(validDuration).length,count:known.length};
}
function locateTime(durations,seconds){
 const {available}=pageTime(durations);if(!Number.isFinite(seconds)||seconds<0||seconds>available||available<=0)throw new Error('该位置的音频尚未缓存或时间无效。');
 let remaining=seconds;
 for(let index=0;index<durations.length;index++){const duration=durations[index];if(!validDuration(duration))break;if(remaining<duration||seconds===available&&remaining<=duration)return {index,offset:Math.min(remaining,Math.max(0,duration-.05))};remaining-=duration;}
 throw new Error('该位置的音频尚未缓存。');
}
module.exports={audioDuration,pageTime,locateTime,validDuration};
