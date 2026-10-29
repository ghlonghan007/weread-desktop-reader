const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const vm=require('node:vm');const {parseHTML}=require('linkedom');
function setup(){
 const {document,HTMLElement}=parseHTML('<html><body><main class="readerChapterContent">第一句。第二句。</main><button class="readerFooter_button">下一页</button></body></html>');
 HTMLElement.prototype.getClientRects=()=>[{}];
 let panel;const create=document.createElement.bind(document);
 document.createElement=(...args)=>{const el=create(...args);if(args[0]==='div'){const attach=el.attachShadow.bind(el);el.attachShadow=(o)=>panel=attach(o);}return el;};
 let time=0,timers=[];const spoken=[];
 const synth={paused:false,getVoices:()=>[{lang:'zh-CN',name:'本地测试声',localService:true}],addEventListener(){},
  cancel(){},pause(){this.paused=true;},resume(){this.paused=false;},speak(u){spoken.push(u);}};
 const context={document,location:{href:'https://weread.qq.com/web/reader/test'},
  window:{speechSynthesis:synth,addEventListener(){}},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
  MutationObserver:class{observe(){} disconnect(){}},getComputedStyle:()=>({display:'block',visibility:'visible'}),
  Date:{now:()=>time},setTimeout:fn=>{timers.push(fn);return fn;},clearTimeout:fn=>{timers=timers.filter(x=>x!==fn);}};
 vm.createContext(context);
 for(const file of ['core','adapter','probe'])vm.runInContext(fs.readFileSync(`extension/${file}.js`,'utf8'),context);
 // The DOM shim does not implement select value auto-selection.
 Object.defineProperty(panel.getElementById('voice'),'value',{value:'0',writable:true});
 const click=id=>panel.getElementById(id).onclick();
 const start=()=>{click('inspect');panel.getElementById('confirmed').checked=true;click('start');};
 return {panel,context,document,synth,spoken,click,start,tick(){time+=250;const next=timers;timers=[];next.forEach(fn=>fn());}};
}
test('暂停期间 end 后继续，恢复底层语音队列',()=>{
 const h=setup();h.start();h.click('pause');h.spoken[0].onend();h.click('resume');
 assert.equal(h.spoken.length,2);assert.equal(h.synth.paused,false);
});
test('暂停后停止并重新开始，可以播放',()=>{
 const h=setup();h.start();h.click('pause');h.click('stop');h.start();assert.equal(h.synth.paused,false);
});
test('跨章仅 URL 变化而正文尚未更新时不得重读旧文',()=>{
 const h=setup();h.start();h.panel.getElementById('auto').checked=true;
 h.document.querySelector('button').onclick=()=>{h.context.location.href+='new';};
 h.spoken[0].onend();h.spoken[1].onend();
 for(let i=0;i<8;i++)h.tick();assert.equal(h.spoken.length,2);
 h.document.querySelector('main').textContent='新的章节。';
 for(let i=0;i<6;i++)h.tick();assert.equal(h.spoken.length,3);assert.equal(h.spoken[2].text,'新的章节。');
});
test('停止后旧试听事件不覆盖当前状态',()=>{
 const h=setup();h.click('sample');const old=h.spoken[0];h.click('stop');old.onend();
 assert.equal(h.panel.getElementById('status').textContent,'已停止');
});
