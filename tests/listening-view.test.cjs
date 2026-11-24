'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
test('听书舞台保留书源尺寸，跨页空状态不闪回，停止与离开书页恢复',()=>{
 const {ListeningView}=require('../desktop/listening-view.cjs'),calls=[];
 const view={setVisible:value=>calls.push(value)},stage=new ListeningView({view});
 assert.equal(stage.update({mode:'reader',locked:false,cloud:true}),false);assert.equal(calls.at(-1),true);
 assert.equal(stage.update({mode:'reader',locked:true,cloud:true}),true);assert.equal(calls.at(-1),false);
 assert.equal(stage.update({mode:'reader',locked:true}),true);
 assert.equal(stage.update({mode:'reader',locked:false}),false);assert.equal(calls.at(-1),true);
 stage.update({mode:'home',locked:false});assert.equal(calls.at(-1),false);
 assert.equal(stage.update({mode:'reader',locked:true,cloud:false}),true);assert.equal(calls.at(-1),false);
});
test('朗读中访问受限后保留提示，用户选择处理才显示原网页；初次打开受限页不遮挡网页',()=>{
 const {ListeningView}=require('../desktop/listening-view.cjs'),calls=[],stage=new ListeningView({view:{setVisible:value=>calls.push(value)}});
 assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),false);assert.equal(calls.at(-1),true);
 stage.update({mode:'reader',locked:true,accessBlocked:false});
 assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),true);assert.equal(calls.at(-1),false);
 stage.revealBlockedPage();assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),false);assert.equal(calls.at(-1),true);
 assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),false);
 stage.update({mode:'reader',locked:false,accessBlocked:false});stage.update({mode:'reader',locked:true,accessBlocked:false});assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),true);
 assert.equal(stage.update({mode:'home',locked:false,accessBlocked:true}),false);assert.equal(stage.update({mode:'reader',locked:false,accessBlocked:true}),false);
});
test('顶部浮层打开时暂时隐藏原生书页，关闭后恢复显示',()=>{
 const {ListeningView}=require('../desktop/listening-view.cjs'),calls=[],stage=new ListeningView({view:{setVisible:value=>calls.push(value)}});
 stage.update({mode:'reader',locked:false,overlayOpen:true});assert.equal(calls.at(-1),false);
 stage.update({mode:'official',locked:false,overlayOpen:false});assert.equal(calls.at(-1),true);
 stage.update({mode:'home',locked:false,overlayOpen:false});assert.equal(calls.at(-1),false);
});
