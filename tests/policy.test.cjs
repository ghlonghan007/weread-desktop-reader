const {test}=require('node:test');const assert=require('node:assert/strict');const {allowedURL,isBookURL}=require('../desktop/policy.cjs');
test('仅允许明确的 HTTPS 官方导航目标',()=>{
 for(const url of ['https://weread.qq.com/','https://open.weixin.qq.com/connect/qrconnect'])assert.equal(allowedURL(url),true);
 for(const url of ['https://weread.qq.com.evil.test/','http://weread.qq.com/','javascript:alert(1)','file:///tmp/a','https://x:secret@weread.qq.com/','https://weread.qq.com:8443/','https://evil.test/','not a url'])assert.equal(allowedURL(url),false);
});
test('只接受本站书页链接，限制输入长度与类型',()=>{
 assert.equal(isBookURL('https://weread.qq.com/web/reader/abc'),true);
 for(const url of ['https://open.weixin.qq.com/web/reader/abc','https://weread.qq.com/','https://weread.qq.com/web/reader/','https://weread.qq.com/web/reader/'+ 'a'.repeat(3000),null,{}])assert.equal(isBookURL(url),false);
});

test('微信读书同一书的章节链接共享缓存身份，其他书与未知格式仍隔离',()=>{const {bookIdentity}=require('../desktop/policy.cjs');const first='https://weread.qq.com/web/reader/8b9329607186dc198b9bdabkb73329202a0b73ce398cadd',second='https://weread.qq.com/web/reader/8b9329607186dc198b9bdabkfa732c302a4fa7cdfad12d3';assert.equal(bookIdentity(first),bookIdentity(second));assert.notEqual(bookIdentity(first),bookIdentity('https://weread.qq.com/web/reader/18832880717cf0511881c78kd81320003159d81f9c1b08a'));assert.notEqual(bookIdentity('https://weread.qq.com/web/reader/bookA'),bookIdentity('https://weread.qq.com/web/reader/bookB'));assert.throws(()=>bookIdentity('https://example.com'));});
