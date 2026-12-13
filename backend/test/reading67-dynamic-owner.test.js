import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createReading67OwnerSource} from '../src/reading-listening67/web-owner-source.js';

function setup(){
 const pairs=[{classId:'9067991',courseId:'111222'},{classId:'9067992',courseId:'222333'}];
 const learners=pairs.map(({classId},i)=>({erp_course_class_id:classId,public_id:randomUUID(),erp_student_contact_id:String(i),status:'approved'}));
 const calls=[],logs=[],state={};
 const context={classScope:{classes:async()=>pairs,allowed:async()=>new Set(pairs.map(p=>p.classId))},
  snapshot:async({fresh})=>({students:learners,memberships:learners.map(r=>({...r,source_state:fresh&&state.lost?'inactive':'active'}))})};
 const source=createReading67OwnerSource({context,allowedClassIds:[],url:'https://example.invalid',key:'fixture',
  log:event=>logs.push(event),fetcher:async url=>{
   const params=new URL(url).searchParams,classId=params.get('classId'),studentRef=params.get('studentRef');
   calls.push(classId);
   if(classId!==pairs[0].classId)return new Response('',{status:503});
   const payload={apiVersion:1,classId,studentRef,courseId:pairs[0].courseId,googleUserId:state.changed&&calls.length===2?'another':'target'};
   return Response.json({...payload,capturedAt:new Date().toISOString(),sourceRevision:createHash('sha256').update(JSON.stringify(payload)).digest('hex')});
  }});
 return {state,pairs,calls,logs,run:()=>source.resolveClassroom({courseId:'111222',googleUserId:'target'})};
}
test('approved new pair isolates faults on other courses and rechecks the selected member',async()=>{
 const f=setup();assert.equal((await f.run()).classId,'9067991');assert.deepEqual(f.calls,['9067991','9067991']);
 assert.equal(f.logs[0].candidates,1);assert.equal(f.logs[0].classes,1);
 assert.doesNotMatch(JSON.stringify(f.logs),/target|9067991|111222|studentRef/);
});
test('revoke, change of owner and ambiguous pair fail closed',async()=>{
 for(const kind of ['lost','changed','duplicate']){
  const f=setup();f.state[kind]=true;if(kind==='duplicate') f.pairs[1].courseId='111222';
  await assert.rejects(f.run(),e=>e.code===(kind==='lost'?'STUDENT_ACCESS_DENIED':'OWNER_MISMATCH'));
  assert.equal(f.logs[0].status,'blocked');
  if(kind==='duplicate')assert.equal(f.calls.length,0);
 }
});
