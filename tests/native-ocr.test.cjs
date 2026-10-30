const {test}=require('node:test');const assert=require('node:assert/strict');const {execFileSync}=require('node:child_process');const {recognizePNG}=require('../desktop/ocr-service.cjs');const {reflow}=require('../extension/ocr-layout.js');const path=require('node:path');
test('本机Vision可识别合成的中文双列图片',{skip:process.platform!=='darwin'},async()=>{
 const png=execFileSync('/usr/bin/swift',['native/ocr-fixture.swift'],{maxBuffer:4_000_000});
 const lines=await recognizePNG(path.resolve('work/native/weread-ocr'),png);
 const text=reflow(lines);assert.match(text,/文字识别测试/);assert.ok(text.indexOf('左栏第二行')<text.indexOf('右栏第一行'));
});
