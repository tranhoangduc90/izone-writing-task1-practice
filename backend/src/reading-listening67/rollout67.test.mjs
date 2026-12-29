import test from 'node:test';
import assert from 'node:assert/strict';
import {newAttemptGate,matchNewAttempt} from './rollout67.mjs';
const pack={id:'R16'};
const normal={version:'v1',class_id:'1124',assignment_id:'class-a'};
const doc={version:'v1',classroom_course_id:'312',classroom_delivery_id:'delivery-a'};
const rows=[['R16','v1','assignment','1124','class-a'],['R16','v1','classroom','312','delivery-a']];
test('Only the signed-in binding selected for new practice can start support',()=>{
  const enabled=newAttemptGate(JSON.stringify(rows));
  for(const b of [normal,doc]){
    assert.equal(enabled(pack,b),true);
    assert.equal(enabled({id:'R15'},b),false);
    assert.equal(enabled(pack,{...b,version:'v2'}),false);
    assert.equal(enabled(pack,{...doc,...normal}),false);
    assert.equal(newAttemptGate('[]')(pack,b),false);
    for(const k of Object.keys(b)){
      assert.equal(enabled(pack,{...b,[k]:null}),false);
      assert.equal(enabled(pack,{...b,[k]:'other'}),false);
    }
  }
  for(const bad of ['{}','[[1]]','[null]','[["R16","v1","other","1124","class-a"]]'])assert.throws(()=>newAttemptGate(bad));
});
test('Closing new attempts preserves historical reads',()=>{
  const original=process.env.K67_NEW_SCOPES;
  const lib={match:()=>pack};
  try{
    delete process.env.K67_NEW_SCOPES;
    assert.equal(matchNewAttempt(lib,normal),null);
    process.env.K67_NEW_SCOPES=JSON.stringify(rows);
    assert.equal(matchNewAttempt(lib,normal),pack);
    assert.equal(matchNewAttempt(null,normal),null);
    delete process.env.K67_NEW_SCOPES;
    assert.equal(matchNewAttempt(lib,normal),null);
    assert.equal(lib.match(normal,true),pack);
  }finally{
    if(original===undefined)delete process.env.K67_NEW_SCOPES;
    else process.env.K67_NEW_SCOPES=original;
  }
});
test('Reject malformed rollout before any lesson is available',()=>{
  for(const invalid of [{},'abc',null,32]){
    assert.throws(()=>newAttemptGate(JSON.stringify(invalid)),/Invalid K67 rollout/);
    assert.throws(()=>newAttemptGate(JSON.stringify([invalid])),/Invalid K67 target/);
  }
  for(const target of [rows[0].slice(0,4),[...rows[0],'extra'],{length:5},['x','v1','other','123','d']]){
    assert.throws(()=>newAttemptGate(JSON.stringify([rows[0],target])),/Invalid K67 target/);
  }
  for(const value of ['',null,42,0,' 1124','1124 ',['1124'],false]){
    const target=[...rows[0]];target[3]=value;
    assert.throws(()=>newAttemptGate(JSON.stringify([target])),/Invalid K67 target/);
  }
  assert.equal(newAttemptGate('')(pack,normal),false);
  const allow=newAttemptGate(JSON.stringify(rows));
  assert.equal(allow(null,normal),false);
  assert.equal(allow(pack,null),false);
  assert.equal(allow(null,null),false);
  for(const value of [undefined,null,0]){
    const bad=newAttemptGate(JSON.stringify([['R16','v1','assignment',String(value),'class-a']]));
    assert.equal(bad(pack,{...normal,class_id:value}),false);
  }
});
import {homeworkEnabled} from './rollout67.mjs';
test('Check the verified course, delivery and roster before pinning homework',()=>{
  const original=process.env.K67_NEW_SCOPES;
  try{
    const lib={match:b=>b.code==='x'?{id:'LH8'}:null};
    const content={code:'x',version:'v1'};
    const student={courseId:'1124'};
    const doc={courseId:'classroom-123-456',classroomHomework:true};
    const enabled=(p,c='1124',b=content)=>homeworkEnabled(lib,b,p,c);
    delete process.env.K67_NEW_SCOPES;
    assert.equal(enabled(student),false);
    process.env.K67_NEW_SCOPES=JSON.stringify([['LH8','v1','assignment','1124','x'],['LH8','v1','classroom','1124',doc.courseId]]);
    for(const p of [student,doc]){
      assert.equal(enabled(p),true);
      assert.equal(enabled(p,'1125'),false);
      assert.equal(enabled(p,'1124',{...content,version:'v2'}),false);
      assert.equal(enabled(p,'1124',{...content,code:'y'}),false);
      assert.equal(enabled({...p,courseId:'classroom-123-457'}),false);
    }
    assert.equal(enabled({...doc,classroomHomework:false}),false);
    assert.equal(enabled(null),false);
  }finally{
    if(original===undefined)delete process.env.K67_NEW_SCOPES;
    else process.env.K67_NEW_SCOPES=original;
  }
});
test('reject incomplete and malformed delivery identities even when configured',()=>{
 const original=process.env.K67_NEW_SCOPES;
 try{
   for(const courseId of ['xclassroom-10-20','classroom-10-20x','classroom-10-20']){
     process.env.K67_NEW_SCOPES=JSON.stringify([['LH8','v1','classroom','1124',courseId]]);
     const allow=content=>homeworkEnabled({match:()=>({id:'LH8'})},content,{classroomHomework:true,courseId},'1124');
     assert.equal(allow(null),false);
     assert.equal(allow({code:'lesson',version:'v1'}),courseId==='classroom-10-20');
   }
 }finally{
   if(original===undefined)delete process.env.K67_NEW_SCOPES;
   else process.env.K67_NEW_SCOPES=original;
 }
});
