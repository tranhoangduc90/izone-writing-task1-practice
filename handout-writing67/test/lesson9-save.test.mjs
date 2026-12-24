import test from 'node:test';
import assert from 'node:assert/strict';
import { lesson9SaveCheck } from '../src/lesson9-save.mjs';
const valid={activity:'lesson9',classRef:'IC10',studentRef:'S1'};
const room={classRef:'IC10',students:[{studentRef:'S2'},{studentRef:'S1'}]};
const fail=(code,status)=>{throw Object.assign(Error(code),{status})};
const probe=(roster,session=valid,owner='writing9-ref')=>lesson9SaveCheck(owner,'ref',async ref=>{
  assert.equal(ref,'ref');return session;
},roster,fail);
test('use source and target only on source entry, keep other products independent',async()=>{
  for(const owner of ['writing9-ref','writing9-homework-ref','writing-guided-ref','other']){
    const visits=[];
    const verify=await probe(async (activity,id)=>{
      assert.equal(id,'IC10');visits.push(activity);return [{classRef:'IC20',students:[]},room];
    },valid,owner);
    assert.deepEqual(visits,owner==='writing9-ref'?['lesson9','lesson8']:owner==='writing9-homework-ref'?['lesson9']:[]);
    if(!visits.length)assert.equal(verify,undefined);
    else {
      assert.equal(verify({...valid}),undefined);
      for(const k of Object.keys(valid))assert.throws(()=>verify({...valid,[k]:'other'}),{message:'WRITING_ENTRY_MISMATCH',status:403});
    }
  }
});
test('confirmed removal differs from unverified roster and invalid session',async()=>{
  const unknown={message:'LESSON9_ROSTER_PENDING',status:503};
  for(const list of [[],null,[room,room],[{...room,students:null}],[{...room,students:[null]}],[{...room,students:[{}]}]])
    await assert.rejects(probe(async()=>list),unknown);
  await assert.rejects(probe(async()=>{throw Error('temporary')}),unknown);
  for(const students of [[],[{studentRef:'S2'}]])
    await assert.rejects(probe(async()=>[{...room,students}]),{message:'LESSON9_ROSTER_REMOVED',status:403});
  await assert.rejects(probe(null,null),{message:'SESSION_NOT_FOUND',status:404});
  for(const key of Object.keys(valid))
    await assert.rejects(probe(null,{...valid,[key]:''}),{message:'WRITING_ENTRY_MISMATCH',status:403});
});
