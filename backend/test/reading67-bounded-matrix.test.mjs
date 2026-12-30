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
const flags={bounded:true,reviewRouteReady:true,observeCycles:true,resolveUnits:true,strictJson:true,measure:true,codeRules:true,focusedRepair:true};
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
  const answer=lesson_id==='l3'?'A device converts salt water to clean water':'A positive response depends on available resources';
  const targets=[{target_id,source_text:answer,source_text_original:answer}];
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

  if(name==='The Desolenator'){
    await scenario('Historical shape 17 repairs 3 reviews before bounded policy',async()=>{
      delete state.roundPolicy;
      await step(value({...wrong,error_code:'FOREIGN'}));
      for(let i=0;i<14;i++)await step({results:[{target_id,error_code:'FOREIGN'+i}]});
      await step({results:[{target_id,error_code:'ROLE'}]});
      for(const feedback of ['Em cần chỉ ra điểm khác biệt trong vai trò của đoạn.','Em hãy phân biệt chức năng của bộ phận và bước xử lý.']){
        await step({results:[{target_id,accepted:false,fields:['feedback'],problems:['Nhận xét chưa gắn với vai trò của đoạn văn.']}]});
        await step({results:[{target_id,feedback}]});
        assert.equal(state.value.results[0].verdict,'partial');
        assert.equal(state.value.results[0].error_code,'ROLE');
      }
      const done=await step({results:[approved]},null);
      const calls=events.filter(x=>x.status==='calling');
      assert.equal(calls.filter(x=>x.phase==='repair').length,17);
      assert.equal(calls.filter(x=>x.phase==='review').length,3);
      assert.equal(done.feedback.T.status,'partial');
      assert.equal(providerCalls,21);
    });
    await scenario('One malformed correction recovered, locked verdict unchanged',async()=>{
      await step(value({...wrong,error_code:'UNSUPPORTED'}));
      await step({other:true});
      assert.equal(state.phase,'repair');
      await step({results:[{target_id,error_code:'ROLE'}]});
      const done=await step({results:[approved]},null);
      assert.equal(done.feedback.T.status,'partial');
      assert.equal(providerCalls,4);
    });
  }
  await cases({scenario,step,value,yes:correct,no:wrong,accept:approved,answer,field:'feedback',
    get:()=>state,put:s=>state=s,log:()=>events,version:grader.validationVersion,cta:true,name,actual:()=>providerCalls});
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

  await cases({scenario,step,value,yes:ok,no:missing,accept:reviewed,answer,field:'why_student_wrong',
    get:()=>state,put:s=>state=s,log:()=>events,version,cta:false,name:lesson_id,actual:()=>calls.length});
});

import {randomUUID} from 'node:crypto';
import {createBudget,reserve} from '../src/reading-listening67/web-dispatch-budget.mjs';
import {openCase,actOnCase} from '../src/reading-listening67/web-review-case.mjs';
async function cases({scenario,step,value,yes,no,accept,answer,field,get,put,log,version,cta,name,actual}){
 const next='Lần sau, đối chiếu chi tiết trong câu trả lời với bằng chứng trong đoạn.';
 const comments=['Em chưa xác định được chi tiết được nhắc đến trong đoạn.',
 'Em còn thiếu điều kiện để giải thích ý của tác giả.',
 'Em chưa nêu rõ chi tiết phân biệt giữa hai nhận định.',
 'Em đang nhầm ý chính với ví dụ đi kèm.',
 'Em chưa chỉ rõ bằng chứng liên quan trong câu trả lời.'];
 const reject={...accept,accepted:false,fields:[field],problems:['Lý do chưa chỉ ra đúng chi tiết cần sửa.']};
 const approval={results:[accept]};
 const rejection={results:[reject]};
 const patch=i=>({results:[{target_id,[field]:comments[i]}]});
 const judge={...patch(2),rationale:'Cần phân biệt hai căn cứ đã cho trong bài.',evidence:answer};
 const verdict=cta?'partial':'incorrect';
 const check=()=>{
   const calls=log().filter(e=>e.status==='calling');
   assert.equal(actual(),calls.length);
   assert.ok(calls.length<=12);
   assert.ok(calls.filter(e=>e.part==='judge').length<=1);
   return calls;
 };
 const record={id:randomUUID(),owner_id:randomUUID(),course_id:'07',assignment_code:name,content_version:'demo',input_hash:'i',grader_hash:'p'};
 let ledger,budget;
 const onRound=e=>{
   if(e.status==='calling'){
     budget=reserve(budget,record,ledger,e);
     ledger.push({call_id:e.callId,prompt_hash:e.promptHash,metadata:e,status:'calling'});
   }else if(ledger.length)ledger.at(-1).status=e.status==='received'?'applied':e.status;
   log().push(e);
 };
 const send=(v,err=pending,opts={})=>step(v,err,{onRound,...opts});
 const testCase=async(group,fn)=>scenario(group,async()=>{
   ledger=[];budget=createBudget(record,version);
   await fn();
   assert.equal(check().length,budget.slots.length);
 });
 const begin=async(row=no)=>{
   await send(value(row));
   if(!cta&&row!==yes&&get().phase==='repair')await send({results:[{target_id,next_step:next}]});
   assert.equal(get().phase,'review');
 };
 const finish=async(expected=verdict)=>{
   const res=await send(approval,null);
   assert.equal(get().phase,'complete');
   assert.equal(cta?res.feedback.T.status:res.state.decisions.T.verdict,expected);
 };
 const conflict=async()=>{
   await begin();
   await send(rejection);
   await send(patch(0));
   await send(rejection);
   assert.equal(get().comparison.entries[0].field,field);
   await send(judge);
   assert.equal(get().phase,'review');
 };
 const clock=Date.parse('2027-01-08T11:00:00+07:00');
 const actor={authorized:true,subject:'operator',attemptId:record.id,final:true};
 const hold=async()=>{
   await conflict();
   await send(rejection,held);
   return openCase(get(),record.id,'job',clock,held);
 };
 const act=(c,kind,index=3,who=actor)=>{
   const action={id:randomUUID(),revision:c.revision,kind,patches:[{id:target_id,field,value:comments[index]}],reason:'Bổ sung đúng chi tiết trong bài.',evidence:answer};
   const {candidate,next}=actOnCase(c,get(),budget,who,action,clock+300);
   put(candidate);
   return next;
 };
 await testCase('N1 exact success and immutable approval',async()=>{await begin(yes);await finish('correct');assert.equal(actual(),2);});
 await testCase('N2 gap with a concrete next step',async()=>{await begin();await finish();assert.equal(check().at(-1).part,'normal');});
 await testCase('N3 same learner valid alternative feedback',async()=>{await begin({...no,[field]:comments[2]});await finish();assert.equal((get().aiValue??get().value).results[0][field],comments[2]);});
 await testCase('P1 revised explanation approved',async()=>{await begin();await send(rejection);await send(patch(0));await finish();});
 await testCase('P2 second distinct criterion can progress',async()=>{await begin();await send(rejection);await send(patch(0));
   await send({results:[{...reject,problems:['Cần tách cụm từ phủ định khỏi ý chính.']}]});assert.ok(!get().comparison);
   await send(patch(1));await finish();});
 await testCase('P3 repair next step only',async()=>{await begin();await send({results:[{...reject,fields:['next_step']}]});
   await send({results:[{target_id,next_step:'Lần sau, gạch chân cụm từ chỉ quan hệ trước khi viết lại.'}]});await finish();});
 await testCase('L1 independent confirmation after a single comparison',async()=>{await conflict();await finish();assert.deepEqual(check().slice(-2).map(e=>e.part),['judge','verify']);});
 await testCase('L2 unchanged rejection stops before another send',async()=>{await begin();await send(rejection);await send({results:[{target_id,[field]:no[field]}]},held);assert.equal(get().phase,'needs_review');});
 await testCase('L3 missed signal and 137 wrong codes',async()=>{
   const key=cta?'error_code':'proposed_error_code';await send(value({...no,[key]:'FOREIGN'}));
   for(let i=1;i<8;i++)await send({results:[{target_id,[key]:'invalid'+i}]});
   for(let i=0;i<137;i++)await send({results:[{target_id,[key]:'invalid-'+i}]},held);
   assert.equal(actual(),8);
 });
 await testCase('S1 mixed duplicate and valid id',async()=>{await send(value(yes,no),held);assert.equal(get().phase,'needs_review');});
 await testCase('S2 bad response schema then recover',async()=>{await send({schema_version:'bad'});assert.equal(get().phase,'repair');await send({results:[yes]});await finish('correct');});
 await testCase('S3 locked evidence in a feedback patch',async()=>{await begin();await send(rejection);await send({results:[{...patch(0).results[0],...(cta?{verdict:'correct'}:{unit_audit:yes.unit_audit})}]},held);assert.equal(get().phase,'needs_review');});
 await testCase('I1 stale case after claim',async()=>{const c=await hold(),claimed=act(c,'claim');assert.throws(()=>act({...claimed,revision:c.revision},'draft',3,{...actor,authorized:false}),/REVIEW_DENIED/);
   assert.throws(()=>act(claimed,'claim'),/CASE_TAKEN/);});
 await testCase('I2 cannot take another submission',async()=>{const c=await hold();assert.throws(()=>act(c,'claim',3,{...actor,attemptId:randomUUID()}),/REVIEW_DENIED/);});
 await testCase('I3 restart after verified proposal',async()=>{await conflict();put(JSON.parse(JSON.stringify(get())));await finish();assert.equal(check().filter(e=>e.part==='judge').length,1);});
 await testCase('R1 manual revision validated and accepted',async()=>{const c=await hold();act(act(c,'claim'),'submit');await send(null);await finish();assert.equal(check().at(-1).part,'human');});
 await testCase('R2 rejected revision does not restart adjudication',async()=>{const c=await hold();act(act(c,'claim'),'submit');await send(null);await send(rejection,held);assert.equal(get().phase,'needs_review');});
 await testCase('R3 two human checks exhausted, authorized final only',async()=>{
   let c=act(await hold(),'claim');
   for(const n of [3,4]){
    c=act(c,'submit',n);await send(null);await send(rejection,held);c=openCase(get(),record.id,'job',clock+900,held,c);
   }
   assert.throws(()=>act(c,'submit',2),/REVIEW_LIMIT/);
   assert.throws(()=>act(c,'final',2,{...actor,final:false}),/REVIEW_LIMIT/);
   act(c,'final',2);const count=actual();
   await send(null,null,{authorizeFinal:async f=>f.subject===actor.subject});
   assert.equal(actual(),count);assert.equal(get().phase,'complete');
 });
}
