import test from 'node:test';
import assert from 'node:assert/strict';
import {comparisonFor,comparisonPatch,comparisonPrompt,recordUnitReview,unitRule} from '../src/reading-listening67/web-unit-cycle.mjs';
import {policyForSubmission} from '../src/reading-listening67/web-round-policy.mjs';
import {readAuditObject} from '../src/reading-listening67/web-audit-json.mjs';
import {serviceReport} from '../src/reading-listening67/web-round-report.mjs';
import {summarizeRounds} from '../src/reading-listening67/web-round-cost.mjs';

const issue={targetId:'X',code:'AI_CONTENT_REJECTED',field:'unit_audit',message:'insufficient'};
const unit=(id='ab',status='present',span='two words')=>({unit_id:id,status,student_span:span});
const start=()=>({version:'v',roundPolicy:{repeatCriterion:true}});
const record=(s,id,u=unit(),i=issue)=>recordUnitReview(s,[{target_id:'X',unit_audit:[u]}],[i],id);
test('review history must be consecutive, keyed and meaningful',()=>{
  assert.match(unitRule,/Không dùng partial/);
  assert.throws(()=>record({},'1'),/MISSING_REVIEW_IDENTITY/);
  assert.throws(()=>record(start(),''),/MISSING_REVIEW_IDENTITY/);
  for(const delta of [{targetId:'Y'},{field:'feedback'},{code:'OTHER'}]){
    const s=start();
    record(s,'1');record(s,'2',unit('ab','absent',null));
    assert.deepEqual(record(s,'3',unit(),{...issue,...delta}),[]);
    assert.deepEqual(s.unitReview,{});
  }
  const s=start();
  assert.deepEqual(recordUnitReview(s,[{target_id:'X'}],[issue],'n'),[]);
  record(s,'0',unit('ab','partial'));
  assert.deepEqual(s.unitReview,{});
  record(s,'1',unit('ab','uncertain',{a:'two   words',b:[1,2]}));
  record(s,'2',unit('ab','contradicted','not two'));
  const hits=record(s,'3',unit('ab','uncertain',{b:[1,2],a:' two words '}));
  assert.equal(hits.length,1);
  assert.deepEqual(hits[0].alternatives.map(a=>a.status),['contradicted','uncertain']);
  const first=Object.keys(s.unitReview)[0];
  for(const [version,id] of [['w','ab'],['v','c']]) record(Object.assign(s,{version}),id,unit(id));
  assert.equal(Object.keys(s.unitReview).length,3);
  assert.ok(s.unitReview[first]);
});
test('require exact criterion set and unit prefix, respect new evidence',()=>{
  const tagged=(...tags)=>({...issue,reasons:tags.map(t=>t+' căn cứ chưa đủ cụ thể')});
  const a='[ab|detail]', b='[ab|meaning]', c='[ab|negation]', d='[ab|evidence]';
  for(const wrong of [tagged('prefix '+b),tagged('[xx|detail]'),tagged('[ab|other]'),{...issue,reasons:[b+' thiếu']},issue]){
    const s=start();record(s,'1',unit(),wrong);
    assert.deepEqual(record(s,'2',unit(),wrong),[]);
  }
  const s=start();
  for(const [id,reason] of [[1,tagged(a)],[2,tagged(a,b)],[3,tagged(a,c)],[4,tagged(d,c)]]){
    assert.deepEqual(record(s,id,unit(),reason),[]);
  }
  const [signal]=record(s,5,unit(),tagged(c,d,c));
  assert.deepEqual(signal.criterion,['evidence','negation']);
  assert.deepEqual(signal.alternatives,[unit(),unit()]);
  assert.deepEqual(record(s,6,unit('ab','present','two more words'),tagged(c,d)),[]);
});
test('comparison must be isolated, anonymous, scoped to open units and tied to owner context',()=>{
  const x={targetId:'X',unitId:'ab',key:'k',criterion:['detail'],alternatives:[unit(),unit('ab','absent',null)]};
  const y={targetId:'X',unitId:'cd',key:'l',alternatives:[unit('cd'),unit('cd','absent',null)]};
  for(const [issues,signals] of [[[issue,issue],[x]],[[issue],[]],[[{...issue,field:'other'}],[x]],[[{...issue,code:'OTHER'}],[x]],[[issue],[x,{...y,targetId:'Y'}]]]){
    assert.equal(comparisonFor({},issues,signals),null);
  }
  const comparison=comparisonFor({},[issue],[x,y]);
  assert.deepEqual(comparison,comparisonFor({},[issue],[x,y].map(z=>({...z,alternatives:z.alternatives.slice().reverse()}))));
  assert.deepEqual(comparison.units,['ab','cd']);
  assert.deepEqual(comparison.keys,['k','l']);
  assert.deepEqual(comparison.criteria,[['detail'],null]);
  assert.equal(comparison.reason,issue.message);
  assert.deepEqual(new Set(comparison.alternatives),new Set([[unit(),unit('cd')],[x.alternatives[1],y.alternatives[1]]]));
  const prepared={graded:{semantic_targets:[{target_id:'Y',student_response:'unrelated'},{target_id:'X',student_response:'answer'}],stability_decision_profile:{structured_oracles:{X:{v:2}}}}};
  const state={comparison,aiValue:{results:[{target_id:'Y'},{target_id:'X',unit_audit:[unit(),unit('cd'),unit('lock')]}]}};
  const request=comparisonPrompt(prepared,state,[1]);
  assert.deepEqual(request.requested_generation_config,{temperature:0,candidate_count:1,response_mime_type:'application/json'});
  assert.match(request.prompt,/Đối chiếu độc lập/);
  assert.ok(request.prompt.endsWith('</DATA>'));
  assert.deepEqual(JSON.parse(request.prompt.split('<DATA>')[1].split('</DATA>')[0]),{target_id:'X',student_response:'answer',oracle:{v:2},SOURCE_POSITIONS:[1],locked_units:[unit('lock')],allowed_unit_ids:comparison.units,alternatives:comparison.alternatives,criteria:comparison.criteria,reason:issue.message});
  const row={unit_audit:[unit('cd'),unit()],target_id:'X'};
  const ok={results:[row]};
  assert.equal(comparisonPatch(ok,comparison),true);
  for(const bad of [null,{},[],{...ok,extra:1},{results:[]},{results:[row,row]},{results:{0:row,length:1}},{results:[null]},
    ...[{target_id:'Y'},{extra:true},...[null,{},[null,unit()],[unit(),unit('lock')],[unit(),unit()],[unit()],[...row.unit_audit,unit()]].map(unit_audit=>({unit_audit}))].map(delta=>({results:[{...row,...delta}]}))]){
    assert.equal(comparisonPatch(bad,comparison),false);
  }
});

test('require each job receipt and exact pin, version and effective instant',async()=>{
  const since='2026-01-01T00:00:00.000Z';
  const config={version:2,validation:'v',pin:'a'.repeat(64),since,measure:true,strictJson:true,codeRules:true,focusedRepair:true,unitRule:true,observeCycles:true,repeatCriterion:true};
  const run=(code,delta={},rows=[{eligible:true,current_receipt:true}],raw)=>policyForSubmission({query:async(sql,args)=>{
    assert.match(sql,/min\(created_at\) >= \$6/);
    assert.deepEqual(args,[1,2,code,2,3,since,4]);return {rows};
  }},{code,version:2,ownerId:1,courseId:2},{revision:4,run_no:3},{validationVersion:'v',pins:{sha256:config.pin}},raw??JSON.stringify({[code]:{...config,...delta}}));
  const root='67-reading-green-roofs';
  const common={revision:1,since,measure:true,strictJson:true,codeRules:true,focusedRepair:true};
  for(const name of ['athletes-and-stress','homework-butterflies-britain-tfng','materials-beyond-concrete-matching-information-nen-cap-1','materials-to-take-us-beyond-concrete-matching-people','the-desolenator']){
    assert.deepEqual(await run('67-reading-'+name),common);
  }
  assert.deepEqual(await run(root),{...common,unitRule:true,observeCycles:true,repeatCriterion:true});
  for(const v of ['null','{','{}'])assert.equal(await run(root,{},[],v),undefined);
  for(const delta of [{pin:'x'+config.pin},{pin:config.pin+'x'},{since:null},{since:'2026-02-30T00:00:00.000Z'},{since:'2026-01-01T00:00:00Z'}])assert.equal(await run(root,delta),undefined);
  assert.equal(await run(root,{},[]),undefined);
  assert.equal(await run(root,Object.fromEntries(['measure','strictJson','codeRules','focusedRepair','unitRule','observeCycles','repeatCriterion'].map(k=>[k,1]))),undefined);
});
test('plain JSON and explicit single fence preserve data and reject ambiguous keys',()=>{
  const read=readAuditObject;
  const q=String.fromCharCode(96).repeat(3);
  const fenced=t=>read(q+'json\r\n'+t+'\r\n'+q,{allowFence:true,contractAllowsFence:true});
  const doc={one:[{'x"y':'x\\y',b:[1,2]}],two:{b:0}};
  assert.deepEqual(fenced(JSON.stringify(doc)),{value:doc,route:'single_fence'});
  assert.throws(()=>read('{"a":1,"a" \t\r\n :2}'),/AI_RESPONSE_INVALID/);
  assert.throws(()=>fenced(JSON.stringify({q})),/AI_RESPONSE_INVALID/);
  assert.throws(()=>read({}),/AI_RESPONSE_INVALID/);
  assert.deepEqual(read(' '.repeat(3999998)+'{}').value,{});
  assert.throws(()=>read(' '.repeat(3999999)+'{}'),/AI_RESPONSE_INVALID/);
  assert.throws(()=>read('{"a":"'+ 'é'.repeat(2000000)+'"}'),/AI_RESPONSE_INVALID/);
  assert.doesNotThrow(()=>read('{"x":'+'['.repeat(127)+'0'+']'.repeat(127)+'}'));
  assert.throws(()=>read('{"x":'+'['.repeat(128)+'0'+']'.repeat(128)+'}'),/AI_RESPONSE_INVALID/);
});
test('an attempt without a gateway match is never counted as priced',()=>{
  const ledger={operation_id:'op',attempts:[{attempt_id:'a'}],input_tokens:0,output_tokens:0,estimated_cost:'10.05'};
  const row={call_id:'1',phase:'initial',round_no:2,status:'applied',response:{gatewayMeta:{operation_id:'op',attempt_id:'a'}}};
  const run=(r={},l={})=>summarizeRounds([{...row,...r}],[{...ledger,...l}]);
  assert.throws(()=>run({call_id:null}),/MISSING_CALL_ID/);
  for(const state of ['unknown','calling'])assert.equal(run({status:state,response:null}).unknown,1);
  for(const response of [null,{}, {gatewayMeta:{operation_id:'op'}}]) assert.equal(run({response}).unmatched,1);
  assert.equal(run({},{attempts:null}).unmatched,1);
  assert.equal(run().additional,1);
  assert.equal(run({phase:'review',round_no:1}).additional,1);
  assert.equal(run().missingUsage,0);
  assert.deepEqual(run().groups,[{input:0,output:0,cost:10.05,attempts:1,phase:'initial',targets:null,purpose:'initial'}]);
  for(const invalid of [null,-1,1.1,'3']) for(const key of ['input_tokens','output_tokens'])assert.equal(run({},{[key]:invalid}).missingUsage,1);
  for(const invalid of [null,-1,'',' 12','12 ','12e2','0xFF',Infinity]) assert.equal(run({},{estimated_cost:invalid}).unpriced,1);
});
test('job times, readback, open alerts, review minutes and nearest boundaries',()=>{
  const time=n=>new Date(n).toISOString();
  const job={jobId:'a',status:'done',createdAt:time(0),finishedAt:time(10),verifiedAt:time(10),additional:10};
  const run=(delta={},now=time(10))=>serviceReport([{...job,...delta}],now);
  assert.equal(run().alerts[0].resolved,true);
  assert.equal(run({verifiedAt:null}).alerts[0].resolved,false);
  assert.equal(run({createdAt:time(10)}).completed,1);
  assert.equal(run({createdAt:'1970-01-01T01:00:00+01:00'}).completed,1);
  assert.equal(run({status:'queued',reviewSince:time(5)}).holdAge.n,0);
  for(const t of [0,10])assert.equal(run({status:'needs_review',reviewSince:time(t)}).holdAge.medianMs,10-t);
  assert.equal(run({status:'needs_review'}).holdAge.n,0);
  for(const t of [-1,11]){
    assert.throws(()=>run({finishedAt:time(t)}),/INVALID_COMPLETION/);
    assert.throws(()=>run({verifiedAt:time(t)}),/INVALID_READBACK/);
    assert.throws(()=>run({status:'needs_review',reviewSince:time(t)}),/INVALID_HOLD/);
  }
  assert.throws(()=>run({status:'queued',createdAt:time(11)}),/FUTURE_SUBMISSION/);
  assert.throws(()=>run({reviewMinutes:-1}),/INVALID_REVIEW_TIME/);
  assert.throws(()=>run({},'2026-01-01'),/INVALID_INSTANT/);
  const report=serviceReport([9,0,10,3].map(n=>({...job,jobId:String(n),finishedAt:time(n),reviewMinutes:n})),time(10));
  assert.equal(report.toResult.medianMs,6);
  assert.ok(Math.abs(report.toResult.p95Ms-9.85)<1e-8);
  assert.equal(report.measuredReviews,4);
  assert.equal(report.reviewMinutes,22);
});
