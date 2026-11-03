'use strict';
const {spawn}=require('node:child_process');
function cropRect(rect,bounds,zoom=1){
 if(typeof zoom!=='number'||!Number.isFinite(zoom)||zoom<.25||zoom>5)throw new Error('Invalid zoom');
 if(!bounds||!['width','height'].every(k=>Number.isFinite(bounds[k])&&bounds[k]>0))throw new Error('Invalid bounds');
 if(!rect||!['x','y','width','height'].every(k=>typeof rect[k]==='number'&&Number.isFinite(rect[k])))throw new Error('Invalid crop');
 const x=Math.max(0,Math.floor(rect.x*zoom)),y=Math.max(0,Math.floor(rect.y*zoom));
 const right=Math.min(bounds.width,Math.ceil((rect.x+rect.width)*zoom)),bottom=Math.min(bounds.height,Math.ceil((rect.y+rect.height)*zoom));
 if(right-x<64||bottom-y<32)throw new Error('Invalid crop');
 return {x,y,width:right-x,height:bottom-y};
}
function recognizePNG(binary,png){
 return new Promise((resolve,reject)=>{
  if(!Buffer.isBuffer(png)||png.length>20_000_000){reject(new Error('Invalid image'));return;}
  const child=spawn(binary,[],{stdio:['pipe','pipe','ignore']});
  let output=[],size=0,done=false;
  const timer=setTimeout(()=>finish(new Error('OCR timed out')),15000);
  function finish(error,result){if(done)return;done=true;clearTimeout(timer);child.kill();error?reject(error):resolve(result);}
  child.on('error',()=>finish(new Error('OCR helper unavailable')));
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size>2_000_000)finish(new Error('OCR response too large'));else output.push(chunk);});
  child.stdin.on('error',()=>finish(new Error('OCR input failed')));
  child.on('close',code=>{
   if(done)return;
   if(code!==0){finish(new Error('OCR failed'));return;}
   try{const data=JSON.parse(Buffer.concat(output).toString('utf8'));if(!Array.isArray(data.lines))throw new Error();finish(null,data.lines);}catch{finish(new Error('Invalid OCR response'));}
  });
  child.stdin.end(png);
 });
}
module.exports={cropRect,recognizePNG};
