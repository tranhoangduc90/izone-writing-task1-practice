import assert from 'node:assert/strict';
import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';
class Failure extends Error {constructor(code,status,details){super(code);Object.assign(this,{code,status,details})}}
 function chooseIssue(audit,oracle){
  if(audit.critical_failure||audit.unit_audit.some(u=>u.status==='contradicted'))return {verdict:'incorrect',error_code:'MEANING_WRONG'};
  const present=audit.unit_audit.filter(u=>u.status==='present').length;
  if(!present)return {verdict:'incorrect',error_code:'MEANING_MISSING'};
  if(audit.relation_status==='wrong')return {verdict:'incorrect',error_code:'RELATION_WRONG'};
  if(present<audit.unit_audit.length)return {verdict:'partial',error_code:'MEANING_PARTIAL'};
  if(oracle.required_relation.applicable&&audit.relation_status!=='correct')return {verdict:'partial',error_code:'RELATION_MISSING'};
  if(oracle.economy_applicable&&audit.economy_status!=='adequate')return {verdict:'partial',error_code:'ECONOMY'};
  return {verdict:'correct',error_code:null};
 }
const target_id='E2',answer='Có cây, có nước và giúp cách nhiệt mùa hè.';
const units=['tree','water','summer'];
const oracle={core_units:units.map((id,i)=>({id,text:['Cây bản địa','Giữ nước mưa','Cách nhiệt mùa hè'][i]})),optional_units:[],secondary_required_units:[],critical_failures:[],required_relation:{applicable:false},economy_applicable:false};
const profile={ai_schema_version:'mock',lesson_id:'green-roofs',prompt_version:'p',oracle_version:'o',structured_oracles:{E2:oracle},error_codes:['MEANING_PARTIAL']};
const prepared={graded:{semantic_targets:[{target_id,student_response:answer}],stability_decision_profile:profile},prompt:{prompt:'mock'}};
const audit=status=>units.map((unit_id,i)=>({unit_id,status:i===2?'present':status,student_span:i===2?'cách nhiệt mùa hè':status==='present'?['cây','nước'][i]:null}));
const row={target_id,unit_audit:audit('absent'),relation_status:'not_applicable',economy_status:'not_applicable',critical_failure:null,primary_issue_unit_id:null,proposed_error_code:null,why_student_wrong:'Em nhắc cây và nước nhưng còn thiếu loại cây và cách giữ nước mưa.'};
const version='green-roofs-validation-20261029-v1';
let saved={version,roundPolicy:{measure:true,unitRule:true,observeCycles:true,resolveUnits:true,reviewRouteReady:true},phase:'validate',round:0,issues:[],nextSteps:{E2:'Lần sau, nêu loại cây và cách giữ nước mưa.'},aiValue:{schema_version:'mock',lesson_id:'green-roofs',prompt_version:'p',oracle_version:'o',results:[row]}};
const review={target_id,accepted:false,scope:'audit',fields:['unit_audit'],problems:['Cần xác định hai chi tiết về cây và nước.']};
let reply;const prompts=[],events=[];
const run=createReading67ValidationRunner({version,chooseIssue,publicTextAllowed:()=>true,normalizeSpace:s=>s.trim(),WebGradingError:Failure,callProvider:async p=>{prompts.push(p.prompt);return {results:reply?[reply]:[]}},supplementalJson:x=>x});
async function step(r,phase){
 reply=r;
 await assert.rejects(run(prepared,{validationState:structuredClone(saved),onRound:e=>events.push(e),onCheckpoint:s=>{saved=structuredClone(s)}}),{code:'AI_REPAIR_PENDING'});
 const a=saved.aiValue.results[0].unit_audit;
 console.log(saved.round,saved.phase,a.map(u=>u.status),saved.issues.map(i=>i.code));
 assert.equal(saved.phase,phase);
 assert.deepEqual(a[2],audit('absent')[2]);
}
await step(null,'review');
await step(review,'repair');
await step({target_id,unit_audit:audit('present')},'review');
await step(review,'repair');
await step({target_id,unit_audit:audit('partial')},'repair');
assert.equal(saved.issues.filter(i=>i.code==='AI_UNIT_INVALID').length,2);
await step({target_id,unit_audit:audit('absent').slice(0,2)},'review');
await step(review,'repair');
assert.equal(saved.round,6);
assert.deepEqual(saved.comparison.units,['tree','water']);
const checkpoint=structuredClone(saved);
const proposal={target_id,unit_audit:[audit('absent')[0],{unit_id:'water',status:'uncertain',student_span:'nước'}]};
const accepted={target_id,accepted:true,fields:[],problems:[],scope:'audit'};
async function advance(value,options={}){
 reply=value;
 return run(prepared,{validationState:structuredClone(saved),onRound:e=>events.push(e),onCheckpoint:s=>{saved=structuredClone(s)},...options});
}
async function expectHeld(value){
 await assert.rejects(advance(value),{code:'AI_VALIDATION_NEEDS_REVIEW'});
 assert.equal(saved.phase,'needs_review');
 const calls=prompts.length;
 await assert.rejects(advance(accepted),{code:'AI_VALIDATION_NEEDS_REVIEW'});
 assert.equal(prompts.length,calls);
}
await step(proposal,'review');
assert.equal(saved.comparison,undefined);
assert.equal(Object.keys(saved.comparedUnits).length,2);
const data=JSON.parse(prompts.at(-1).split('<DATA>')[1].split('</DATA>')[0]);
assert.deepEqual(data.locked_units,[audit('present')[2]]);
assert.deepEqual(data.allowed_unit_ids,['tree','water']);
assert.equal(data.alternatives.length,2);
const receipt=events.filter(e=>e.purpose==='comparison');
assert.equal(receipt.length,1);
assert.deepEqual(receipt[0].targets,['E2']);
assert.deepEqual(receipt[0].fields,['unit_audit.tree','unit_audit.water']);
assert.ok(!JSON.stringify(receipt).includes(answer));
const after=structuredClone(saved);
const done=await advance(accepted);
assert.equal(done.state.phase,'complete');
assert.equal(done.state.decisions.E2.verdict,'partial');
assert.equal(done.verifiedValue.results[0].unit_audit[2].status,'present');
assert.equal(prompts.filter(p=>p.includes('hai phương án')).length,1);
saved=structuredClone(after);
await expectHeld(review);
for (const bad of [null,{...proposal,unit_audit:audit('present')},{...proposal,target_id:'D1'},{...proposal,unit_audit:audit('partial').slice(0,2)},{...proposal,unit_audit:audit('absent').slice(0,2)}]){
 saved=structuredClone(checkpoint);
 await expectHeld(bad);
}
saved=structuredClone(checkpoint);
const before=prompts.length;
await assert.rejects(advance(null,{recoveredRound:{phase:'repair',call_id:'received-7',response:{results:[proposal]}}}),{code:'AI_REPAIR_PENDING'});
assert.equal(prompts.length,before);
assert.equal(saved.phase,'review');
assert.equal(saved.lastCallId,'received-7');
assert.equal((await advance(accepted)).state.phase,'complete');
console.log('PASS E2: review, held, restart, recovery, locked unit');
