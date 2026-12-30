import assert from 'node:assert/strict';
import {createReading67ValidationRunner} from '../src/reading-listening67/web-validation-runner.js';
import {createReading67WebStore} from '../src/reading-listening67/web-store.js';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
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
const seed={version,roundPolicy:{measure:true,unitRule:true,observeCycles:true,resolveUnits:true,reviewRouteReady:true},phase:'validate',round:0,issues:[],nextSteps:{E2:'Lần sau, nêu loại cây và cách giữ nước mưa.'},aiValue:{schema_version:'mock',lesson_id:'green-roofs',prompt_version:'p',oracle_version:'o',results:[row]}};
const review={target_id,accepted:false,scope:'audit',fields:['unit_audit'],problems:['Cần xác định hai chi tiết về cây và nước.']};
async function scenario(resolvable){
let saved=structuredClone(seed);
let reply;const prompts=[];
const run=createReading67ValidationRunner({version,chooseIssue,publicTextAllowed:()=>true,normalizeSpace:s=>s.trim(),WebGradingError:Failure,callProvider:async p=>{prompts.push(p.prompt);return {results:reply?[reply]:[]}},supplementalJson:x=>x});

const db=new PGlite();
try {
 for (const name of ['2026-10-22-reading67-web.sql','2026-10-26-reading67-validation.sql'])
   await db.exec(await readFile(new URL('../../docs/migrations/'+name,import.meta.url),'utf8'));
 const owner={ownerId:'mock-A',courseId:'demo',code:'green',version:'v1'};
 const docs=new Map();
 const homework={start:async()=>{},submitted:async()=>{},outcome:async(tx,scope,key)=>{
   assert.deepEqual(scope,owner);
   const rows=(await tx.query('select a.id,r.data from reading_listening67.web_attempt a join reading_listening67.web_result r on r.attempt_id=a.id where a.owner_id=$1 and a.assignment_code=$2',[scope.ownerId,scope.code])).rows;

   if(!resolvable){assert.equal(rows.length,0);return}
   assert.equal(rows.length,1);assert.equal(rows[0].id,sent.attemptId);
   assert.equal(docs.has(key),false);docs.set(key,rows[0]);
 }};
 const grader={validationVersion:version,pins:{sha256:'test-pin'},profile:{expected_target_ids:[target_id]},inspectWeb:answers=>({parsed:{targets:[{target_id,source_text:answers.E2,source_text_original:answers.E2,observed_state:'answered'}]},completeness:{eligible_for_grading:true,filled_cells:1}})};
 const make=()=>createReading67WebStore({db,grader,homework});
 let store=make();
 const body={answers:{E2:answer},notes:'',flags:[],annotations:[]};
 await store.save(owner,{baseRevision:0,mutationId:randomUUID(),body});
 const receipt={revision:1,requestId:randomUUID()};
 const sent=await store.submit(owner,receipt);
 let job=await store.claim();
 assert.equal(job.attemptId,sent.attemptId);
 assert.equal(await store.claim(),null);
 const invoke=(state,recoveredRound)=>run(prepared,{validationState:state,recoveredRound,onRound:e=>store.validation.round(job,e),onCheckpoint:s=>store.validation.checkpoint(job,s)});
 const proposal={target_id,unit_audit:[audit('absent')[0],{unit_id:'water',status:'uncertain',student_span:'nước'}]};
 const accepted={target_id,accepted:true,fields:[],problems:[],scope:'audit'};
 const answers=[null,review,{target_id,unit_audit:audit('present')},review,{target_id,unit_audit:audit('partial')},{target_id,unit_audit:audit('absent').slice(0,2)},review];
 for(const item of answers){
   reply=item;
   await assert.rejects(invoke(saved),{code:'AI_REPAIR_PENDING'});
   saved=(await store.validation.load(job)).state;
 }
 assert.deepEqual(saved.comparison.units,['tree','water']);
 reply=resolvable?proposal:null;
 await assert.rejects(run(prepared,{validationState:saved,onRound:async e=>{
   await store.validation.round(job,e);
   if(e.status==='received') throw Error('fixture: interrupted after receipt');
 },onCheckpoint:()=>assert.fail('unexpected checkpoint')}),/interrupted after receipt/);
 const seventh=(await db.query('select call_id,metadata,status from reading_listening67.web_validation_round where job_id=$1 and round_no=7',[job.jobId])).rows;
 assert.equal(seventh.length,1);
 const [{call_id:id,metadata,status}]=seventh;
 assert.equal(status,'received');
 assert.equal(metadata.purpose,'comparison');
 assert.deepEqual(metadata.targets,['E2']);
 assert.deepEqual(metadata.fields,['unit_audit.tree','unit_audit.water']);
 assert.ok(!JSON.stringify(metadata).includes(answer));
 const oldJob=job;
 await db.query("UPDATE reading_listening67.web_job SET lease_until=now()-interval '1 second' WHERE id=$1",[job.jobId]);
 store=make();await store.recoverExpired();job=await store.claim();
 assert.equal(job.jobId,oldJob.jobId);
 await assert.rejects(store.validation.checkpoint(oldJob,saved),{code:'JOB_LEASE_NOT_OWNED'});
 const {state,received}=await store.validation.load(job);
 assert.equal(received.call_id,id);
 const before=prompts.length;
 if(!resolvable){
   await assert.rejects(invoke(state,received),{code:'AI_VALIDATION_NEEDS_REVIEW'});
   store=make();
   const held=await store.validation.load(job);
   assert.equal(held.state.phase,'needs_review');
   assert.equal(held.received,undefined);
   assert.deepEqual(Object.values(held.state.comparedUnits),[id,id]);
   await assert.rejects(invoke(held.state),{code:'AI_VALIDATION_NEEDS_REVIEW'});
   assert.equal(prompts.length,before);
   await store.fail(job,{code:'AI_VALIDATION_NEEDS_REVIEW'});
   assert.equal(await store.claim(),null);
   assert.equal((await store.submit(owner,receipt)).status,'needs_review');
   assert.equal((await db.query('select * from reading_listening67.web_result')).rows.length,0);
   assert.equal((await db.query('select * from reading_listening67.web_attempt')).rows.length,1);
   return;
 }
 await assert.rejects(invoke(state,received),{code:'AI_REPAIR_PENDING'});
 assert.equal(prompts.length,before);
 const resumed=await store.validation.load(job);
 assert.equal(resumed.state.phase,'review');assert.ok(!resumed.received);
 assert.equal(docs.size,0);
 reply=accepted;
 const {state:complete,verifiedValue}=await invoke(resumed.state);
 const result={context:{operationId:job.jobId,sourceDigest:job.inputHash},pins:grader.pins,grading:{validation:{version,reviewedHash:complete.reviewedHash},target_results:verifiedValue.results}};
 await assert.rejects(store.finish({...job,graderHash:'wrong'},result));
 await store.finish(job,result);
 await assert.rejects(store.finish(job,result));
 assert.equal((await store.submit(owner,receipt)).attemptId,sent.attemptId);
 assert.equal(docs.size,1);
 assert.deepEqual(docs.get(job.jobId+':'+version+':complete').data,result);
 const rounds=(await db.query('SELECT status FROM reading_listening67.web_validation_round WHERE job_id=$1',[job.jobId])).rows;
 assert.equal(rounds.length,8);assert.ok(rounds.every(r=>r.status==='applied'));
 console.log('E2 PASS 8 applied, one attempt, one result, one mock document');
} finally {await db.close()}

}
await scenario(true);
await scenario(false);
