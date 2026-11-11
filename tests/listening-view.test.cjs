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
 stage.update({mode:'reader',locked:true,cloud:false});assert.equal(calls.at(-1),true);
});
