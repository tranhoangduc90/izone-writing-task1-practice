import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createBudget,reserve,dispatchPart,reserveRound} from '../src/reading-listening67/web-dispatch-budget.mjs';
const submission={id:randomUUID(),owner_id:randomUUID(),course_id:'23',content_version:'v1',assignment_code:'green',input_hash:'a'.repeat(64),grader_hash:'b'.repeat(64)};
function intent(part='normal',revisionHash) {
  return {part,validationVersion:'v1',promptHash:'c'.repeat(64),callId:randomUUID(),
    phase:part==='judge'?'repair':'review',revisionHash};
}
function rig(){
  let budget=createBudget(submission,'v1');
  const log=[];
  function send(e=intent()){
    budget=reserve(budget,submission,log,e);
    log.push({call_id:e.callId,status:'applied',prompt_hash:e.promptHash,metadata:{...e}});
    return e;
  }
  return {send,log,get budget(){return budget;}};
}
test('normal never borrows from later stages, including 137 missed signals',()=>{
  const r=rig();
  for(let i=0;i<8;i++)r.send();
  for(let i=0;i<137;i++)assert.throws(()=>r.send(),/normal_limit/);
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  r.send(intent('judge'));
  assert.throws(()=>r.send(intent('judge')),/adjudication_closed/);
  r.send(intent('verify'));
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  r.send(intent('human','a'.repeat(64)));
  assert.throws(()=>r.send(intent('human','a'.repeat(64))),/revision_closed/);
  r.send(intent('human','b'.repeat(64)));
  for (const part of ['normal','judge','verify','human']) assert.throws(()=>r.send(intent(part,'c'.repeat(64))),/total_limit/);
  assert.equal(r.log.length,12);
});
test('early adjudication cannot reopen unused normal slots or repeat after a technical failure',()=>{
  const r=rig();
  r.send();r.send(intent('judge'));r.log.at(-1).status='failed';
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  assert.throws(()=>r.send(),/normal_limit/);
  assert.throws(()=>r.send(intent('judge')),/adjudication_closed/);
  assert.throws(()=>r.send(intent('human')),/revision_closed/);
  assert.throws(()=>r.send(intent('other')),/unknown_budget_part/);
});
test('all submission pins and validation version are checked after reload',()=>{
  const r=rig(),first=r.send();
  assert.throws(()=>r.send(first),/duplicate_dispatch/);
  for(const key of Object.keys(submission))assert.throws(()=>reserve(r.budget,{...submission,[key]:'other'},r.log,intent()),/ledger_mismatch/);
  assert.throws(()=>r.send({...intent(),validationVersion:'v2'}),/ledger_mismatch/);
  for(const status of ['unknown','calling','received',null]){
    r.log[0].status=status;
    assert.throws(()=>r.send(),/receipt_pending/);
  }
  r.log[0].status='applied';
  r.log[0].metadata.part='human';
  assert.throws(()=>r.send(),/ledger_mismatch/);
  r.log.length=0;
  assert.throws(()=>r.send(),/ledger_mismatch/);
});
test('replacing the job cannot mint a new allowance',async()=>{
  const r=rig();
  for(let i=0;i<8;i++) r.send();
  const state={version:'v1',roundPolicy:{bounded:true},phase:'review'};
  const tx={query:async sql=>sql.includes('FOR UPDATE OF a')?{rows:[{...submission,state,dispatch_budget:r.budget}]}:{rows:r.log}};
  const job={attemptId:submission.id,ownerId:submission.owner_id,graderHash:submission.grader_hash,inputHash:submission.input_hash,jobId:randomUUID()};
  await assert.rejects(reserveRound(tx,job,intent()),/normal_limit/);
  await assert.rejects(reserveRound(tx,{...job,jobId:randomUUID()},intent()),/normal_limit/);
  await assert.rejects(reserveRound(tx,{...job,ownerId:'other'},intent()),/submission_mismatch/);
  await assert.rejects(reserveRound(tx,job,intent('judge')),/phase_mismatch/);
  state.phase='needs_review';
  await assert.rejects(reserveRound(tx,job,intent()),/policy_mismatch/);
  assert.equal(dispatchPart({comparison:{}}),'judge');
  assert.equal(dispatchPart({comparisonReview:'E2'}),'verify');
  assert.equal(dispatchPart({humanRevision:'draft'}),'human');
});
test('early comparison, two revisions and strict phases even below the total cap',()=>{
  const r=rig();
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  assert.throws(()=>r.send({...intent('judge'),phase:'review'}),/adjudication_closed/);
  r.send();r.send();r.send(intent('judge'));
  assert.throws(()=>r.send({...intent('verify'),phase:'repair'}),/verification_closed/);
  r.log.at(-1).status='failed';
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  r.log.at(-1).status='applied';
  r.budget.slots[0].part='judge';r.log[0].metadata.part='judge';
  assert.throws(()=>r.send(intent('verify')),/verification_closed/);
  r.budget.slots[0].part='normal';r.log[0].metadata.part='normal';
  r.send(intent('verify'));
  const sha='a'.repeat(64);
  for(const invalid of ['z'+sha,sha+'z',sha.slice(1),undefined]){
    assert.throws(()=>r.send(intent('human',invalid)),/revision_closed/);
  }
  assert.throws(()=>r.send({...intent('human',sha),phase:'repair'}),/revision_closed/);
  r.send(intent('human',sha));
  r.send(intent('human','b'.repeat(64)));
  assert.throws(()=>r.send(intent('human','c'.repeat(64))),/revision_closed/);
  assert.equal(r.log.length,6);
});
