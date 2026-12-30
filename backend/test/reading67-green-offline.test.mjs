import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadGreenRoofsGrader} from '../src/reading-listening67/web-green-roofs-grader.js';
import {sha256,reading67AnswerFingerprint} from '../src/reading-listening67/web-grader.js';

const ids=[...'abcde'].flatMap(p=>[1,2].map(l=>'l4.paragraph.'+p+'.level_'+l));
const all=[...ids,...[10,11,12,13].map(n=>'l4.mcq.q'+n+'.answer')];
const config={schema_version:'fixture',lesson_id:'l4',model:{name:'demo',thinking:'medium'},
 layout_profiles:{current_dropdown_v2:{expected_cells:14,minimum_required:12,expected_target_ids:all}},
 targets:Object.fromEntries(all.map(id=>[id,{grade_mode:ids.includes(id)?'semantic':'exact_group_member',oracle:{official_answer:'demo'}}]))};
const jsCode='const CONFIG='+JSON.stringify(config)+';const isPlaceholder=v=>!v.trim();'+
 'const deterministicGrade=gate=>({semantic_targets:gate.parsed.targets.slice(0,10).map(t=>({target_id:t.target_id,student_response:t.source_text})),deterministic_results:gate.parsed.targets.slice(10).map(t=>({target_id:t.target_id,verdict:t.source_text?"correct":"missing",error_code:null}))});const graded = deterministicGrade()';
const snapshot=JSON.stringify({id:'eLNxnBxWjHgsgDsX',versionId:'demo',nodes:[
 {name:'Chấm deterministic exact',parameters:{jsCode}},
 {name:'AI chính',parameters:{url:'https://ducizone.ddns.net/demo-disabled'}}]});
const oracle={core_units:[{id:'rain',text:'Giữ nước mưa'}],secondary_required_units:[],optional_units:[],critical_failures:[],required_relation:{applicable:false},economy_applicable:false};
const definition=JSON.stringify({code:'67-reading-green-roofs',sourceHash:sha256(snapshot),version:'demo',auditRules:'fixture',
 targets:ids.map(id=>({id,oracle:{...oracle,economy_applicable:id===ids[6]}}))});
const answers=Object.fromEntries(all.map(id=>[id,ids.includes(id)?'Giữ nước mưa.':'A']));
const audit=()=>({schema_version:'reading_compression_audit_v1',lesson_id:'l4',prompt_version:'demo',oracle_version:'demo',results:ids.map(target_id=>({
 target_id,unit_audit:[{unit_id:'rain',status:'present',student_span:'Giữ nước mưa'}],
 relation_status:'not_applicable',economy_status:target_id===ids[6]?'adequate':'not_applicable',
 critical_failure:null,primary_issue_unit_id:null,proposed_error_code:null,why_student_wrong:''}))});
const wrap=value=>({gatewayMeta:{model_id:'demo',thinking_level:'medium',worker:'offline',dispatcher_worker:'offline'},
 candidates:[{finishReason:'STOP',content:{parts:[{text:typeof value==='string'?value:JSON.stringify(value)}]}}]});

test('Green Roofs adapter with synthetic oracle and isolated provider',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'reading-green-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const snapshotPath=join(dir,'fixture.json'),auditPath=join(dir,'audit.json');
 await writeFile(snapshotPath,snapshot);await writeFile(auditPath,definition);
 let response,calls;
 const grader=await loadGreenRoofsGrader({snapshotPath,auditPath,expectedSha256:sha256(snapshot),auditSha256:sha256(definition),provider:async p=>{calls.push(p.prompt);return wrap(response)},fetchImpl:()=>assert.fail('network')});
 const prep=grader.prepareWeb(answers,'demo-operation');
 const source=reading67AnswerFingerprint(prep.gate.parsed);
 const initial={version:grader.validationVersion,phase:'initial',issues:[],round:0,approved:{},
   inputFingerprint:grader.validationIdentity('demo-operation',source),roundPolicy:{unitRule:true,measure:true,strictJson:true}};
 assert.equal(initial.inputFingerprint,sha256(JSON.stringify({operationId:'demo-operation',source,grader:grader.pins.sha256})));
 let state;
 const invoke=s=>grader.finish(prep,{validationState:s,onCheckpoint:async v=>{state=structuredClone(v)}});
 for(const [size,eligible] of [[11,false],[12,true],[13,true]])await t.test('completion '+size,()=>{
   const values=Object.fromEntries(Object.entries(answers).slice(0,size));
   assert.equal(grader.inspectWeb(values).completeness.eligible_for_grading,eligible);
 });
 await t.test('initial check, independent review, result and replay',async()=>{
   calls=[];response=audit();
   await assert.rejects(invoke(initial),{code:'AI_REPAIR_PENDING'});
   assert.equal(state.phase,'review');assert.match(calls[0],/Không dùng partial/);
   response={results:ids.map(target_id=>({target_id,accepted:true,scope:'audit',fields:[],problems:[]}))};
   const result=await invoke(state);
   assert.equal(result.grading.target_results.length,14);
   assert.ok(result.grading.target_results.every(t=>t.verdict==='correct'));
   assert.equal(state.phase,'complete');
   assert.deepEqual((await invoke(state)).grading,result.grading);assert.equal(calls.length,2);
 });
 await t.test('different operation refused before provider',async()=>{
   calls=[];await assert.rejects(invoke({...initial,inputFingerprint:grader.validationIdentity('other',source)}),{code:'VALIDATION_INPUT_MISMATCH'});
   assert.equal(calls.length,0);
 });
 for(const [name,mutate,code] of [
    ['unit partial',r=>r.unit_audit[0].status='partial','AI_UNIT_INVALID'],
    ['wrong quote',r=>r.unit_audit[0].student_span='nắng','AI_EVIDENCE_INVALID'],
    ['code from other rubric',r=>r.proposed_error_code='ROLE_WRONG','AI_ERROR_CODE_INVALID'],
    ['close code',r=>r.proposed_error_code='meaning_partial','AI_ERROR_CODE_INVALID'],
    ['extra field',r=>r.next_step='added','AI_FIELDS_INVALID'],
    ['absent with quote',r=>r.unit_audit[0].status='absent','AI_EVIDENCE_INVALID']
 ])await t.test(name,async()=>{
   calls=[];response=audit();mutate(response.results[9]);
   await assert.rejects(invoke(initial),{code:'AI_REPAIR_PENDING'});
   assert.equal(state.phase,'repair');assert.ok(state.issues.some(i=>i.targetId===ids[9]&&i.code===code));
 });
 await t.test('D1 economy rejection requires feedback and a next step',async()=>{
   calls=[];response=audit();response.results[6].economy_status='too_close_to_source';
   await assert.rejects(invoke(initial),{code:'AI_REPAIR_PENDING'});
   assert.equal(state.decisions[ids[6]].error_code,'ECONOMY');
   assert.ok(state.issues.some(i=>i.code==='AI_NEXT_STEP_INVALID'));
 });
 for(const [name,transform] of [['frame',s=>'```json\n'+s+'\n```'],['duplicate',s=>s.replace('"status":','"status":"absent","status":')]])
   await t.test(name,async()=>{
    calls=[];response=transform(JSON.stringify(audit()));
    await assert.rejects(invoke(initial),{code:'AI_REPAIR_PENDING'});
    assert.equal(state.issues[0].code,'AI_RESPONSE_INVALID');
   });
});
