import assert from 'node:assert/strict';
import {createReading67WebStore} from '../src/reading-listening67/web-store.js';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {memoryDocs} from '../test-support/reading67-memory-docs.js';
import {createReading67Homework} from '../src/reading-listening67/web-homework.js';
import {HOMEWORK_PREFIX} from '../src/reading-listening67/web-homework-docs.js';
import {boundedGrader} from '../src/reading-listening67/sc3/bounded.mjs';
import {createGrader} from '../src/reading-listening67/sc3/grade.mjs';
import {lesson,ids,review,version,code,pins} from '../src/reading-listening67/sc3/lesson.mjs';
import {reading67AnswerFingerprint} from '../src/reading-listening67/web-grader.js';
import {createReading67WebWorker} from '../src/reading-listening67/web-store.js';
const rubric=await readFile(new URL('../src/reading-listening67/sc3/bounded-rubric.mjs',import.meta.url),'utf8');
const prior=await readFile(new URL('../src/reading-listening67/sc3/semantic.mjs',import.meta.url),'utf8');
assert.ok(rubric.includes(prior.slice(prior.indexOf('const compression'),prior.indexOf('const manual'))));
const db=new PGlite();
try {
 for (const name of ['2026-10-22-reading67-web.sql','2026-10-26-reading67-validation.sql','2026-10-22-reading67-identity.sql','2026-10-22-reading67-homework.sql','2026-12-30-reading67-dispatch.sql'])
   await db.exec(await readFile(new URL('../../docs/migrations/'+name,import.meta.url),'utf8'));

 const owner={ownerId:randomUUID(),courseId:'1124',code,version:lesson.version};
 const scope={...owner,version};
 const docs=memoryDocs(code);
 const target={classId:owner.courseId,studentRef:owner.ownerId,code,version:owner.version,courseId:'classroom',courseWorkId:'work',submissionId:'sub',documentId:'doc-demo',tabId:'child'};
 const homework=createReading67Homework({db,docs,owner:{verify:async t=>t,resolve:async()=>target},
    metadata:{code,version:owner.version,homeworkLesson:78},pageBase:'https://example.test/reading-skills67/'});
 const drain=async()=>{for(let i=0;i<10;i++)if(!await homework.once())return;throw Error('Queue did not drain');};
 await homework.register(owner,target);
 await drain();

 process.env.READING67_ROUND_POLICY=JSON.stringify({[code]:{sc3:{pin:pins.sha256,measure:true,reviewRouteReady:true,
   version,validation:'sc3-confirm-v1',dispatch:'reading67-once-v1',adjudication:true,since:'2026-01-01T00:00:00.000Z'}}});
 process.env.READING67_REVIEW_SUBJECT='mock-reviewer';
 const ctx={db,reading67AnswerFingerprint};
 const f=Object.fromEntries(ids.map(id=>[id,id.endsWith('.location')?'A':id.endsWith('.diagnostic')?'Tích cực':'ví dụ thử']));
 for(const q of lesson.questions)f[q.targets.answer]=review.answers[q.number][0];
 const id='l6.sc.a.level1';
 f[id]='Emma rút lui vì chịu nhiều áp lực';
 const calls=new Set(),good='Em đã tìm được ví dụ về vận động viên trong đoạn đầu.',issue='Còn thiếu nguyên nhân.',ask='Em đọc lại xem điều gì xảy ra với cô ấy?';
 const send=async(job,lease,prompt,callId)=>{
  assert.ok(job&&lease&&!calls.has(callId));
  calls.add(callId);
  const evidence=f[id],reason='Đối chiếu chi tiết ở đoạn A';
  const payload=calls.size<9?(calls.size===1?{score:60,evidence,good,issue,ask}:
   {score:96,evidence:calls.size===2?evidence:'ví dụ thử',good,issue:'',ask:''}):
   {results:[{target_id:id,evidence,reason,...(calls.size===9?{verdict:'partial',good,issue,ask}:{accepted:false})}]};
  if(calls.size>=10)assert.ok(!prompt.includes(reason));
  return {candidates:[{content:{parts:[{text:JSON.stringify(payload)}]}}]};
 };
 const grader=boundedGrader(ctx,createGrader({...ctx,judge:()=>assert.fail('legacy')}),send);
 const store=createReading67WebStore({db,grader,jobScope:{code,version},afterSubmit:()=>assert.fail('early docs'),
   afterBoundedFinish:homework.sc3.enqueue,resultSummary:r=>r.grading.summary});
 let allowed=true;
 store.reviews.bindAuthority(async(c,o,subject)=>allowed&&c===owner.courseId&&o===owner.ownerId&&subject==='mock-reviewer');
 const errors=[];
 const tick=()=>createReading67WebWorker({store,grader,passLease:true,onError:e=>errors.push(e)}).tick();
 await store.save(scope,{baseRevision:0,mutationId:randomUUID(),body:{answers:f,notes:'',flags:[],annotations:[]}});
 const sent=await store.submit(scope,{revision:1,requestId:randomUUID()});
 assert.equal(sent.bounded,true);
 await tick();
 assert.equal(errors.at(-1)?.code,'AI_VALIDATION_NEEDS_REVIEW',String(errors.at(-1)?.stack));
 assert.equal(calls.size,10);
 const inspect=action=>store.reviews.inspect(scope,sent.attemptId,async()=>'mock-reviewer',action);
 const held=await inspect();
 assert.deepEqual(held.fields.map(x=>x.id),Array(4).fill(id));
 await inspect({id:randomUUID(),kind:'claim',revision:held.revision});
 for(const [i,kind] of ['submit','submit','final'].entries()){
  const current=await inspect();
  const row={verdict:'partial',good,issue,ask:['Chi tiết nào giải thích việc rút lui?','Vì sao cô phải rút lui?',ask][i]};
  const action={id:randomUUID(),kind,revision:current.revision,reason:'Cần đọc lại chi tiết giải thích việc rút lui',evidence:'Emma rút lui',
   patches:current.fields.map(({id,field})=>({id,field,value:row[field]}))};
  await assert.rejects(inspect({...action,patches:[...action.patches,{id,field:'score',value:4}]}));
  await inspect(action);
  assert.equal((await store.attempt(scope,sent.attemptId)).result,null);
  assert.equal((await db.query("SELECT 1 FROM reading_listening67.web_homework_job WHERE event_key LIKE 'sc3:%'")).rows.length,0);
  await tick();
 }
 const result=await store.attempt(scope,sent.attemptId);
 assert.equal(result.status,'done',String(errors.at(-1)?.stack));
 assert.equal(calls.size,12);
 assert.deepEqual(result.progress,{correct:4,total:4});
 assert.equal(result.result.feedback[id].kind,'partial');
 assert.equal(result.result.feedback[id].source,'review');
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
 const outcomes=(await db.query("SELECT * FROM reading_listening67.web_homework_job WHERE event_key LIKE 'sc3:%'")).rows;
 assert.equal(outcomes.length,1);
 assert.equal(outcomes[0].status,'verified');
 assert.equal((await db.query('SELECT * FROM reading_listening67.web_result')).rows.length,1);
 assert.equal((await db.query('SELECT dispatch_budget FROM reading_listening67.web_attempt')).rows[0].dispatch_budget.slots.length,calls.size);

 console.log('SC3 bounded: 8+2+2, final after two checks, ONE WORD ONLY 4/4, Docs verified once');
}finally{await db.close()}
