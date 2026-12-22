import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAudit,mergeRepair} from '../src/reading-listening67/web-validation.js';
import {indexSourceEvidence,resolveSourceEvidence} from '../src/reading-listening67/source-evidence.js';
const profile={ai_schema_version:'audit-v1',lesson_id:'l10',prompt_version:'prompt-v1',oracle_version:'oracle-v1',error_codes:['MISSING'],structured_oracles:{a:{core_units:[{id:'U1'}],secondary_required_units:[],optional_units:[],required_relation:{applicable:false,id:'R'},economy_applicable:false,critical_failures:[]},b:{core_units:[{id:'U1'}],secondary_required_units:[],optional_units:[],required_relation:{applicable:false,id:'R'},economy_applicable:false,critical_failures:[]}}};
const targets=[{target_id:'a',student_response:'Coal creates fly ash.'},{target_id:'b',student_response:'Transport can reduce the benefit.'}];
const choose=row=>row.unit_audit[0].status==='present'?{verdict:'correct',feedback:null}:{verdict:'partial',feedback:'Em còn thiếu nguồn gốc vật liệu.'};
const row=id=>({target_id:id,unit_audit:[{unit_id:'U1',status:'absent',student_span:null}],relation_status:'not_applicable',economy_status:'not_applicable',critical_failure:null,primary_issue_unit_id:null,proposed_error_code:null,why_student_wrong:'Em chưa nêu nguồn gốc của vật liệu đang được nói tới.'});
const output=()=>({schema_version:'audit-v1',lesson_id:'l10',prompt_version:'prompt-v1',oracle_version:'oracle-v1',results:[row('a'),row('b')]});

test('Materials: a rewritten citation cannot pass source-bound evidence validation', () => {
  const value = output();
  value.results[0].unit_audit[0] = {
    unit_id: 'U1',
    status: 'present',
    student_span: 'coal creates fly ash',
  };
  const original = 'Coal,\ncreates fly ash.';
  const gradingTargets = [{ ...targets[0], student_response: original }, targets[1]];
  const evidenceSources = new Map(gradingTargets.map(target => [
    target.target_id,
    indexSourceEvidence({
      operationId: 'materials-fixture',
      sourceVersion: 'v1',
      targetId: target.target_id,
      text: target.student_response,
    }),
  ]));
  const result = validateAudit(value, gradingTargets, profile, choose, undefined, undefined, {
    evidenceSources,
  });
  assert.deepEqual(result.issues.map(issue => [issue.targetId, issue.code]), [
    ['a', 'SOURCE_REF_INVALID'],
  ]);
  assert.equal(result.accepted.a, undefined);
  value.results[0].unit_audit[0].student_span = evidenceSources.get('b').scope + ':1-1';
  const wrongTarget = validateAudit(value, gradingTargets, profile, choose, undefined, undefined, {
    evidenceSources,
  });
  assert.equal(wrongTarget.issues[0].code, 'SOURCE_VERSION_MISMATCH');
  value.results[0].unit_audit[0].student_span = evidenceSources.get('a').scope + ':1-6';
  const verified = validateAudit(value, gradingTargets, profile, choose, undefined, undefined, {
    evidenceSources,
  });
  assert.deepEqual(verified.issues, []);
  assert.equal(verified.accepted.a.unit_audit[0].student_span, original);
  assert.equal(verified.decisions.a.verdict, 'correct');
});

test('Source references are scoped to an operation, a revision, and a position', () => {
  const input={operationId:'A',sourceVersion:'v1',targetId:'a',text:'Fly ash.\r\nFly ash.'};
  const source=indexSourceEvidence(input);
  const ref=(from,to)=>`${source.scope}:${from}-${to}`;
  assert.deepEqual(resolveSourceEvidence(source,ref(1,6)),{text:input.text});
  assert.deepEqual(resolveSourceEvidence(source,ref(4,6)),{text:'Fly ash.'});
  assert.deepEqual(resolveSourceEvidence(source,ref(1,3)),{text:'Fly ash.'});
  assert.deepEqual(resolveSourceEvidence(source,ref(6,1)),{code:'SOURCE_REF_INVALID'});
  assert.deepEqual(resolveSourceEvidence(source,ref(1,7)),{code:'SOURCE_REF_INVALID'});
  assert.deepEqual(resolveSourceEvidence(source,null),{code:'SOURCE_REF_MISSING'});
  for(const change of [{operationId:'B'},{sourceVersion:'v2'},{targetId:'b'},{text:'Fly ash.\nFly ash.'}]){
    assert.deepEqual(resolveSourceEvidence(indexSourceEvidence({...input,...change}),ref(1,3)),{
      code:'SOURCE_VERSION_MISMATCH',
    });
  }
});
test('Kiểm toàn bộ ô: gom thiếu giải thích, dẫn chứng giả và trạng thái sai',()=>{
 const value=output();value.results[0].why_student_wrong='';value.results[1].unit_audit[0]={unit_id:'U1',status:'present',student_span:'A fabricated quote'};value.results[1].economy_status='invalid';
 const result=validateAudit(value,targets,profile,choose);
 assert.deepEqual(result.issues.map(i=>i.code),['AI_EXPLANATION_LENGTH','AI_EVIDENCE_INVALID','AI_ECONOMY_INVALID']);assert.equal(value.results[1].unit_audit[0].status,'present');
});
test('Không chấp nhận giải thích đủ dài nhưng chung chung hoặc thuật ngữ nội bộ',()=>{
 for(const text of ['Em hãy tiếp tục cố gắng và luyện tập nhiều hơn.','Em chưa xác định đúng semantic unit trong bài.']){
  const value=output();value.results[0].why_student_wrong=text;assert.equal(validateAudit(value,targets,profile,choose).issues[0].targetId,'a');
 }
});
test('Thiếu, trùng, sai ID/version được phân biệt; đảo thứ tự vẫn ghép theo ID',()=>{
 const valid=output();valid.results.reverse();assert.equal(validateAudit(valid,targets,profile,choose).issues.length,0);
 const missing=output();missing.results.pop();assert.equal(validateAudit(missing,targets,profile,choose).issues[0].code,'AI_TARGET_MISSING');
 const dup=output();dup.results.push(row('a'));assert.equal(validateAudit(dup,targets,profile,choose).issues[0].code,'AI_TARGET_DUPLICATE');
 const other=output();other.lesson_id='other';assert.equal(validateAudit(other,targets,profile,choose).issues[0].scope,'identity');
 const unknown=output();unknown.results.push(row('other'));assert.equal(validateAudit(unknown,targets,profile,choose).issues[0].scope,'identity');
});
test('Bổ sung chỉ feedback giữ nguyên audit và ô đã đạt; chặn sửa trường khóa',()=>{
 const value=output();value.results[0].why_student_wrong='';const issues=validateAudit(value,targets,profile,choose).issues;
 const fixed=mergeRepair(value,{results:[{target_id:'a',why_student_wrong:'Em chưa nêu nguồn gốc của tro bay trong câu trả lời.'}]},issues,targets,profile);
 assert.deepEqual(fixed.results[0].unit_audit,value.results[0].unit_audit);assert.deepEqual(fixed.results[1],value.results[1]);assert.equal(validateAudit(fixed,targets,profile,choose).issues.length,0);
 assert.throws(()=>mergeRepair(value,{results:[row('a')]},issues,targets,profile),{code:'AI_REPAIR_LOCKED_FIELD'});
 assert.throws(()=>mergeRepair(value,{results:[{target_id:'b',why_student_wrong:'x'}]},issues,targets,profile),{code:'AI_REPAIR_TARGET_MISMATCH'});
});
test('Bổ sung phản hồi hỏng dựng lại đúng hợp đồng; bổ sung vẫn thiếu chưa được coi đạt',()=>{
 const issue=[{targetId:null,scope:'response'}];
 const fixed=mergeRepair(null,{results:[row('b'),row('a')]},issue,targets,profile);assert.equal(validateAudit(fixed,targets,profile,choose).issues.length,0);
 const missing=mergeRepair(null,{results:[row('a')]},issue,targets,profile);assert.equal(validateAudit(missing,targets,profile,choose).issues[0].code,'AI_TARGET_MISSING');
});
test('Dẫn chứng số không được ép kiểu; lỗi độ cô đọng không mở khóa phân tích',()=>{
 const value=output();value.results[0].unit_audit[0]={unit_id:'U1',status:'present',student_span:100};
 assert(validateAudit(value,[{...targets[0],student_response:'100'},targets[1]],profile,choose).issues.some(i=>i.code==='AI_EVIDENCE_TYPE'));
 const clean=output();clean.results[0].economy_status='invalid';const issues=validateAudit(clean,targets,profile,choose).issues;
 const altered={...row('a'),unit_audit:[{unit_id:'U1',status:'present',student_span:'Coal'}]};
 assert.throws(()=>mergeRepair(clean,{results:[altered]},issues,targets,profile),{code:'AI_REPAIR_LOCKED_FIELD'});
 const patched=mergeRepair(clean,{results:[{target_id:'a',economy_status:'not_applicable'}]},issues,targets,profile);assert.deepEqual(patched.results[0].unit_audit,clean.results[0].unit_audit);
});
test('Review nội dung từ chối audit cho phép sửa relation của đúng ô',()=>{
 const clean=output(),changed=row('a');changed.relation_status='partial';
 const fixed=mergeRepair(clean,{results:[changed]},[{targetId:'a',scope:'audit',field:'result'}],targets,profile);
 assert.equal(fixed.results[0].relation_status,'partial');assert.deepEqual(fixed.results[1],clean.results[1]);
});
test('JSON hỏng có null trong results vẫn được bổ sung thành công',()=>{
 const fixed=mergeRepair({results:[null,'invalid',{}]},{results:[row('a'),row('b')]},[{targetId:null,field:'response',scope:'response'}],targets,profile);
 assert.equal(validateAudit(fixed,targets,profile,choose).issues.length,0);
});

import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';

function retryFixture(schema='reading_tfng_audit_v2'){
  const calls=[],rounds=[],saved=[];
  class GradingError extends Error {
    constructor(code,status,details){super(code);Object.assign(this,{code,status,details});}
  }
  const run=createReading67ValidationRunner({
    version:'test',chooseIssue:choose,decode:value=>({...value,schema_version:value.schema_version==='audit-v1'?schema:value.schema_version}),WebGradingError:GradingError,
    callProvider:async prompt=>{calls.push(prompt.prompt);return {...output(),results:[row('a'),row('other')]};}
  });
  const prepared={prompt:{prompt:'fixture'},graded:{semantic_targets:targets,stability_decision_profile:{...profile,ai_schema_version:schema}}};
  const attempt=options=>run(prepared,{onRound:e=>rounds.push(e),onCheckpoint:s=>saved.push(structuredClone(s)),...options});
  return {calls,rounds,saved,attempt,prepared};
}

test('Wrong target: bounded fresh requests, no replay or implicit remapping',async()=>{
  const {calls,saved,attempt,prepared}=retryFixture();
  await assert.rejects(attempt(),{code:'AI_REPAIR_PENDING'});
  assert.equal(saved[0].issues[0].code,'AI_TARGET_UNKNOWN');
  assert.equal(saved[0].aiValue,undefined);
  const resume=()=>attempt({validationState:saved.at(-1),replayResponse:output()});
  await assert.rejects(resume(),{code:'AI_REPAIR_PENDING'});
  await assert.rejects(resume(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
  await assert.rejects(resume(),{code:'AI_VALIDATION_NEEDS_REVIEW'});
  assert.equal(calls.length,3);
  assert.ok(calls[1].includes('["a","b"]'));
  assert.equal(prepared.prompt.prompt,'fixture');
  assert.equal(saved.at(-1).phase,'needs_review');
});

test('Recovered wrong target is consumed once, a fresh received answer enters normal validation',async()=>{
  const {calls,saved,attempt}=retryFixture();
  const recovered=(id,response)=>attempt({validationState:saved.at(-1),recoveredRound:{phase:'initial',call_id:id,response}});
  await assert.rejects(recovered('first',{...output(),results:[row('other')]}),{code:'AI_REPAIR_PENDING'});
  assert.equal(saved[0].lastCallId,'first');
  await assert.rejects(recovered('second',output()),{code:'AI_REPAIR_PENDING'});
  assert.equal(saved[1].lastCallId,'second');
  assert.equal(saved[1].phase,'repair');
  assert.deepEqual(saved[1].aiValue,{...output(),schema_version:'reading_tfng_audit_v2'});
  assert.equal(calls.length,0);
});

test('Wrong lesson and version stay blocked without a retry',async()=>{
  for(const field of ['lesson_id','schema_version','prompt_version','oracle_version']){
    const {attempt,calls,saved}=retryFixture();
    await assert.rejects(attempt({replayResponse:{...output(),[field]:'other'}}),{code:'AI_IDENTITY_MISMATCH'});
    assert.equal(calls.length+saved.length,0);
  }
});

test('Other Reading contracts still reject foreign targets immediately',async()=>{
  for(const schema of ['reading_compression_audit_v1','reading_people_audit_v1','audit-v1']){
    const {attempt,calls,saved}=retryFixture(schema);
    await assert.rejects(attempt(),{code:'AI_IDENTITY_MISMATCH'});
    assert.equal(calls.length,1);
    assert.equal(saved.length,0);
  }
});

test('Third rejection preserves the reason for review after exactly two retries',async()=>{
  const {attempt,saved}=retryFixture();
  for(let i=1;i<=2;i++){
    await assert.rejects(attempt({validationState:saved.at(-1)}),{code:'AI_REPAIR_PENDING'});
    assert.equal(saved.at(-1).targetRetries,i);
  }
  await assert.rejects(attempt({validationState:saved.at(-1)}),error=>{
    assert.equal(error.code,'AI_VALIDATION_NEEDS_REVIEW');
    assert.equal(error.status,409);
    assert.ok(error.details.issues.some(issue=>issue.code==='AI_TARGET_UNKNOWN'));
    return true;
  });
});

test('Mismatched lesson reports the offending field and status',async()=>{
  const {attempt}=retryFixture();
  await assert.rejects(attempt({replayResponse:{...output(),lesson_id:'other'}}),error=>{
    assert.equal(error.code,'AI_IDENTITY_MISMATCH');
    assert.equal(error.status,409);
    assert.ok(error.details.issues.some(issue=>issue.field==='lesson_id'&&issue.code==='AI_VERSION_MISMATCH'));
    return true;
  });
});

test('Revalidating a saved result with a foreign target must not restart initial grading',async()=>{
  const {attempt,calls,saved}=retryFixture();
  const aiValue={...output(),schema_version:'reading_tfng_audit_v2',results:[row('a'),row('other')]};
  const validationState={version:'test',round:1,phase:'validate',issues:[],aiValue};
  await assert.rejects(attempt({validationState}),error=>{
    assert.equal(error.code,'AI_IDENTITY_MISMATCH');
    assert.ok(error.details.issues.some(issue=>issue.code==='AI_TARGET_UNKNOWN'));
    return true;
  });
  assert.equal(calls.length,0);
  assert.equal(saved.length,0);
});

test('A foreign target cannot trigger a retry when the original answer is also missing',async()=>{
  const {attempt,calls,saved}=retryFixture();
  const replayResponse={...output(),results:[row('a'),row('other')]};
  await assert.rejects(attempt({replayResponse,evidenceSources:new Map()}),error=>{
    assert.equal(error.code,'AI_IDENTITY_MISMATCH');
    const codes=error.details.issues.map(issue=>issue.code);
    assert.ok(codes.includes('AI_TARGET_UNKNOWN'));
    assert.ok(codes.includes('SOURCE_SNAPSHOT_MISSING'));
    return true;
  });
  assert.equal(calls.length,0);
  assert.equal(saved.length,0);
});
