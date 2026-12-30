import test from 'node:test';
import assert from 'node:assert/strict';
import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';
import {createValidationStore} from '../src/reading-listening67/web-validation-store.js';
class Failure extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
for(const phase of ['initial','repair','review','replay'])test('hold on incompatible route '+phase,async()=>{
 let saved,calls=0;
 function reject(){throw new Failure('GRADER_PROVIDER_CHANGED',503);}
 const run=createReading67ValidationRunner({version:'v',WebGradingError:Failure,decode:reject,supplementalJson:reject,callProvider:async()=>{calls++;return {};}});
 const prepared={prompt:{prompt:'synthetic'},graded:{semantic_targets:[],stability_decision_profile:{}}};
 const options={onCheckpoint:x=>{saved=x;},validationState:{phase:phase==='replay'?'initial':phase,version:'v',round:0,issues:[]}};
 if(phase==='replay')options.replayResponse={};
 await assert.rejects(run(prepared,options),{code:'AI_VALIDATION_NEEDS_REVIEW'});
 assert.equal(saved.phase,'needs_review');
 await assert.rejects(run(prepared,{validationState:saved}),{code:'AI_VALIDATION_NEEDS_REVIEW'});
 assert.equal(calls,phase==='replay'?0:1);
});
test('recover only one stored initial for this job under its lease',async()=>{
 const state={phase:'repair',lastRepairError:{message:'GRADER_PROVIDER_CHANGED'},issues:[{targetId:null}]};
 for(const rows of [[],[{response:null}],[{response:{}},{response:{}}],[{response:{ok:true}}]]){
  let owner=false;
  const tx={query:async(q,args)=>{
   assert.ok(owner);assert.deepEqual(args,['job']);
   if(q.includes('SELECT state'))return {rows:[{state}]};
   if(!q.includes("phase='initial'"))return {rows:[]};
   assert.match(q,/job_id=\$1.*status='applied'/);return {rows};
  }};
  const store=createValidationStore({db:{transaction:f=>f(tx)},assertOwner:async()=>{owner=true;}});
  const result=await store.load({jobId:'job'});
  if(rows.length===1&&rows[0].response)assert.equal(result.received,rows[0]);
  else assert.ok(result.unfinished);
 }
});
test('malformed recovered content clears the obsolete provider error without a new call', async()=>{
 let saved;
 const run=createReading67ValidationRunner({version:'v',WebGradingError:Failure,
   decode:()=>{throw new Failure('AI_RESPONSE_INVALID',503);},callProvider:()=>assert.fail('unexpected call')});
 const prepared={prompt:{prompt:'synthetic'},graded:{semantic_targets:[],stability_decision_profile:{}}};
 await assert.rejects(run(prepared,{
   onCheckpoint:x=>{saved=x;},recoveredRound:{call_id:'first',phase:'initial',response:{}},
   validationState:{phase:'repair',version:'v',round:3,issues:[{targetId:null}],lastRepairError:{message:'GRADER_PROVIDER_CHANGED'}}
 }),{code:'AI_REPAIR_PENDING'});
 assert.equal(saved.lastRepairError,undefined);
 assert.equal(saved.issues[0].code,'AI_RESPONSE_INVALID');
});
