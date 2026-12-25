import test from 'node:test';
import assert from 'node:assert/strict';
import {courseEnrollment} from '../src/reading-listening67/web-course67-enrollment.js';
const now=Date.now(),studentRef='00000000-0000-4000-8000-000000000001',classCode='IC9876';
const row={id:'83',classCode,ready:true,studentRef,erpId:'42',name:'Test'};
const ticket='t'.repeat(43),code='67-listening-natural-dyes';
const unavailable={code:'COURSE67_SCOPE_UNAVAILABLE',status:503};
function model(members=[row],age=0,verify=true){
 return courseEnrollment({url:'https://fake/',key:'test',clock:()=>now,fetcher:async(url,options)=>{
  if(url==='https://fake/v1/practice/rooms'){
   assert.equal(options.headers['x-k67-context-key'],'test');
   return {ok:true,json:()=>({apiVersion:1,capturedAt:new Date(now-age).toISOString(),members})};
  }
  assert.equal(url,'https://ducizone.ddns.net/homework-writing67-api/api/access/practice-confirm');
  assert.deepEqual(JSON.parse(options.body),{code,ticket,classRef:classCode,studentRef,classId:'83'});
  return {status:verify?200:403,ok:!!verify,json:()=>({verified:verify})};
 }});
}
test('new class, exact account, no personal data in selector, next fetch removes student',async()=>{
 const data=[row],m=model(data);
 assert.deepEqual(await m.classes(),[{id:'83',classCode}]);
 assert.deepEqual(await m.roster('83'),[{studentRef,name:'Test'}]);
 const expected={ownerId:studentRef,courseId:'83',erpId:'42',name:'Test',className:classCode};
 assert.deepEqual(await m.login('83',studentRef,{ticket,code}),expected);
 for(const input of [{studentRef},{identity:{id:'42'},classCode}]){
  assert.deepEqual(await m.resolve(input),{ok:true,status:'unique',identity:{authority:'erp-contact',id:'42'},aliases:[{classId:'83',classCode,studentName:'Test',studentRef}]});
 }
 for(const input of [{studentRef,classCode:'IC0000'},{identity:{id:'43'}},{studentRef:'other'}])assert.equal((await m.resolve(input)).status,'missing');
 data.length=0;
 await assert.rejects(m.member('83',studentRef),{code:'STUDENT_ACCESS_DENIED'});
});
test('deny wrong proof, wrong owner, stale or conflicting roster',async()=>{
 for(const value of [undefined,'','t'.repeat(42),'t'.repeat(44),'?'.repeat(43)])await assert.rejects(model().login('83',studentRef,{ticket:value,code}),{code:'PRACTICE_ACCOUNT_REQUIRED',status:403});
 await assert.rejects(model([row],0,false).login('83',studentRef,{ticket,code}),{code:'PRACTICE_ACCOUNT_REQUIRED',status:403});
 await assert.rejects(model([row],0,1).login('83',studentRef,{ticket,code}),{code:'PRACTICE_IDENTITY_UNAVAILABLE',status:503});
 await assert.rejects(model().member('83','other'),{code:'STUDENT_ACCESS_DENIED',status:403});
 for(const age of [-5001,120001])await assert.rejects(model([row],age).classes(),unavailable);
 for(const age of [-5000,120000])assert.equal((await model([row],age).classes()).length,1);
 for(const patch of [{},{classCode:'IC9601',studentRef:null},{ready:false,studentRef:null},{id:'84'},{erpId:null},{studentRef:studentRef.slice(0,-1)+'2'}])await assert.rejects(model([row,{...row,...patch}]).classes(),unavailable);
 const m=model([{...row,ready:false}]);
 await assert.rejects(m.roster('83'),unavailable);
 assert.equal((await m.resolve({studentRef})).status,'missing');
 assert.deepEqual(await model([{...row,name:null,erpId:null,studentRef:null}]).roster('83'),[]);
});
import {verifyPracticeAccount} from '../src/reading-listening67/web-course67-enrollment.js';
test('reject malformed source or duplicated references across rooms',async()=>{
 const other={...row,id:'102',classCode:'IC9877'};
 for(const data of [[row,other],[row,{...other,classCode,studentRef:null}],...[{id:'1'+'0x'},{id:'x83'},{classCode:'@AB'},{classCode:'AB!'},{name:'   '},{name:null},{erpId:null}].map(x=>[{...row,...x}])])await assert.rejects(model(data).classes(),unavailable);
 assert.equal((await model([{...row,id:'1',name:'  One  '}]).roster('1'))[0].name,'One');
 assert.deepEqual(await model([]).resolve({studentRef}),{ok:true,status:'missing',identity:null,aliases:[]});
 const m=courseEnrollment({url:'https://fake/',key:'test',fetcher:async(u,o)=>{
  assert.equal(o.redirect,'error');
  return {ok:false,json:()=>({apiVersion:1,capturedAt:new Date().toISOString(),members:[row]})};
 }});
 await assert.rejects(m.classes(),unavailable);
 const valid=courseEnrollment({url:'https://fake/',key:'test',fetcher:async(u,o)=>{
  assert.equal(o.redirect,'error');
  return {ok:true,json:()=>({apiVersion:1,capturedAt:new Date().toISOString(),members:[row]})};
 }});
 assert.equal((await valid.classes()).length,1);
});
test('no remote call for invalid tickets, no acceptance on upstream errors',async()=>{
 const fail=(...args)=>{throw Error(JSON.stringify(args));};
 let calls=0;
 for(const bad of [null,'',42,'bad',[ticket]]){
  await assert.rejects(verifyPracticeAccount({ticket:bad},fail,async()=>{calls++}),/PRACTICE_ACCOUNT_REQUIRED.*tải lại.*403/);
 }
 assert.equal(calls,0);
 await verifyPracticeAccount({ticket},fail,async(u,o)=>{
  assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.deepEqual(o.headers,{'Content-Type':'application/json'});
  return {ok:true,json:()=>({verified:true})};
 });
 await assert.rejects(verifyPracticeAccount({ticket},fail,async()=>({ok:false,status:500,json:()=>({verified:true})})),/PRACTICE_IDENTITY_UNAVAILABLE.*thử lại.*503/);
});
