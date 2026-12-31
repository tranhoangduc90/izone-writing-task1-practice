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
const seed={version,roundPolicy:{bounded:true,measure:true,unitRule:true,observeCycles:true,resolveUnits:true,reviewRouteReady:true},phase:'validate',round:0,issues:[],nextSteps:{E2:'Lần sau, nêu loại cây và cách giữ nước mưa.'},aiValue:{schema_version:'mock',lesson_id:'green-roofs',prompt_version:'p',oracle_version:'o',results:[row]}};
const review={target_id,accepted:false,scope:'audit',fields:['unit_audit'],problems:['Cần xác định hai chi tiết về cây và nước.']};
import request from 'supertest';
import {createReading67WebRouter} from '../src/reading-listening67/web-routes.js';
import express from 'express';
import {memoryDocs} from '../test-support/reading67-memory-docs.js';
import {createReading67Homework} from '../src/reading-listening67/web-homework.js';
import {HOMEWORK_PREFIX} from '../src/reading-listening67/web-homework-docs.js';
async function scenario(manual){
let saved=structuredClone(seed);
let reply;const prompts=[];
const run=createReading67ValidationRunner({version,chooseIssue,publicTextAllowed:()=>true,normalizeSpace:s=>s.trim(),WebGradingError:Failure,callProvider:async p=>{prompts.push(p.prompt);return {results:reply?[reply]:[],...(p.prompt.includes('hai phương án')?{rationale:'Câu không nêu đủ hai đặc điểm',evidence:'Có cây, có nước'}:{})}},supplementalJson:x=>x});

const db=new PGlite();
try {
 for (const name of ['2026-10-22-reading67-web.sql','2026-10-26-reading67-validation.sql','2026-10-22-reading67-identity.sql','2026-10-22-reading67-homework.sql','2026-12-30-reading67-dispatch.sql'])
   await db.exec(await readFile(new URL('../../docs/migrations/'+name,import.meta.url),'utf8'));
 const code='67-reading-green-roofs';
 const owner={ownerId:randomUUID(),courseId:'1124',code,version:'fixture-v1'};
 const docs=memoryDocs(code);
 const target={classId:owner.courseId,studentRef:owner.ownerId,code,version:owner.version,courseId:'classroom',courseWorkId:'work',submissionId:'sub',documentId:'doc-demo',tabId:'child'};
 const homework=createReading67Homework({db,docs,owner:{verify:async t=>t,resolve:async()=>target},
    metadata:{code,version:owner.version,homeworkLesson:78},pageBase:'https://example.test/reading-skills67/'});
 const drain=async()=>{for(let i=0;i<10;i++)if(!await homework.once())return;throw Error('Queue did not drain');};
 await homework.register(owner,target);
 await drain();
 process.env.READING67_ROUND_POLICY=JSON.stringify({[code]:{pin:'a'.repeat(64),measure:true,reviewRouteReady:true,
   version:owner.version,validation:version,dispatch:'reading67-once-v1',observeCycles:true,unitRule:true,adjudication:true,since:'2026-01-01T00:00:00.000Z'}});
 process.env.READING67_REVIEW_SUBJECT='mock-reviewer';
 const grader={prepareWeb:()=>prepared,finish:run,validationVersion:version,pins:{sha256:'a'.repeat(64),},profile:{expected_target_ids:[target_id]},inspectWeb:answers=>({parsed:{targets:[{target_id,source_text:answers.E2,source_text_original:answers.E2,observed_state:'answered'}]},completeness:{eligible_for_grading:true,filled_cells:1}})};
 let hasAuthority=true;
 const make=()=>{
   const s=createReading67WebStore({db,grader,homework});
   s.reviews.bindAuthority(async (c,o,actor)=>hasAuthority&&c===owner.courseId&&o===owner.ownerId&&actor==='mock-reviewer');
   return s;
 };
 let store=make();
 const body={answers:{E2:answer},notes:'',flags:[],annotations:[]};
 await store.save(owner,{baseRevision:0,mutationId:randomUUID(),body});
 const receipt={revision:1,requestId:randomUUID()};
 const sent=await store.submit(owner,receipt);
 let job=await store.claim();
 assert.equal(job.attemptId,sent.attemptId);
 assert.equal(await store.claim(),null);
 assert.equal(job.bounded,true);
 await assert.rejects(db.query("INSERT INTO reading_listening67.web_validation_round(call_id,job_id,phase,status) VALUES($1,$2,'initial','calling')",
   [randomUUID(),job.jobId]),/DISPATCH_RESERVATION_REQUIRED/);
 await drain();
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
 reply=proposal;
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
 await db.query("UPDATE reading_listening67.web_validation_round SET prompt_hash=repeat('f',64) WHERE call_id=$1",[id]);
 await assert.rejects(store.validation.load(job),/ledger_receipt/);
 await db.query("UPDATE reading_listening67.web_validation_round SET prompt_hash=(SELECT dispatch_budget->'slots'->6->>'promptHash' FROM reading_listening67.web_attempt WHERE id=$2) WHERE call_id=$1",[id,sent.attemptId]);
 const {state,received}=await store.validation.load(job);
 assert.equal(received.call_id,id);
 const before=prompts.length;
 await assert.rejects(invoke(state,received),{code:'AI_REPAIR_PENDING'});
 assert.equal(prompts.length,before);
 let resumed=await store.validation.load(job);
 const who=async()=>'mock-reviewer';
 const inspect=(action)=>store.reviews.inspect(owner,sent.attemptId,who,action);
 if(manual){
   reply=review;
   await assert.rejects(invoke(resumed.state),{code:'AI_VALIDATION_NEEDS_REVIEW'});
   await store.fail(job,{code:'AI_VALIDATION_NEEDS_REVIEW'});
   store=make();
   assert.equal(await store.claim(),null);
   assert.equal((await store.attempt(owner,sent.attemptId)).reviewPending,true);
   assert.equal((await store.reviews.list(owner,await who())).length,1);
   await assert.rejects(store.reviews.inspect(owner,sent.attemptId,async()=>'viewer'),/REVIEW_DENIED/);
   await assert.rejects(store.reviews.inspect({...owner,courseId:'1125'},sent.attemptId,who),/REVIEW_DENIED/);
   let active=true,subject='viewer';
   const api=express();
   api.use(createReading67WebRouter({store,content:{code,version:owner.version,type:'green-roofs'},grader,
     identity:{teacherSubject:async()=>subject,authorizeTeacher:async()=>({google_subject:subject}),member:async()=>active}}));
   const path='/teacher/reviews/'+owner.courseId+'/'+owner.ownerId+'/'+sent.attemptId;
   await request(api).get(path).expect(403);
   await request(api).get('/teacher/reviews').expect(403);
   subject=await who();
   const queue=await request(api).get('/teacher/reviews').expect(200);
   assert.equal(queue.body.cases.some(x=>x.id===sent.attemptId),true);
   // Bài không có luồng nén vẫn trả danh sách cũ, kể cả khi giao diện hỏi thêm.
   const unsupported=await request(api).get('/teacher/reviews?includeCompression=1').expect(200);
   assert.deepEqual(unsupported.body,queue.body);
   const compressionReview=Object.assign(async()=>({items:[{}, {kind:'correct'}]}),{
     candidates:async()=>[{classId:owner.courseId,studentRef:owner.ownerId,compression:true}]
   });
   const mixed=express();
   mixed.use(createReading67WebRouter({store,content:{code,version:owner.version},grader,
     sc3:{bind(){},compressionReview},
     identity:{teacherSubject:async()=>subject,authorizeTeacher:async()=>({google_subject:subject}),member:async()=>active}}));
   for(const query of ['', '?includeCompression=', '?includeCompression=0', '?includeCompression=1&includeCompression=1']){
     const legacy=await request(mixed).get('/teacher/reviews'+query).expect(200);
     assert.deepEqual(legacy.body,queue.body);
   }
   const both=await request(mixed).get('/teacher/reviews?includeCompression=1').expect(200);
   assert.equal(both.body.compressionIncluded,true);
   assert.deepEqual(both.body.cases,[...queue.body.cases,{classId:owner.courseId,studentRef:owner.ownerId,compression:true,pending:1}]);
   const {body:detail}=await request(api).get(path).expect(200);
   assert.equal(detail.review.attemptId,sent.attemptId);
   await request(api).post(path).send({}).expect(403);
   active=false;
   await request(api).get(path).expect(403);
   active=true;
   const held=await inspect();
   assert.equal(held.status,'waiting');
   const pollSql=await readFile(new URL('../scripts/reading67-alerts.sql',import.meta.url),'utf8');
   const poll=async()=>{const results=await db.exec(pollSql);return results.at(-1).rows.map(r=>r.json_build_array)};
   const initialAlerts=await poll();
   assert.equal(initialAlerts.length,1);
   assert.equal(initialAlerts[0][1],'waiting-1');
   assert.equal(initialAlerts[0].length,5);
   assert.equal(initialAlerts[0][2],code);
   assert.ok(!JSON.stringify(initialAlerts).includes(answer));
   await db.exec('BEGIN');
   try{
     await db.query("UPDATE reading_listening67.web_review_case SET data=data||$1::jsonb WHERE attempt_id=$2",
       [JSON.stringify({claimBy:Date.now()-90000000,updateBy:Date.now()-1000}),sent.attemptId]);
     assert.deepEqual((await poll()).map(a=>a[1]).sort(),['late-claim','late-update','waiting-1']);
     await db.query("UPDATE reading_listening67.web_review_alert SET status='sending' WHERE event='waiting-1'");
     assert.deepEqual((await poll()).map(a=>a[1]).sort(),['late-claim','late-update']);
     assert.equal((await db.query("SELECT status FROM reading_listening67.web_review_alert WHERE event='waiting-1'")).rows[0].status,'unknown');
   }finally{await db.exec('ROLLBACK')}
   const claim={id:randomUUID(),revision:held.revision,kind:'claim'};
   const receipt=(await request(api).post(path).set('x-izone-csrf','1').send(claim).expect(200)).body.review;
   assert.deepEqual(await inspect(claim),receipt);
   await assert.rejects(inspect({...claim,id:randomUUID()}),/STALE_REVIEW/);
   const savedDraft=await inspect({kind:'draft',id:randomUUID(),revision:receipt.revision,draft:'chưa xong'});
   store=make();
   assert.equal((await inspect()).draft,'chưa xong');
   const missing={kind:'missing',id:randomUUID(),revision:savedDraft.revision,reason:'Cần đọc thêm căn cứ đoạn E',draft:'chưa xong'};
   const report=()=>request(api).post(path).set('x-izone-csrf','1').send(missing).expect(200);
   const draft=(await report()).body.review;
   assert.deepEqual((await report()).body.review,draft);
   store=make();
   assert.equal((await inspect()).reason,'MISSING_EVIDENCE');
   assert.equal((await inspect()).draft,'chưa xong');
   const action={kind:'submit',id:randomUUID(),revision:draft.revision,reason:'Thiếu chi tiết cây bản địa và cách giữ nước',evidence:'Có cây, có nước',
     patches:[{id:'E2',field:'unit_audit',value:audit('absent').slice(0,2)}]};
   await assert.rejects(inspect({...action,evidence:'điều học viên không hề nói'}),/REVIEW_REASON/);
   const wrong=structuredClone(action);
   wrong.patches[0].value[0].student_span='không có trong bài';
   await assert.rejects(inspect(wrong));
   assert.equal((await inspect()).revision,draft.revision);
   const result=await inspect(action);
   store=make();
   assert.deepEqual(await inspect(action),result);
   job=await store.claim();
   assert.equal(job.attemptId,sent.attemptId);
   resumed=await store.validation.load(job);
   await assert.rejects(invoke(resumed.state),{code:'AI_REPAIR_PENDING'});
   resumed=await store.validation.load(job);
 }
 if(manual==='final'){
   for(const kind of ['submit','final']){
     reply=review;
     await assert.rejects(invoke(resumed.state),{code:'AI_VALIDATION_NEEDS_REVIEW'});
     await store.fail(job,{code:'AI_VALIDATION_NEEDS_REVIEW'});
     const held=await inspect();
     await inspect({id:randomUUID(),kind,revision:held.revision,reason:'Hai ý đầu còn thiếu chi tiết bắt buộc',evidence:'Có cây, có nước',
       patches:[{id:'E2',field:'unit_audit',value:kind==='submit'?proposal.unit_audit:audit('absent').slice(0,2)}]});
     store=make();job=await store.claim();
     resumed=await store.validation.load(job);
     if(kind==='submit'){
       await assert.rejects(invoke(resumed.state),{code:'AI_REPAIR_PENDING'});
       resumed=await store.validation.load(job);
     }
   }
 }
 reply=accepted;
 const {state:complete,verifiedValue}=await run(prepared,{validationState:resumed.state,
   onRound:e=>store.validation.round(job,e),onCheckpoint:s=>store.validation.checkpoint(job,s),
   authorizeFinal:f=>store.reviews.authorizeFinal(job,f)});
 assert.deepEqual(verifiedValue.results[0].unit_audit[2],audit('present')[2]);
 const result={context:{operationId:job.jobId,sourceDigest:job.inputHash},pins:grader.pins,grading:{validation:{version,reviewedHash:complete.reviewedHash},target_results:verifiedValue.results}};
 await assert.rejects(store.finish({...job,graderHash:'wrong'},result));
 if(manual==='final'){
   hasAuthority=false;
   await assert.rejects(store.finish(job,result),{code:'REVIEW_DENIED'});
   hasAuthority=true;
   process.env.READING67_REVIEW_SUBJECT='revoked';
   await assert.rejects(store.finish(job,result),{code:'REVIEW_DENIED'});
   process.env.READING67_REVIEW_SUBJECT=await who();
 }
 await db.query("UPDATE reading_listening67.web_validation_round SET status='unknown' WHERE call_id=$1",[id]);
 await assert.rejects(store.finish(job,result),/ledger_receipt/);
 assert.equal((await store.attempt(owner,sent.attemptId)).result,null);
 await db.query("UPDATE reading_listening67.web_validation_round SET status='applied' WHERE call_id=$1",[id]);
 await store.finish(job,result);
 await assert.rejects(store.finish(job,result));
 assert.equal((await inspect()).status,'document');
 assert.equal((await store.attempt(owner,sent.attemptId)).documentPending,true);
 const writes=docs.calls.write;
 docs.loseNextAck();
 await homework.once();
 await db.query("UPDATE reading_listening67.web_homework_job SET available_at=now()");
 await drain();
 assert.equal(docs.calls.write,writes+1);
 const chars=docs.get(target.documentId).chars;
 assert.ok(chars.map(c=>c.text).join('').startsWith('Chữ tay giữ nguyên\n'+HOMEWORK_PREFIX));
 assert.ok(chars.some(c=>c.style?.link?.url?.includes('attemptId='+sent.attemptId)));
 assert.equal((await inspect()).status,'closed');
 assert.equal((await store.attempt(owner,sent.attemptId)).documentPending,false);
 const outcomes=(await db.query("SELECT * FROM reading_listening67.web_homework_job WHERE event_key LIKE 'outcome:%'")).rows;
 assert.equal(outcomes.length,1);
 assert.equal(outcomes[0].status,'verified');
 assert.equal((await db.query('SELECT * FROM reading_listening67.web_result')).rows.length,1);
 assert.equal((await db.query('SELECT dispatch_budget FROM reading_listening67.web_attempt')).rows[0].dispatch_budget.slots.length,prompts.length);
 assert.equal(prompts.length,manual==='final'?10:manual?9:8);
 console.log('Green E2',manual==='final'?'final':manual?'review':'auto',prompts.length,'one verified document after lost ACK');
}finally{await db.close();}
}
const only=process.env.READING67_TEST_SCENARIO;
if(!only||only==='auto')await scenario(false);
if(!only||only==='review')await scenario(true);
if(!only||only==='final')await scenario('final');

// Run the same saved E2 audit against the observation-only and bounded policies.
// Five malformed repairs keep the first 18 calls at 7 reviews and 11 repairs.
// The final 22 calls are a single cell, alternating repair and rejection.
async function historical(mode){
 const bounded=mode!=='observe';
 let saved=structuredClone(seed);
 saved.roundPolicy={measure:true,observeCycles:mode!=='miss',bounded,resolveUnits:mode==='enabled',reviewRouteReady:true};
 const events=[], actual=[];
 let reviews=0,repairs=0;
 const invalidAt=new Set([2,3,4,5,6]);
 const run=createReading67ValidationRunner({version,chooseIssue,publicTextAllowed:()=>true,
   normalizeSpace:s=>s.trim(),WebGradingError:Failure,supplementalJson:x=>x,
   callProvider:async p=>{
     const purpose=events.at(-1).purpose;
     actual.push(purpose);
     if(purpose==='review'){
       reviews++;
       if(actual.length===8 && mode==='enabled'){
         assert.ok(!p.prompt.includes('không nêu đủ hai đặc điểm'));
         return {results:[{target_id,accepted:true,fields:[],problems:[],scope:'audit'}]};
       }
       return {results:[review]};
     }
     if(purpose==='comparison'){
       assert.equal(actual.length,7);
       return {results:[{target_id,unit_audit:[audit('absent')[0],{unit_id:'water',status:'uncertain',student_span:'nước'}]}],
         rationale:'Câu không nêu đủ hai đặc điểm',evidence:'Có cây, có nước'};
     }
     repairs++;
     const malformed=invalidAt.delete(reviews);
     const units=audit(malformed?'partial':reviews%2?'present':'absent');
     return {results:[{target_id,unit_audit:saved.issues.some(i=>i.code==='AI_UNIT_INVALID')?units.slice(0,2):units}]};
   }});
 let budget=createBudget(fake,version);
 const ledger=[];
 for(let i=0;i<=40;i++){
   try{
     const result=await run(prepared,{validationState:structuredClone(saved),
       onCheckpoint:s=>{saved=structuredClone(s);},onRound:e=>{
         if(e.status!=='calling')return;
         if(bounded){
           budget=reserve(budget,fake,ledger,e);
           ledger.push({call_id:e.callId,status:'applied',prompt_hash:e.promptHash,metadata:e});
         }
         events.push(e);
       }});
     assert.equal(mode,'enabled');
     assert.equal(result.state.phase,'complete');
     break;
   }catch(e){
     if(e.code==='AI_VALIDATION_NEEDS_REVIEW' && bounded)break;
     if(e.code!=='AI_REPAIR_PENDING')throw e;
   }
   assert.deepEqual(saved.aiValue.results[0].unit_audit[2],audit('absent')[2]);
 }
 if(!bounded){
   assert.deepEqual([actual.length,repairs,reviews],[40,22,18]);
   assert.ok(events.slice(-22).every(e=>e.targets.join()==='E2'));
 }else if(mode==='enabled'){
   assert.deepEqual(actual.slice(6),['comparison','review']);
   assert.equal(saved.phase,'complete');
 }else if(mode==='off'){
   assert.equal(actual.length,6);
   assert.equal(saved.phase,'needs_review');
 }else assert.equal(actual.length,8);
 console.log('history',mode,{calls:actual.length,repairs,reviews,comparisons:actual.filter(x=>x==='comparison').length});
}
import {createBudget,reserve} from '../src/reading-listening67/web-dispatch-budget.mjs';
const fake={id:randomUUID(),owner_id:randomUUID(),course_id:'1124',assignment_code:'green',content_version:'v1',grader_hash:'pin',input_hash:'hash'};
if(!only||only==='auto')for(const mode of ['observe','enabled','off','miss'])await historical(mode);
