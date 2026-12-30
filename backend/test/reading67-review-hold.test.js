import {providerMismatch} from '../src/reading-listening67/web-provider-contract.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';

const row=target_id=>({target_id,unit_audit:[],relation_status:'not_applicable',economy_status:'not_applicable',
  critical_failure:null,primary_issue_unit_id:null,proposed_error_code:null,why_student_wrong:''});
const a=row('a'),b=row('b');
const envelope=(results=[a,b])=>({schema_version:'v',lesson_id:'test',prompt_version:'p',oracle_version:'o',results});
const vote=(id,fields=[])=>({target_id:id,scope:'audit',accepted:!fields.length,fields,problems:fields.length?['synthetic problem']:[]});
const oracle={core_units:[],secondary_required_units:[],optional_units:[],required_relation:{applicable:false},economy_applicable:false,critical_failures:[]};
const targets=[a,b].map(({target_id})=>({target_id,student_response:'sample'}));
const profile={ai_schema_version:'v',lesson_id:'test',prompt_version:'p',oracle_version:'o',error_codes:[],structured_oracles:{a:oracle,b:oracle}};
class Failure extends Error{constructor(code,status,details){super(code);Object.assign(this,{code,status,details});}}
function fixture(responses){
  const checkpoints=[],calls=[];
  const run=createReading67ValidationRunner({version:'test',WebGradingError:Failure,
    chooseIssue:()=>({verdict:'correct'}),decode:x=>x,supplementalJson:x=>x,normalizeSpace:x=>x.trim(),
    callProvider:async()=>{calls.push(1);return responses.shift();}});
  const prepared={prompt:{prompt:'fixture'},gate:{parsed:{targets}},graded:{semantic_targets:targets,stability_decision_profile:profile}};
  const last=()=>checkpoints.at(-1);
  const step=(extra={})=>run(prepared,{validationState:last(),onCheckpoint:s=>checkpoints.push(structuredClone(s)),...extra});
  const pending=()=>assert.rejects(step(),{code:'AI_REPAIR_PENDING'});
  const hold=async(extra)=>{
    await assert.rejects(step(extra),{code:'AI_VALIDATION_NEEDS_REVIEW',status:409});
    assert.equal(last().phase,'needs_review');
    const before=calls.length;
    await assert.rejects(step(),{code:'AI_VALIDATION_NEEDS_REVIEW',status:409});
    assert.equal(calls.length,before);
  };
  return {calls,last,step,pending,hold};
}
for(const reverse of [false,true])test('duplicate initial rows preserved, reverse='+reverse,async()=>{
  const rows=[a,b,{...b,why_student_wrong:'different'}];
  if(reverse)rows.reverse();
  const f=fixture([envelope(rows)]);
  await f.hold();
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.last().aiValue.results,rows);
  assert.equal(f.last().issues[0].code,'AI_TARGET_DUPLICATE');
  assert.equal(f.last().issues[0].targetId,'b');
});
for(const entry of ['replay','saved','recovered'])test('duplicate '+entry+' makes no new call',async()=>{
  const f=fixture([]),value=envelope([a,b,b]);
  await f.hold(entry==='saved'?{validationState:{version:'test',phase:'repair',issues:[],aiValue:value}}:
    entry==='recovered'?{recoveredRound:{phase:'initial',call_id:'old',response:value}}:{replayResponse:value});
  assert.equal(f.calls.length,0);
});
test('review duplicate stops immediately',async()=>{
  const f=fixture([envelope(),{results:[vote('a'),vote('a')]}]);
  await f.pending();await f.hold();
  assert.equal(f.calls.length,2);
});
for(const [label,fields,patch] of [
  ['empty',['result'],{results:[]}],['same',['result'],{results:[b]}],
  ['same field',['relation_status'],{results:[{target_id:'b',relation_status:b.relation_status}]}],
  ['unchanged feedback',['why_student_wrong'],{results:[{target_id:'b',why_student_wrong:'   '}]}],
  ['same next step',['next_step'],{results:[]}],
  ['other field only',['result','next_step'],{results:[{...b,why_student_wrong:'replacement'}]}],
  ['invalid format',['result'],{}],['duplicate repair',['result'],{results:[b,b]}]
])test('hold '+label+' and keep approved row',async()=>{
  const f=fixture([envelope(),{results:[vote('a'),vote('b',fields)]},patch]);
  await f.pending();await f.pending();
  const before=f.last();
  assert.ok(before.approved.a);
  await f.hold();
  assert.deepEqual(f.last().approved,before.approved);
  assert.deepEqual(f.last().aiValue,before.aiValue);
  assert.deepEqual(f.last().itemProgress,{checkedItems:1,totalItems:2});
  assert.equal(f.calls.length,3);
});
test('changed result requires fresh review of b only',async()=>{
  const f=fixture([envelope(),{results:[vote('a'),vote('b',['result'])]},
    {results:[{...b,why_student_wrong:'replacement'}]},{results:[vote('b')]}]);
  await f.pending();await f.pending();await f.pending();
  assert.equal(f.last().phase,'review');
  const done=await f.step();
  assert.equal(done.verifiedValue.results.length,2);
  assert.equal(f.calls.length,4);
});

import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {duplicateTarget,rejectionUnchanged} from '../src/reading-listening67/web-validation-runner.js';
import {fieldDispute} from '../src/reading-listening67/web-field-dispute.mjs';
import {checkedItems} from '../src/reading-listening67/web-checked-items.js';

// Run the same finish implementation with a synthetic contract, without loading lesson snapshots.
function legacy(responses,kind){
  const source=readFileSync(new URL('../src/reading-listening67/web-headings-grader.js',import.meta.url),'utf8');
  const body=source.slice(source.indexOf(' const fields='),source.indexOf(' return {pins,config,profile,parseWeb'));
  const calls=[],states=[];
  const ctx=vm.createContext({fieldDispute,providerMismatch,duplicateTarget,rejectionUnchanged,checkedItems,
    reading67AnswerFingerprint:()=>1,sha256:()=>1,randomUUID:()=>String(calls.length),VERSION:'v',
    digest:JSON.stringify,clone:structuredClone,decode:x=>{if(x?.providerError)throw new Failure("GRADER_PROVIDER_CHANGED",503);return x;},WebGradingError:Failure,fail:(code,status)=>{throw new Failure(code,status);},
    call:async()=>{calls.push(1);return responses.shift();},config:{ai_schema_version:'v',lesson_id:'t',grading_contract_version:'g',semantic_error_codes:['ERR']},
    pins:{sha256:'test'},contract:{kind},profile:{expected_target_ids:['a','b']},
    h:{cleanFeedback:x=>x,normalizeSpace:x=>x.trim(),mergeValidateCompose:()=>({target_results:[]})}});
  const finish=vm.runInContext(body+'\nfinish',ctx);
  const step=()=>finish({eligible:true,prompt:{prompt:'test'},operationId:'test',graded:{semantic_targets:targets},gate:{parsed:{targets}}},
    {validationState:states.at(-1),onCheckpoint:s=>states.push(structuredClone(s))});
  return {step,states,calls};
}
for(const kind of ['headings','sentence_completion']){
  const good=target_id=>({target_id,verdict:'correct',error_code:null,feedback:null,next_step:null});
  const base={schema_version:'v',lesson_id:'t',grading_contract_version:'g',results:[good('a'),good('b')]};
  const reject={results:[vote('a'),vote('b',['feedback'])]};
  for(const [label,responses] of [
    ['duplicate',[{...base,results:[...base.results,good('b')]}]],
    ['review duplicate',[base,{results:[vote('b'),vote('b')]}]],
    ['empty',[base,reject,{results:[]}]],
    ['unchanged',[base,reject,{results:[{target_id:'b',feedback:null}]}]],
    ['invalid',[base,reject,{results:[{target_id:'b',verdict:'partial'}]}]],
    ['duplicate repair',[base,reject,{results:[good('b'),good('b')]}]]
  ])test(kind+' '+label,async()=>{
    const n=responses.length,f=legacy(responses,kind);
    for(let i=1;i<n;i++)await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
    assert.equal(f.states.at(-1).phase,'needs_review');
    if(n===3)assert.equal(f.states.at(-1).itemProgress.checkedItems,1);
    if(label.includes('duplicate'))assert.equal(f.states.at(-1).issues.at(-1).code,'AI_TARGET_DUPLICATE');
    if(n===1)assert.deepEqual(f.states.at(-1).originalResponse.results.length,3);
    await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
    assert.equal(f.calls.length,n);
  });

  test(kind+' changed feedback continues to review',async()=>{
    const b={target_id:'b',verdict:'partial',error_code:'ERR',feedback:'Ban đầu chưa nêu đủ ý.',next_step:'Lần sau, em hãy viết câu trả lời rõ hơn.'};
    const f=legacy([{...base,results:[good('a'),b]},reject,
      {results:[{target_id:'b',feedback:'Em chưa giải thích ý ở cuối đoạn.'}]},{results:[vote('b')]}],kind);
    for(let i=0;i<3;i++)await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal(f.states.at(-1).phase,'review');
    assert.equal((await f.step()).audit.validation.phase,'complete');
    assert.equal(f.calls.length,4);
  });
  test(kind+' missing target still allows structural repair',async()=>{
    const f=legacy([{...base,results:[good('a')]},{results:[]},{results:[good('b')]}],kind);
    for(let i=0;i<3;i++)await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal(f.states.at(-1).phase,'review');
  });
  test(kind+' persisted duplicate does not schedule a repair',async()=>{
    const f=legacy([base],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    const saved=f.states.at(-1);
    saved.value.results.push(good('b'));
    await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
    assert.equal(f.calls.length,1);
    assert.deepEqual(f.states.at(-1).issues,[{targetId:'b',fields:['*'],code:'AI_TARGET_DUPLICATE',message:'Ô xuất hiện nhiều lần.'}]);
  });
  test(kind+' old review without issue code stops when unchanged',async()=>{
    const f=legacy([base,reject,{results:[]}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    delete f.states.at(-1).issues[0].code;
    await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
  });

  test(kind+' invalid review stays review',async()=>{
    const f=legacy([base,{results:[]}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal(f.states.at(-1).phase,'review');
    assert.equal(f.states.at(-1).lastRepairError.message,'AI_REVIEW_INVALID');
  });
  test(kind+' tagged rejection remains binding with a structural issue',async()=>{
    const f=legacy([base,reject,{results:[]}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    const old=f.states.at(-1);
    old.value.results[1].verdict='invalid';
    old.issues.push({targetId:'b',fields:['verdict'],message:'structural'});
    await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
  });
  test(kind+' structural repair requires a strict envelope',async()=>{
    const f=legacy([{...base,results:[good('a')]},{results:[good('b')],'':true}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    const state=f.states.at(-1);
    assert.equal(state.lastRepairError.message,'AI_REPAIR_SCHEMA_INVALID');
    assert.equal(state.value.results.length,1);
  });
  test(kind+' changed next step gets reviewed',async()=>{
    const b={target_id:'b',verdict:'partial',error_code:'ERR',feedback:'Ban đầu chưa nêu đủ ý.',next_step:'Lần sau, em hãy viết câu trả lời rõ hơn.'};
    const f=legacy([{...base,results:[good('a'),b]},{results:[vote('a'),vote('b',['next_step'])]},
      {results:[{target_id:'b',next_step:'Lần sau, em hãy dẫn thêm ý ở đoạn cuối.'}]}],kind);
    for(let i=0;i<3;i++)await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal(f.states.at(-1).phase,'review');
  });
  test(kind+' review with historical diagnostic is not a failed repair',async()=>{
    const f=legacy([base,{results:[]}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    const saved=f.states.at(-1);
    assert.equal(saved.phase,'review');
    saved.issues=[{targetId:'b',code:'AI_CONTENT_REJECTED',fields:['feedback']}];
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal(f.states.at(-1).phase,'review');
    assert.equal(f.states.at(-1).lastRepairError.message,'AI_REVIEW_INVALID');
  });
  test(kind+' approved',async()=>{
    const f=legacy([base,{results:[vote('a'),vote('b')]}],kind);
    await assert.rejects(f.step(),{code:'AI_REPAIR_PENDING'});
    assert.equal((await f.step()).audit.validation.phase,'complete');
  });
}

test('duplicate issue retains earlier diagnostics and error details',async()=>{
  const f=fixture([envelope(),{results:[vote('a'),vote('b',['result'])]},{results:[b,b]}]);
  await f.pending();await f.pending();
  const original=f.last().issues;
  await assert.rejects(f.step(),error=>{
    assert.equal(error.code,'AI_VALIDATION_NEEDS_REVIEW');
    assert.deepEqual(error.details.issues,[...original,{targetId:'b',field:'target_id',scope:'audit',code:'AI_TARGET_DUPLICATE',message:'Ô xuất hiện nhiều lần.'}]);
    return true;
  });
  assert.deepEqual(f.last().issues.slice(0,-1),original);
});
test('ordinary malformed repair remains repairable',async()=>{
  const f=fixture([envelope([a]),{}]);
  await f.pending();await f.pending();
  assert.equal(f.last().phase,'repair');
  assert.equal(f.last().lastRepairError.code,'AI_REPAIR_SCHEMA_INVALID');
});
test('a mixed rejection with malformed repair cannot be retried',async()=>{
  const f=fixture([envelope(),{results:[vote('a'),vote('b',['result'])]},{}]);
  await f.pending();await f.pending();
  f.last().issues.push({targetId:'b',field:'next_step',scope:'feedback',code:'AI_NEXT_STEP_INVALID'});
  await f.hold();
});
test('missing or non-string rows are not duplicate target IDs',()=>{
  assert.equal(duplicateTarget({results:[null,{},null,{target_id:1},{target_id:1},{target_id:''},{target_id:''}]}),null);
});
test('review compares rejected fields without incidental whitespace or order',()=>{
  const before={...b,why_student_wrong:'  first    second ',unit_audit:[{unit_id:'x',status:'absent'},{unit_id:'y',status:'present'}]};
  const after={...before,why_student_wrong:'first second',unit_audit:before.unit_audit.slice().reverse()};
  const same=(field,next=after,step='new',code='AI_CONTENT_REJECTED')=>rejectionUnchanged(
    {aiValue:envelope([before]),issues:[{code,targetId:'b',field}],nextSteps:{b:'old'}},envelope([next]),{b:step});
  assert.equal(same('result'),true);
  assert.equal(same('unit_audit'),true);
  assert.equal(same('result',{...after,unit_audit:[...after.unit_audit,{unit_id:'z'}]}),false);
  assert.equal(same('result',{...after,why_student_wrong:'firstsecond'}),false);
  assert.equal(same('next_step'),false);
  assert.equal(same('next_step',after,'old'),true);
  assert.equal(same('why_student_wrong',{...after,relation_status:'changed'}),true);
  assert.equal(same('why_student_wrong',after,'old','AI_NEXT_STEP_INVALID'),false);
  assert.equal(same('why_student_wrong',{...after,why_student_wrong:'first new second'}),false);
  assert.equal(rejectionUnchanged({issues:[{code:'AI_CONTENT_REJECTED',targetId:'b',field:'feedback'}]},null),true);
});

test('older checkpoints may lack issues, values and individual rows',async()=>{
  const f=fixture([]);
  await f.hold({validationState:{version:'test',phase:'validate',aiValue:envelope([b,b])}});
  assert.equal(f.last().issues.length,1);
  const check=(field,before,after)=>rejectionUnchanged(
    {issues:[{code:'AI_CONTENT_REJECTED',targetId:'b',field}],aiValue:before},after);
  assert.equal(check('next_step',{},{}),true);
  assert.equal(check('result',{},{}),true);
  assert.equal(check('result',envelope([null,b]),envelope([b])),true);
  assert.equal(check('unit_audit',envelope([{...b,unit_audit:[{offset:1}]}]),envelope([{...b,unit_audit:[{offset:2}]}])),false);
});
for(const kind of ['headings','sentence_completion'])test(kind+' holds provider mismatch without retry',async()=>{
 const f=legacy([{providerError:true}],kind);
 for(let i=0;i<2;i++)await assert.rejects(f.step(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
 assert.equal(f.states.at(-1).phase,'needs_review');
 assert.equal(f.calls.length,1);
});
