import test from 'node:test';
import assert from 'node:assert/strict';
import {code,lesson,version,review,ids} from '../src/reading-listening67/sc3/lesson.mjs';
import {leasedGateway} from '../src/reading-listening67/sc3/shared.mjs';
import {rollout} from '../src/reading-listening67/sc3/rollout.mjs';
import {sentenceRuntime} from '../src/reading-listening67/sc3/native.mjs';
import {cardsFor} from '../src/reading-listening67/sc3/grade.mjs';
import {createJudge} from '../src/reading-listening67/sc3/semantic.mjs';

const field='l6.sc.a.level1';
const active={query:async(_,args)=>{
 assert.deepEqual(args,['job',code,version]);
 return {rows:[{course_id:'class'}]};
}};
const make=send=>leasedGateway(active,['class'],send).forJob('job');
const sample={k:'A',lesson,row:{id:field,value:'Áp lực',sample:'Ví dụ'}};
const response=payload=>{
 const {student}=JSON.parse(payload.prompt.slice(payload.prompt.indexOf('{"type"')));
 const text=JSON.stringify({evidence:student,score:95,reason:'Đủ ý.'});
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
  await assert.rejects(createJudge(gateway.forJob('job'))(sample),/SC3_LEASE/);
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
 const run=()=>grader.finish(grader.prepareWeb({...f},'job'));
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
