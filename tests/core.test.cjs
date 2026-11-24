const {test}=require('node:test');
const assert=require('node:assert/strict');
const {split,Playback}=require('../extension/core.js');
test('分句保留重复正文、标点、尾句和引号',()=>{
 assert.deepEqual(split('你好！你好！“继续。”尾句'),['你好！','你好！','“继续。”','尾句']);
 assert.deepEqual(split('  \n '),[]);
});
test('停止后旧完成事件不能触发翻页',()=>{
 const p=new Playback(); const token=p.start(['一句。']); p.stop();
 assert.equal(p.end(token,0),'ignore');
});
test('每句完成事件只能消费一次',()=>{
 const p=new Playback();const t=p.start(['一。','二。']);
 assert.equal(p.end(t,0),'next');assert.equal(p.end(t,0),'ignore');
 assert.equal(p.end(t,1),'turn');assert.equal(p.end(t,1),'ignore');
});
test('暂停期间完成的最后一句在继续时才请求翻页',()=>{
 const p=new Playback();const t=p.start(['一。']);p.pause();
 assert.equal(p.end(t,0),'hold');assert.equal(p.resume(),'turn');
 assert.equal(p.resume(),'ignore');
});
test('暂停和继续不能丢失未完成句子',()=>{
 const p=new Playback();const t=p.start(['一。','二。']);p.pause();
 assert.equal(p.resume(),'resume');assert.equal(p.end(t,0),'next');
});
test('暂停时完成非末句，继续调度下一句',()=>{
 const p=new Playback();const t=p.start(['一。','二。']);p.pause();
 assert.equal(p.end(t,0),'hold');assert.equal(p.resume(),'next');
});
test('开始新播放后忽略上次回调',()=>{
 const p=new Playback();const t=p.start(['旧。']);const n=p.start(['新。']);
 assert.equal(p.end(t,0),'ignore');assert.equal(p.end(n,0),'turn');
});
test('空正文不能开启播放',()=>{
 assert.throws(()=>new Playback().start([]),/empty/);
});
test('非法暂停、继续和事件无副作用',()=>{
 const p=new Playback();p.pause();assert.equal(p.resume(),'ignore');
 assert.equal(p.end(0,0),'ignore');
});
test('换声音时按正文边界映射分段，重复段落和换行不混淆',()=>{const {mapSegmentIndex}=require('../extension/core.js');assert.equal(mapSegmentIndex(['甲。','甲。','乙。'],['甲。甲。','乙。'],1),0);assert.equal(mapSegmentIndex(['甲。','甲。','乙。'],['甲。甲。','乙。'],2),1);assert.equal(mapSegmentIndex(['甲。','乙。'],['甲。\n乙。'],2),1);assert.equal(mapSegmentIndex(['甲。','乙。'],['甲。丙。'],1),null);assert.equal(mapSegmentIndex(['甲。'],['甲。'],4),null);});

test('同页比较容忍 OCR 标点断行差异，正文汉字、数字和顺序变化不视作命中',()=>{const {samePageText}=require('../extension/core.js');const a='这是用于测试的第一段正文，保留所有文字和数字123。第二段继续讲述同一件事情，请保持原始顺序。';const b=a.replace('，','').replace('。','\n').replace('123','１２３');assert.equal(samePageText(a,b),true);assert.equal(samePageText(a,a.replace('第一','第二')),false);assert.equal(samePageText(a,a.replace('123','124')),false);assert.equal(samePageText('，。',''),false);assert.equal(samePageText('短文。','短文'),false);});

test('同页匹配保留数字之间的标点，1.23与123以及1:2与12不命中',()=>{const {samePageText}=require('../extension/core.js'),prefix='这是一段足够长的正文用于验证重要数字不能因为标点清理而改变含义。数字为';assert.equal(samePageText(prefix+'1.23。',prefix+'123。'),false);assert.equal(samePageText(prefix+'1:2。',prefix+'12。'),false);});
