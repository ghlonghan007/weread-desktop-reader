const {test}=require('node:test');const assert=require('node:assert/strict');const {cropRect,recognizePNG}=require('../desktop/ocr-service.cjs');
test('裁剪限定在阅读视图内，坐标取整',()=>{
 assert.deepEqual(cropRect({x:-10,y:5.4,width:100,height:100},{width:200,height:200}),{x:0,y:5,width:90,height:101});
});
test('拒绝非法坐标、负宽、过小视图和非法边界',()=>{
 for(const r of [null,{x:NaN,y:0,width:100,height:100},{x:0,y:0,width:-2,height:100},{x:0,y:0,width:20,height:20}])assert.throws(()=>cropRect(r,{width:200,height:200}));
 assert.throws(()=>cropRect({x:0,y:0,width:100,height:100},{width:NaN,height:200}));
});
test('本机OCR不会接受任意非图片数据对象',async()=>{await assert.rejects(recognizePNG('unused',{path:'/etc/passwd'}),/Invalid image/);});
test('helper缺失返回可控错误',async()=>{await assert.rejects(recognizePNG('/nonexistent/weread-ocr',Buffer.from('invalid')),/OCR/);});
test('缩放后的 CSS 矩形先转换到视图坐标，再按边界裁剪',()=>{
 assert.deepEqual(cropRect({x:100,y:80,width:800,height:600},{width:1000,height:600},.8),{x:80,y:64,width:640,height:480});
 assert.deepEqual(cropRect({x:-20,y:10,width:1200,height:900},{width:800,height:500},.67),{x:0,y:6,width:791,height:494});
 for(const scale of [0,-1,NaN,Infinity,'0.8'])assert.throws(()=>cropRect({x:0,y:0,width:200,height:200},{width:800,height:600},scale));
});
