(function(root){
 'use strict';
 const controls=/^(上一页|下一页|上一章|下一章|登录|扫码登录|微信扫码登录|书架|我的书架|目录)$/u;
 function valid(line){
  if(!line||typeof line.text!=='string'||!line.text.trim())return false;
  if(!['x','y','width','height'].every(key=>typeof line[key]==='number'&&Number.isFinite(line[key])))return false;
  return line.x>=0&&line.y>=0&&line.width>0&&line.height>0&&line.x+line.width<=1.000001&&line.y+line.height<=1.000001;
 }
 function control(line){
  const label=line.text.normalize('NFKC');
  if(controls.test(label)||/^[<‹«〈❮←>›»〉❯→\s]*(上一页|下一页|上一章|下一章)[<‹«〈❮←>›»〉❯→\s]*$/u.test(label))return true;
  if(/^第?\s*\d+\s*页(?:\s*[\/／]\s*(?:共\s*)?\d+\s*页?)?$/u.test(line.text))return true;
  // Bare numbers and fractions are meaningful in body text, so remove only at page edges.
  return (line.y+line.height<=.12||line.y>=.92)&&/^\d+(?:\s*[\/／]\s*\d+)?$/u.test(line.text);
 }
 const topDown=(a,b)=>(b.y+b.height)-(a.y+a.height)||a.x-b.x||a.order-b.order;
 const sorted=lines=>[...lines].sort(topDown);
 function columns(lines){
  const edges=[...new Set(lines.flatMap(line=>[line.x,line.x+line.width]))].sort((a,b)=>a-b);
  const splits=[.5,...edges.slice(1).map((edge,i)=>(edges[i]+edge)/2)].filter(x=>x>=.25&&x<=.75);
  let best=null;
  for(const split of splits){
   const left=lines.filter(line=>line.x+line.width<=split-.005);
   const right=lines.filter(line=>line.x>=split+.005);
   if(!left.length||!right.length)continue;
   if((left.length<2||right.length<2)&&lines.length>3)continue;
   const gutter=Math.min(...right.map(line=>line.x))-Math.max(...left.map(line=>line.x+line.width));
   if(gutter<.035)continue;
   const low=group=>Math.min(...group.map(line=>line.y));
   const high=group=>Math.max(...group.map(line=>line.y+line.height));
   const overlap=Math.min(high(left),high(right))-Math.max(low(left),low(right));
   if(overlap<=.005)continue;
   const score=left.length+right.length+gutter*.01-Math.abs(split-.5)*.001;
   if(!best||score>best.score)best={left,right,spans:lines.filter(line=>!left.includes(line)&&!right.includes(line)),score};
  }
  return best;
 }
 function withoutRunningCaption(lines,chapter){
  const normalize=text=>typeof text==='string'?text.normalize('NFKC').replace(/\s/gu,''):'';
  const title=normalize(chapter);if(!title||title.length>200)return lines;
  return lines.filter(caption=>{
   const label=normalize(caption.text),similar=label===title||(title.length>=4&&label.length===title.length&&[...title].filter((char,i)=>char!==label[i]).length===1);
   if(caption.y<.65||!similar)return true;
   const larger=sorted(lines.filter(line=>line!==caption&&line.y+line.height<=caption.y&&line.height>=caption.height*1.4&&Math.abs(line.x-caption.x)<.35));
   for(let i=0;i<larger.length;i++){
    let joined='';for(let j=i;j<Math.min(i+3,larger.length);j++){joined+=normalize(larger[j].text);if(joined===title)return false;if(!title.startsWith(joined))break;}
   }
   return true;
  });
 }
 function reflow(input,{chapter}={}){
  if(!Array.isArray(input))return '';
  const lines=withoutRunningCaption(input.filter(valid).map((line,order)=>({...line,text:line.text.trim(),order})).filter(line=>!control(line)),chapter);
  const layout=columns(lines);
  if(!layout)return sorted(lines).map(line=>line.text).join('\n');
  const output=[];let left=layout.left,right=layout.right;
  const emit=(a,b)=>{output.push(...sorted(a),...sorted(b));};
  // Full-width or gutter-crossing titles split the page into vertical bands.
  // Read each band's left column to its end before beginning its right column.
  for(const span of sorted(layout.spans)){
   const middle=span.y+span.height/2;
   emit(left.filter(line=>line.y+line.height/2>middle),right.filter(line=>line.y+line.height/2>middle));
   left=left.filter(line=>line.y+line.height/2<=middle);right=right.filter(line=>line.y+line.height/2<=middle);
   output.push(span);
  }
  emit(left,right);
  return output.map(line=>line.text).join('\n');
 }
 function hasBody(text,{chapter}={}){
  if(typeof text!=='string'||!text.trim())return false;
  const normalize=value=>value.normalize('NFKC').replace(/\s/gu,''),value=normalize(text),title=typeof chapter==='string'?normalize(chapter):'';
  if(/^第[零〇一二三四五六七八九十百千万两0-9]+[章节回卷部篇集]$/u.test(value))return false;
  return !title||value!==title&&text.split('\n').filter(line=>line.trim()).some(line=>normalize(line)!==title);
 }
 const api={reflow,hasBody};if(typeof module!=='undefined')module.exports=api;else root.WeReadOCRLayout=api;
})(globalThis);
