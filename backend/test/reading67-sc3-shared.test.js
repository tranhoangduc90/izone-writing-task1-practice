import test from 'node:test';
import assert from 'node:assert/strict';
import {code,lesson,version,review,ids} from '../src/reading-listening67/sc3/lesson.mjs';
import {leasedGateway} from '../src/reading-listening67/sc3/shared.mjs';
import {rollout} from '../src/reading-listening67/sc3/rollout.mjs';
import {sentenceRuntime} from '../src/reading-listening67/sc3/native.mjs';
import {cardsFor} from '../src/reading-listening67/sc3/grade.mjs';
import {createJudge} from '../src/reading-listening67/sc3/semantic.mjs';

const field='l6.sc.a.level1';
const active={transaction:fn=>fn(active),query:async(_,args)=>{
 assert.deepEqual(args,['job',code,version,'claim']);
 return {rows:[{course_id:'class',remaining_ms:120000}]};
}};
const make=send=>leasedGateway(active,['class'],send).forJob('job','claim');
const sample={k:'A',lesson,row:{id:field,value:'Áp lực',sample:'Bài trả lời mẫu đầy đủ'}};
const response=payload=>{
 const {student}=JSON.parse(payload.prompt.slice(payload.prompt.indexOf('{"type"')));
 const text=JSON.stringify({evidence:student,score:95,good:'Em đã tóm tắt đúng ý chính và giữ lại mối liên hệ giữa các ý.'});
 return {gatewayMeta:{model_id:payload.model_id,thinking_level:'medium',worker:'a',dispatcher_worker:'b',usage:{total_tokens:50}},
  candidates:[{content:{parts:[{text:'\x60\x60\x60json\n'+text+'\n\x60\x60\x60'}]}}]};
};

test('SC3 giữ chế độ cũ và từ chối lớp ngoài quyền',()=>{
 const config={homework:{enabled:true},allowedClassIds:['class']};
 const run=plan=>rollout({config:{...config,sentenceCompletion:plan},content:{code,version:lesson.version}});
 assert.equal(run({mode:'off'}),null);
 assert.deepEqual(run({mode:'review',courses:['class']}),{courses:['class'],resumeCourses:[],reviewOnly:true});
 assert.throws(()=>run({mode:'shared',courses:['outside']}),/SC3_SCOPE/);
 assert.throws(()=>run({mode:'capped',courses:['class']}),/SC3_TRANSPORT/);
});

test('SC3 từ chối tác vụ hết hạn, sai lớp, ngoài bốn ô và gửi trùng',async()=>{
 let count=0;
 const send=p=>{count++;return response(p)};
 for(const rows of [[],[{course_id:'other'}]]){
  const gateway=leasedGateway({query:async()=>({rows})},['class'],send);
  await assert.rejects(createJudge(gateway.forJob('job','claim'))(sample),/SC3_LEASE/);
 }
 const io=make(send),spec={prompt:'{"type":"demo","student":"abc"}',maxOutputTokens:2048};
 for(const id of ['l6.sc.q20.answer','l6.sc.q20.supporter_evidence','l6.sc.q19.paraphrase','l6.sc.c.level1'])
  await assert.rejects(io.reserve(id,1,spec),/SC3_SCOPE/);
 await io.reserve(field,1,spec);
 await assert.rejects(io.reserve(field,1,spec),/SC3_SCOPE/);
 const payload={prompt:spec.prompt,model_id:'gemini-3.6-flash',thinking_level:'medium',generation_config:{max_output_tokens:2048}};
 await io.post(payload,[field,1]);
 await assert.rejects(io.post(payload,[field,1]),/SC3_TICKET/);
 assert.equal(count,1);
});

test('SC3 nhận JSON trong Markdown, cần hai lần đồng thuận và nguồn hợp lệ',async()=>{
 let n=0;
 assert.equal((await createJudge(make(p=>{n++;return response(p)}))(sample)).kind,'correct');
 assert.equal(n,2);
 for(const bad of [{worker:null},{thinking_level:'low'},{usage:{}},{model_id:'other'}]){
  const io=make(p=>{const r=response(p);Object.assign(r.gatewayMeta,bad);return r});
  await assert.rejects(createJudge(io)(sample),/AI_OUTCOME_UNKNOWN/);
 }
 n=0;
 const io=make(p=>{n++;const r=response(p);r.candidates[0].content.parts[0].text='ngoài JSON';return r});
 await assert.rejects(createJudge(io)(sample),/AI_VALIDATION_NEEDS_REVIEW/);
 assert.equal(n,4);
});

test('SC3 chấm đúng bốn ô, chỉ gọi lại ô thay đổi, lỗi giữ điểm và thẻ chờ kiểm',async()=>{
 let prior,grader,n=0,offline=false;
 const db={query:async()=>({rows:prior?[{data:prior}]:[]})};
 const gateway=leasedGateway(active,['class'],p=>{n++;if(offline)throw Error('offline');return response(p)});
 sentenceRuntime({db,reading67AnswerFingerprint:()=>'',createReading67WebStore:o=>{grader=o.grader;return {}},createReading67WebWorker:()=>({})},
  {courses:['class'],gateway,docs:{enqueue(){},status(){}}});
 const f=Object.fromEntries(ids.map(id=>[id,'sai']));
 for(const q of lesson.questions)f[q.targets.answer]=review.answers[q.number][0];
 for(const k of ['A','B'])for(const r of review.assess(k,{}))f[r.id]=r.sample;
 const run=()=>grader.finish(grader.prepareWeb({...f},'job'),{leaseToken:'claim'});
 prior=await run();
 assert.equal(n,8);
 assert.deepEqual(prior.grading.summary,{correct:4,total:4});
 assert.equal(cardsFor(prior).length,6);
 assert.equal(prior.feedback[field].source,'ai');
 f[field]='Viết lại';offline=true;
 const r=await run();
 assert.equal(n,9);
 assert.deepEqual(r.changed,[field]);
 assert.equal(r.feedback[field].kind,'pending');
 assert.equal(r.feedback[field].guide,true);
 assert.deepEqual(r.grading.summary,{correct:4,total:4});
 assert.equal(prior.feedback[field].kind,'correct');
});

test('SC3 gợi ý đúng mức, giữ ngưỡng và không chép lời giải',async()=>{
 for(const [score,kind] of [[49,'incorrect'],[50,'partial'],[84,'partial'],[85,'correct']]){
  const value={score,evidence:sample.row.value,good:'Em đã nêu được khó khăn.',issue:'Còn thiếu ví dụ.',ask:'Tác giả kể chuyện gì?'};
  const result=await createJudge(make(p=>{
   const r=response(p);
   r.candidates[0].content.parts[0].text=JSON.stringify(value);return r;
  }))(sample);
  assert.equal(result.kind,kind);
  assert.equal(Boolean(result.coaching.good),score>=50);
  assert.equal(Boolean(result.coaching.ask),score<85);
  assert.equal(result.hint.includes('Đọc đoạn A'),score<85);
 }
 for(const issue of ['injury','<b>test</b>','Câu mẫu trọn vẹn']){
  const input={...sample,row:{...sample.row,sample:'Câu mẫu trọn vẹn'}};
  const judge=createJudge(make(p=>{
   const r=response(p);
   r.candidates[0].content.parts[0].text=JSON.stringify({score:12,evidence:input.row.value,issue,ask:'Em tìm lại ý nào?'});
   return r;
  }));
  await assert.rejects(judge(input),/AI_VALIDATION_NEEDS_REVIEW/);
 }
});

test('SC3 chỉ đưa mẫu vào đúng lượt và giữ thẻ cũ',()=>{
 const feedback=Object.fromEntries(ids.map(id=>[id,{id,kind:'correct',value:'đã làm',streak:0}]));
 const row=feedback[field];
 Object.assign(row,{kind:'partial',hint:'Lời cũ',streak:1,sample:'Mẫu riêng'});
 const read=()=>cardsFor({feedback})[4].rows[0];
 const old=read();
 assert.equal(old.hint,'Lời cũ');
 assert.equal(old.coaching,undefined);
 row.coaching={good:'Điểm tốt',issue:'Thiếu ý',ask:'injury?',sample:'Không công bố'};
 assert.equal(read().sample,undefined);
 assert.equal(read().coaching.sample,undefined);
 assert.equal(read().coaching.ask,'______?');
 row.streak=2;
 assert.equal(read().sample,'Mẫu riêng');
 assert.equal(old.sample,undefined);
});


test('SC3 không tính phản hồi thiếu hướng dẫn hay lộ mẫu vào hai lần đồng thuận',async()=>{
 for(const malformed of [{},{issue:'Ap luc thi dau',ask:'Vi du minh hoa?'}]){
  const answers=[malformed,{issue:'Chưa nêu ví dụ.',ask:'Chuyện gì xảy ra?'},{good:'Đủ ý.'},{good:'Ý đầu đúng.',issue:'Thiếu ý.',ask:'Ý gì?'}];
  const scores=[20,20,95,75];
  const judge=createJudge(make(p=>{
   const r=response(p);
   r.candidates[0].content.parts[0].text=JSON.stringify({score:scores.shift(),evidence:sample.row.value,...answers.shift()});
   return r;
  }));
  await assert.rejects(judge({...sample,row:{...sample.row,id:'l6.sc.a.level2',sample:'Áp lực thi đấu → ví dụ minh họa.'}}),/AI_VALIDATION_NEEDS_REVIEW/);
 }
});

test('SC3 xác minh đúng lượt sát lúc gửi, giữ chỗ cũ không cho gửi lại',async()=>{
 const spec={prompt:'demo',maxOutputTokens:2048};
 const payload={prompt:spec.prompt,model_id:'gemini-3.6-flash',thinking_level:'medium',anh_minh_hoa:'',
  generation_config:{candidate_count:1,response_mime_type:'application/json',max_output_tokens:2048}};
 for(const mode of ['shared','capped'])for(const reason of ['expired','replaced','aborted','delayed','staleReply']){
  const ac=new AbortController();
  let sent=0,live=true,owner='claim',checks=0;
  const send=async()=>{sent++;throw Error('unexpected dispatch')};
  const db={transaction:fn=>fn(db),async query(sql,args){
   if(sql.includes('web_job')){
    checks++;
    assert.match(sql,/j\.lease_token=\$4/);
    assert.match(sql,/lease_until>clock_timestamp\(\)/);
    assert.equal(sql.includes('55 seconds'),mode==='shared');
    assert.deepEqual(args,['job',code,version,'claim']);
    if(reason==='delayed'&&mode==='shared'&&checks===2)ac.abort();
    const final=checks===(mode==='shared'?2:3);
    assert.equal(sql.includes('FOR UPDATE OF j NOWAIT'),final);
    const remaining_ms=reason==='staleReply'&&final?0:120000;
    return {rows:live&&owner===args[3]?[{course_id:'class',remaining_ms}]:[]};
   }
   if(sql.startsWith('SELECT * FROM sc3_ai_budget'))return {rows:[{hold:1500,ceiling:9000}]};
   if(sql.startsWith('SELECT COALESCE'))return {rows:[{used:0,uncertain:0}]};
   if(sql.startsWith('INSERT INTO sc3_ai_request'))return {rows:[{ticket:args[1]}]};
   assert.match(sql,/^UPDATE sc3_ai_request/);
   if(reason==='delayed')live=false;
   return {rows:[{ticket:args[0]}]};
  }};
  const gateway=mode==='shared'?leasedGateway(db,['class'],send):rollout({db,send,content:{code,version:lesson.version},
   config:{allowedClassIds:['class'],homework:{enabled:true},sentenceCompletion:{mode,courses:['class'],batch:'sc3-test'}}}).gateway;
  const io=gateway.forJob('job','claim');
  await io.reserve(field,1,spec);
  if(reason==='expired')live=false;
  if(reason==='replaced')owner='replacement';
  if(reason==='aborted')ac.abort();
  await assert.rejects(io.post(payload,[field,1],ac.signal),/SC3_LEASE|INELIGIBLE|DISPATCH/);
  await assert.rejects(io.post(payload,[field,1],ac.signal),/SC3_TICKET|DISPATCH/);
  assert.equal(sent,0);
 }
});

test('SC3 hạn mức chỉ gửi một lần, nhả khóa trước khi chờ và ghi đúng biên nhận',async()=>{
 let locked=false,owner='claim',requests=0,writes=0,checks=0;
 const db={async transaction(fn){
  assert.equal(locked,false);locked=true;
  try{return await fn(db)}finally{locked=false}
 },async query(sql,args){
  if(sql.includes('web_job')){
   checks++;
   assert.match(sql,/j\.status='processing' AND j\.lease_token=\$4 AND j\.lease_until>clock_timestamp\(\) AND a\.assignment_code=\$2 AND a\.content_version=\$3/);
   assert.deepEqual(args,['job',code,version,'claim']);
   assert.equal(sql.endsWith('FOR UPDATE OF j NOWAIT'),locked);
   return {rows:owner===args[3]?[{course_id:'class',remaining_ms:90000}]:[]};
  }
  if(sql.startsWith('SELECT * FROM sc3_ai_budget'))return {rows:[{hold:1500,ceiling:9000}]};
  if(sql.startsWith('SELECT COALESCE'))return {rows:[{used:0,uncertain:0}]};
  writes++;
  return {rows:[{ticket:args[0]}]};
 }};
 const send=async req=>{
  requests++;assert.equal(locked,true);assert.equal(JSON.stringify(req).includes('claim'),false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(locked,false);
  return {gatewayMeta:{operation_id:req.ticket,model_id:req.model,thinking_level:'medium',provider:'google',
   fallback_used:false,attempts:[{status:'success'}]},usageMetadata:{promptTokenCount:4,totalTokenCount:7,candidatesTokenCount:3}};
 };
 const {gateway}=rollout({db,send,content:{code,version:lesson.version},config:{allowedClassIds:['class'],
  homework:{enabled:true},sentenceCompletion:{mode:'capped',courses:['class'],batch:'sc3-test'}}});
 const spec={prompt:'test',maxOutputTokens:2048};
 for(const token of [undefined,'',123]){
  await assert.rejects(gateway.forJob('job',token).reserve(field,1,spec),/INELIGIBLE/);
 }
 assert.equal(checks,0);
 owner='other';
 await assert.rejects(gateway.forJob('job','claim').reserve(field,1,spec),/INELIGIBLE/);
 assert.equal(writes,0);
 owner='claim';
 const io=gateway.forJob('job','claim'),ticket=await io.reserve(field,1,spec);
 const payload={prompt:'test',model_id:'gemini-3.6-flash',thinking_level:'medium',anh_minh_hoa:'',
  generation_config:{candidate_count:1,response_mime_type:'application/json',max_output_tokens:2048}};
 const signal=new AbortController().signal;
 await io.post(payload,[field,1],signal);
 await io.record({id:field,ticket,tokens:7,elapsed:5});
 await assert.rejects(io.post(payload,[field,1],signal),/DISPATCH/);
 assert.deepEqual({requests,writes,checks},{requests:1,writes:3,checks:4});
});
