import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadReading67HeadingsGrader} from '../src/reading-listening67/web-headings-grader.js';
import {loadReading67SentenceGrader} from '../src/reading-listening67/web-sentence-grader.js';
import {sha256,reading67AnswerFingerprint} from '../src/reading-listening67/web-grader.js';
import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';
import {readAuditObject} from '../src/reading-listening67/web-audit-json.mjs';
const flags={strictJson:true,measure:true,codeRules:true,focusedRepair:true};
const pending='AI_REPAIR_PENDING',held='AI_VALIDATION_NEEDS_REVIEW';
const target_id='T';
const approved={target_id,accepted:true,fields:[],problems:[]};
const response=value=>({gatewayMeta:{worker:'test',dispatcher_worker:'test',model_id:'mock',thinking_level:'low'},candidates:[{finishReason:'STOP',content:{parts:[{text:typeof value==='string'?value:JSON.stringify(value)}]}}]});
for(const [name,loader,id,lesson_id,layout,count,min] of [
  ['The Desolenator',loadReading67HeadingsGrader,'x7BRN0424aMOSCs1','l3','desolenator_table_v1',15,12],
  ['Athletes and Stress',loadReading67SentenceGrader,'5kghTUphTSvJ9RgT','l6','sc_legacy_v1',28,23]
])test(name,async t=>{
  const dir=await mkdtemp(join(tmpdir(),'reading-cta-'));
  const snapshotPath=join(dir,'mock.json');
  const config={lesson_id,model:{name:'mock',thinking:'low'},layout_profiles:{[layout]:{expected_cells:count,minimum_required:min,expected_target_ids:['T']}},ai_schema_version:'s',grading_contract_version:'g',semantic_rubric:'test',semantic_error_codes:['ROLE','MEANING','ECONOMY','RELATION']};
  const jsCode='const CONFIG='+JSON.stringify(config)+';const normalizeSpace=s=>s.trim(),isPlaceholder=null,canonicalizeTargetValue=null,exactNormalizer=null,stripGeneratedSuffix=null,validateParsed=null,evaluateCompleteness=null,deterministicGrade=null,buildSemanticPrompt=null,parseAiJson=JSON.parse,mergeValidateCompose=(g,v)=>({target_results:v.results}),cleanFeedback=s=>s.trim();const input = $input.first().json;';
  const body=JSON.stringify({id,nodes:[{name:'Đọc target qua source adapter',parameters:{jsCode}},{name:'AI chính',parameters:{url:'https://ducizone.ddns.net/mock'}}]});
  await writeFile(snapshotPath,body,{flag:'wx'});
  t.after(async()=>{await unlink(snapshotPath);await rmdir(dir)});
  let providerCalls=0,reply,prompts=[];
  const grader=await loader({snapshotPath,expectedSha256:sha256(body),provider:async p=>{providerCalls++;prompts.push(p.prompt);return reply}});
  const targets=[{target_id,source_text:'short',source_text_original:'short'}];
  const prepared={eligible:true,gate:{parsed:{targets}},operationId:'fake-op',graded:{semantic_targets:targets},prompt:{prompt:'initial'}};
  const correct={target_id,verdict:'correct',error_code:null,feedback:null,next_step:null};
  const wrong={target_id,verdict:'partial',error_code:'ROLE',feedback:'Em chưa chỉ rõ vai trò của bước này.',next_step:'Lần sau, xác định vai trò của bước này.'};
  const value=(...results)=>({lesson_id,schema_version:'s',grading_contract_version:'g',results});
  let state,events;
  function reset(){
    state={version:grader.validationVersion,inputFingerprint:grader.validationIdentity(prepared.operationId,reading67AnswerFingerprint(prepared.gate.parsed)),roundPolicy:flags,phase:'initial',issues:[],approved:{},round:0};
    events=[];providerCalls=0;prompts=[];
  }
  async function step(v,err=pending,opts={}){
    reply=response(v);
    const run=grader.finish(prepared,{validationState:structuredClone(state),onCheckpoint:s=>{state=structuredClone(s)},onRound:e=>events.push(e),...opts});
    if(err)return assert.rejects(run,{code:err});
    return run;
  }
  const scenario=(label,fn)=>t.test(label,async()=>{reset();await fn()});
  for(const row of [correct,wrong,{...wrong,verdict:'incorrect',error_code:'MEANING'}]){
    await scenario('ordinary '+row.verdict,async()=>{
      await step(value(row));assert.equal(state.phase,'review');
      assert.ok(prompts[0].includes(JSON.stringify(config.semantic_error_codes)));
      assert.equal(prepared.prompt.prompt,'initial');
      const result=await step({results:[approved]},null);
      assert.equal(result.feedback.T.status,row.verdict);
      assert.equal(providerCalls,2);
      assert.deepEqual(events.filter(e=>e.status==='calling').map(e=>e.purpose),['initial','review']);
    });
  }
  await scenario('correct cannot carry a hint',async()=>{
    await step(value({...correct,error_code:'MEANING'}));assert.deepEqual(state.issues[0].fields,['error_code']);
  });
  await scenario('borderline relation requires semantic recheck',async()=>{
    await step(value({...wrong,error_code:'RELATION'}));
    await step({results:[{target_id,accepted:false,fields:['error_code'],problems:['Quan hệ chưa thể hiện đúng vai trò.']}]});
    assert.equal(state.phase,'repair');assert.deepEqual(state.issues[0].fields,['error_code']);
    await step({results:[{target_id,error_code:'ROLE'}]});assert.equal(state.phase,'review');
  });
  await scenario('economy needs usable feedback and next step',async()=>{
    await step(value({...wrong,error_code:'ECONOMY',feedback:'thiếu',next_step:null}));
    assert.deepEqual(state.issues[0].fields,['feedback','next_step']);
  });
  await scenario('unknown code cannot change locked verdict',async()=>{
    await step(value({...wrong,error_code:'role'}));
    await step({results:[{target_id,error_code:'ROLE',verdict:'incorrect'}]});
    assert.equal(state.lastRepairError.message,'AI_REPAIR_LOCKED_FIELD');
    assert.equal(state.value.results[0].verdict,'partial');
    assert.deepEqual(events.find(e=>e.purpose==='repair').fields,['error_code']);
  });
  await scenario('duplicate id held',async()=>{await step(value(correct,correct),held);assert.equal(state.phase,'needs_review')});
  await scenario('same rejected meaning cannot be resubmitted',async()=>{
    await step(value(wrong));
    await step({results:[{target_id,accepted:false,fields:['feedback'],problems:['Cần giải thích cụ thể hơn.']}]});
    await step({results:[{target_id,feedback:wrong.feedback}]},held);
  });
  await scenario('repeated invalid codes never unlock grade',async()=>{
    state.roundPolicy={measure:true,focusedRepair:true};
    await step(value({...wrong,error_code:'ROLE_'}));
    assert.equal(prompts[0],'initial');
    for(let i=0;i<17;i++){
      await step({results:[{target_id,error_code:'foreign'+i}]});
      assert.equal(state.phase,'repair');assert.deepEqual(state.issues[0].fields,['error_code']);
    }
    assert.ok(prompts[1].startsWith('Chỉ sửa error_code'));
    await step({results:[{target_id,error_code:'ROLE'}]});
    for(let i=0;i<2;i++){await step({results:[]});assert.equal(state.phase,'review')}
    await step({results:[approved]},null);assert.equal(state.phase,'complete');
  });
  await scenario('different owner operation refused',async()=>{
    state.inputFingerprint=grader.validationIdentity('other',reading67AnswerFingerprint(prepared.gate.parsed));
    await step(value(correct),'VALIDATION_INPUT_MISMATCH');assert.equal(providerCalls,0);
  });
  await scenario('recovery without another request',async()=>{
    await step(null,pending,{recoveredRound:{phase:'initial',response:response(value(correct)),call_id:'call'}});
    assert.equal(providerCalls,0);assert.equal(state.phase,'review');assert.equal(events.length,0);
  });
  await scenario('fences remain forbidden',async()=>{
    const q=String.fromCharCode(96).repeat(3);
    await step(q+'json\n'+JSON.stringify(value(correct))+'\n'+q);
    assert.equal(state.phase,'repair');assert.equal(state.value,undefined);
  });
});

class Failure extends Error {constructor(code,status,details){super(code);Object.assign(this,{code,status,details})}}
for(const [lesson_id,schema_version,answer] of [
  ['Green Roofs','reading_compression_audit_v1','cây bản địa'],
  ['Materials Information','fake_information','vật liệu nhẹ'],
  ['Materials People','reading_people_audit_v1','tác giả Sơn'],
  ['Butterflies','reading_tfng_audit_v2','không di cư']
])test(lesson_id,async t=>{
  const reviewed={...approved,scope:'audit'};
  const tfng=lesson_id==='Butterflies';
  const nullable=tfng||lesson_id==='Materials People';
  const version='fake-v1',oracle={core_units:[{id:'fact'}],optional_units:[],secondary_required_units:[],required_relation:{applicable:false},critical_failures:[{id:'wrong'}],economy_applicable:false};
  const profile={ai_schema_version:schema_version,lesson_id,prompt_version:'p',oracle_version:'o',structured_oracles:{T:oracle,U:oracle},error_codes:['MISSING']};
  const prepared={graded:{semantic_targets:[{target_id,student_response:answer}],stability_decision_profile:profile},prompt:{prompt:'initial'}};
  const ok={target_id,unit_audit:[{unit_id:'fact',status:'present',student_span:answer}],relation_status:'not_applicable',economy_status:'not_applicable',critical_failure:null,primary_issue_unit_id:null,proposed_error_code:null,why_student_wrong:''};
  const missing={...ok,unit_audit:[{unit_id:'fact',status:'absent',student_span:null}],why_student_wrong:'Em chưa nêu đủ chi tiết cần phân biệt.'};
  const value=(...results)=>({schema_version,lesson_id,prompt_version:'p',oracle_version:'o',results});
  let reply,state,calls,events,fixture;
  const run=createReading67ValidationRunner({version,chooseIssue:a=>a.unit_audit[0].status==='present'?{verdict:'correct',error_code:null}:{verdict:'incorrect',error_code:'MISSING'},normalizeSpace:s=>s.trim(),publicTextAllowed:()=>true,WebGradingError:Failure,callProvider:async p=>{calls.push(p.prompt);return reply},decode:x=>readAuditObject(JSON.stringify(x)).value,supplementalJson:x=>x});
  const scenario=(label,fn)=>t.test(label,async()=>{
    state={version,phase:'initial',issues:[],round:0,roundPolicy:flags};
    calls=[];events=[];fixture=structuredClone(prepared);await fn();
  });
  async function step(v,err=pending,options={}){
    reply=v;
    const task=run(fixture,{validationState:structuredClone(state),onCheckpoint:s=>{state=structuredClone(s)},onRound:e=>events.push(e),...options});
    if(err)return assert.rejects(task,{code:err});
    return task;
  }
  await scenario('ordinary accepted after independent review',async()=>{
    await step(value(ok));assert.equal(state.phase,'review');
    assert.match(calls[0],nullable?/chỉ được là null/:/MISSING/);
    await step({results:[reviewed]},null);
    assert.equal(state.phase,'complete');assert.equal(calls.length,2);
  });
  await scenario('ordinary missing detail requires next step',async()=>{
    await step(value(missing));assert.deepEqual(state.issues.map(i=>i.code),['AI_NEXT_STEP_INVALID']);
    await step({results:[{target_id,next_step:'Lần sau, kiểm tra chi tiết phân biệt trước khi chọn.'}]});
    assert.equal(state.phase,'review');
  });
  await scenario('two valid responses in reverse order',async()=>{
    fixture.graded.semantic_targets.push({target_id:'U',student_response:'other'});
    await step(value({...ok,target_id:'U',unit_audit:[{...ok.unit_audit[0],student_span:'other'}]},ok));
    assert.equal(state.phase,'review');
    const result=await step({results:[{...reviewed,target_id:'U'},reviewed]},null);
    assert.deepEqual(result.verifiedValue.results.map(r=>r.target_id),['T','U']);
  });
  await scenario('span from another answer',async()=>{
    await step(value({...ok,unit_audit:[{...ok.unit_audit[0],student_span:'unrelated'}]}));
    assert.equal(state.issues[0].code,'AI_EVIDENCE_INVALID');
  });
  await scenario('partial only belongs to verdict',async()=>{
    await step(value({...ok,unit_audit:[{...ok.unit_audit[0],status:'partial'}]}));
    assert.equal(state.issues[0].code,'AI_UNIT_INVALID');
  });
  await scenario('advisory hint cannot replace verdict',async()=>{
    await step(value({...ok,proposed_error_code:'MISSING'}));
    if(nullable)assert.equal(state.issues[0].code,'AI_ERROR_CODE_INVALID');
    else assert.equal(state.decisions.T.verdict,'correct');
  });
  await scenario('type of explanation',async()=>{
    await step(value({...missing,why_student_wrong:[]}));
    assert.ok(state.issues.some(i=>i.code==='AI_EXPLANATION_TYPE'));
  });
  await scenario('duplicate target held',async()=>{await step(value(ok,ok),held);assert.equal(state.phase,'needs_review')});
  await scenario('missing target must be repaired',async()=>{await step(value());assert.equal(state.issues[0].code,'AI_TARGET_MISSING')});
  await scenario('repeated spelling variants remain outside the rubric',async()=>{
    state.roundPolicy={measure:true,focusedRepair:true};
    await step(value({...ok,proposed_error_code:'Missing'}));
    assert.equal(calls[0],'initial');
    assert.equal(state.phase,'repair');
    for(let i=0;i<(lesson_id==='Green Roofs'?137:3);i++){
      await step({results:[{target_id,proposed_error_code:i%2?'missing':'MISSING_'}]});
      assert.equal(state.phase,'repair');assert.equal(state.issues[0].code,'AI_ERROR_CODE_INVALID');
    }
    assert.ok(calls[1].startsWith('Chỉ sửa gợi ý'));
    assert.ok(!calls[1].includes('student_response'));
    assert.ok(calls[1].includes('"allowed_error_codes":'+JSON.stringify(nullable?[null]:[null,'MISSING'])));
    await step({results:[{target_id,proposed_error_code:null}]});assert.equal(state.phase,'review');
  });
  await scenario('duplicate review held, no repeated calls after restart',async()=>{
    await step(value(ok));
    await step({results:[reviewed,reviewed]},held);
    await step(null,held);assert.equal(calls.length,2);
  });
  await scenario('foreign snapshot before call',async()=>{
    state.version='v-other';await step(null,'VALIDATION_VERSION_MISMATCH');assert.equal(calls.length,0);
  });
  await scenario('restore a received result without recalling',async()=>{
    await step(null,pending,{recoveredRound:{phase:'initial',response:value(ok),call_id:'received'}});
    assert.equal(state.phase,'review');assert.equal(calls.length,0);
  });
  await scenario('unknown target never remapped',async()=>{
    const bad=value({...ok,target_id:'other'});
    if(tfng){
      await step(bad);await step(bad);await step(bad,held);
      assert.equal(state.targetRetries,2);assert.equal(calls.length,3);
    }else await step(bad,'AI_IDENTITY_MISMATCH');
  });
  if(nullable)await scenario('explicit null-only identifiers',async()=>{
    await step(value({...ok,primary_issue_unit_id:'fact',critical_failure:'wrong'}));
    assert.deepEqual(state.issues.map(i=>i.field).sort(),['critical_failure','primary_issue_unit_id']);
  });
});
