'use strict';
function allowedURL(value){
 if(typeof value!=='string'||value.length>2048)return false;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['weread.qq.com','open.weixin.qq.com'].includes(u.hostname);}catch{return false;}
}
function isBookURL(value){
 if(!allowedURL(value))return false;
 const u=new URL(value);return u.hostname==='weread.qq.com'&&/^\/web\/reader\/[^/]+\/?$/.test(u.pathname);
}
module.exports={allowedURL,isBookURL};
