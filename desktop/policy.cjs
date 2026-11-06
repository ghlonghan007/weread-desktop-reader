'use strict';
function allowedURL(value){
 if(typeof value!=='string'||value.length>2048)return false;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['weread.qq.com','open.weixin.qq.com'].includes(u.hostname);}catch{return false;}
}
function isBookURL(value){
 if(!allowedURL(value))return false;
 const u=new URL(value);return u.hostname==='weread.qq.com'&&/^\/web\/reader\/[^/]+\/?$/.test(u.pathname);
}
function bookIdentity(value){if(!isBookURL(value))throw new Error('书籍链接无效。');const pathname=new URL(value).pathname.replace(/\/$/,'');const part=pathname.slice('/web/reader/'.length),match=part.match(/^([a-z0-9]{23,24})k[a-f0-9]+$/i);return match?'/web/reader/'+match[1].toLowerCase():pathname;}
module.exports={allowedURL,isBookURL,bookIdentity};
