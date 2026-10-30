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
