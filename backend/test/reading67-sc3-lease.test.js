import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchOnce,hasGradingLease,leasedGateway} from '../src/reading-listening67/sc3/shared.mjs';
import {quotaGateway} from '../src/reading-listening67/sc3/quota.mjs';
const field='l6.sc.a.level1',spec={prompt:'fixture',maxOutputTokens:2048};
const payload={prompt:spec.prompt,model_id:'gemini-3.6-flash',thinking_level:'medium',anh_minh_hoa:'',generation_config:{candidate_count:1,response_mime_type:'application/json',max_output_tokens:2048}};
test('transaction retry never repeats ownership check or dispatch',async()=>{
 let checks=0,sends=0;
 const db={async transaction(fn){await fn({});await fn({})}};
 await assert.rejects(dispatchOnce(db,()=>++checks>0,undefined,()=>++sends),/SC3_LEASE/);
 assert.deepEqual([checks,sends],[1,1]);
});
test('early rejection handled through commit and propagated intact',async()=>{
 const err=Error('synthetic failure');
 const db={async transaction(fn){await fn({});await new Promise(resolve=>setImmediate(resolve))}};
 await assert.rejects(dispatchOnce(db,()=>true,undefined,()=>Promise.reject(err)),e=>e===err);
});
test('elapsed time consumes lease including exact boundary',async t=>{
 let now=1000;
 t.mock.method(performance,'now',()=>now);
 for(const remaining_ms of [9,10,11]){
  const db={query:async()=>{now+=10;return {rows:[{course_id:'c',remaining_ms}]}}};
  assert.equal(await hasGradingLease(db,['c'],'job','claim',false,true),remaining_ms>10);
 }
});
test('old token does not match replacement and unlocked query has no trailing clause',async()=>{
 const db={async query(sql,args){
  assert.match(sql,/j\.lease_token=\$4/);
  assert.match(sql,/a\.content_version=\$3$/);
  return {rows:args[3]==='current'?[{course_id:'c'}]:[]};
 }};
 for(const token of ['old','current'])assert.equal(await hasGradingLease(db,['c'],'job',token,true),token==='current');
});
test('replaced token stops capped job before budget is marked sent',async()=>{
 let owner='old',updates=0,sends=0;
 const db={transaction:fn=>fn(db),async query(sql){
  if(sql.startsWith('SELECT *'))return {rows:[{hold:1500,ceiling:9000}]};
  if(sql.startsWith('SELECT COALESCE'))return {rows:[{used:0,uncertain:0}]};
  if(sql.startsWith('UPDATE'))updates++;
  return {rows:[{}]};
 }};
 const io=quotaGateway({db,batch:'fixture',eligible:async x=>x.leaseToken===owner,transport:()=>{sends++}}).forJob('job','old');
 await io.reserve(field,1,spec);owner='current';
 await assert.rejects(io.post(payload,[field,1],new AbortController().signal),/INELIGIBLE/);
 assert.deepEqual([updates,sends],[0,0]);
});
test('unexpected rejection including null becomes unconfirmed',async()=>{
 const db={transaction:fn=>fn(db),query:async()=>({rows:[{course_id:'c',remaining_ms:90000}]})};
 for(const reason of [null,Error('fixture')]){
  const io=leasedGateway(db,['c'],()=>Promise.reject(reason)).forJob('job','claim');
  await io.reserve(field,1,spec);
  await assert.rejects(io.post(payload,[field,1],new AbortController().signal),/SC3_UNCONFIRMED/);
 }
});
