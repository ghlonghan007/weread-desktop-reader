const {test}=require('node:test');const assert=require('node:assert/strict');const {allowedURL,isBookURL}=require('../desktop/policy.cjs');
test('仅允许明确的 HTTPS 官方导航目标',()=>{
 for(const url of ['https://weread.qq.com/','https://open.weixin.qq.com/connect/qrconnect'])assert.equal(allowedURL(url),true);
 for(const url of ['https://weread.qq.com.evil.test/','http://weread.qq.com/','javascript:alert(1)','file:///tmp/a','https://x:secret@weread.qq.com/','https://weread.qq.com:8443/','https://evil.test/','not a url'])assert.equal(allowedURL(url),false);
});
test('只接受本站书页链接，限制输入长度与类型',()=>{
 assert.equal(isBookURL('https://weread.qq.com/web/reader/abc'),true);
 for(const url of ['https://open.weixin.qq.com/web/reader/abc','https://weread.qq.com/','https://weread.qq.com/web/reader/','https://weread.qq.com/web/reader/'+ 'a'.repeat(3000),null,{}])assert.equal(isBookURL(url),false);
});
