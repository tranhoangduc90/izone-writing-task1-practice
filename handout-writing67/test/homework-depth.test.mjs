import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createStore,postgresAdapter} from '../src/store.mjs';
import {createService} from '../src/service.mjs';
import {dashboardProjection} from '../src/dashboard.mjs';
import {requiredFields} from '../src/workflow.mjs';

const lesson={activity:'lesson11',number:11,topic:'Discuss rail and wider roads.',classes:['fixture'],
  promptVersion:'lesson11-rubric-ideas-first-test',handoutMode:'two-bodies-v1',preparationMode:'ideas-first-v1',
  workflowMode:'whole-chain-v1',bodies:[{body:1},{body:2}]};
const target={activity:'lesson11',assignmentId:'hw-classroom-writing-lesson11-223344-334455',contentVersion:1,
  classRef:'classroom-223344',studentRef:'115106eb-5148-49cb-8eae-123456789abc'};
const approved={resultStatus:'passed',feedback:'Lập luận nêu được tác động dài hạn.'};
const base={chosenSolution:'Đường tàu và tàu điện ngầm',body1_idea1:'Mở đường có thể khiến nhiều người lái xe hơn',
  body2_idea1:'Tàu chở được nhiều người',body2_idea2:'Tàu không chiếm mặt đường'};
async function fixture(t){
  const db=new PGlite();
  t.after(()=>db.close());
  for(const name of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+name,import.meta.url),'utf8'));
  const store=createStore(db);
  const service=createService({store,roster:async()=>[],secret:'fixture-key-for-lesson-11-only-long-key',lessons:{lesson11:lesson}});
  const {session:{ref},token}=await service.openClassroomGuidedWriting(target);
  const read=()=>service.read(ref,token);
  const input=async fields=>({requestId:crypto.randomUUID(),baseVersion:(await read()).version,...fields});
  const save=async responses=>service.save(ref,token,await input({responses}));
  const check=async(section,bodyIndex)=>service.check(ref,token,await input({section,bodyIndex}));
  const complete=async(section,result=approved)=>{
    const [job]=await service.claim();
    assert.equal(job.section,section);
    await service.complete({...job,result});
    return job;
  };
  const pass=async(section,b,responses)=>{
    await save(responses);
    await check(section,b);
    return complete(section);
  };
  const vocab=async(b,keys)=>{
    const words=[{phrase:'journey time',meaningVi:'thời gian đi lại'},{phrase:'traffic volume',meaningVi:'lưu lượng xe'}];
    const job=await complete(null,Object.fromEntries(keys.split(' ').map(k=>[k,words])));
    assert.equal(job.bodyIndex,b);
  };
  const first=async()=>{
    await pass('outline',0,base);
    await pass('body1_topic',1,{body1_topicSentence:'Mở đường chỉ giải tỏa ùn tắc trước mắt.'});
    await pass('body1_si1',1,{body1_a1:'Đường rộng giúp đi nhanh hơn',body1_x1:'Nhiều người bỏ xe buýt để lái ô tô',body1_b1:'Lượng xe tăng khiến đường tắc trở lại'});
  };
  return {service,store,ref,token,read,input,save,check,complete,pass,vocab,first};
}

test('Bài 11 chỉ nới Thân 1 ở Homework và không tự miễn khi đã Check Ý 1',async t=>{
  const h=await fixture(t);
  assert.ok(requiredFields(lesson,'outline').includes('body1_idea2'));
  await h.save({...base,body2_idea2:''});
  await assert.rejects(h.check('outline',0),/EMPTY_RESPONSE/);
  await h.first();
  assert.equal((await h.read()).bodies[1].idea2Open,true);
  assert.equal((await h.read()).bodies[2].idea2Open,false);
  await assert.rejects(h.check('body2_depth',2),/CHECK_INVALID|STEP_LOCKED/);
  assert.equal((await h.service.readClassroomGuidedWritingOutline(target)).approved,false);
  await h.save({body1_a2:'nháp cần giữ'});
  const request=await h.input({section:'body1_depth',bodyIndex:1});
  try{
    process.env.HANDOUT67_PAUSE_DEPTH='lesson11';
    assert.equal((await h.read()).depthPaused,true);
    await assert.rejects(h.service.check(h.ref,h.token,request),/DEPTH_PAUSED/);
  }finally{delete process.env.HANDOUT67_PAUSE_DEPTH;}
  const ack=await h.service.check(h.ref,h.token,request);
  assert.equal((await h.service.check(h.ref,h.token,request)).jobRef,ack.jobRef);
  await assert.rejects(h.check('body1_depth',1),/STEP_LOCKED/);
  await assert.rejects(h.check('body1_si2',1),/STEP_LOCKED/);
  await h.complete('body1_depth',{resultStatus:'needs_revision',feedback:'Em hãy làm rõ vì sao người đi xe buýt đổi sang ô tô.'});
  assert.equal((await h.read()).steps.body1_si1.status,'passed');
  await h.check('body1_depth',1);
  await h.complete('body1_depth');
  await h.vocab(1,'A1 X1 B1');
  await h.pass('body2_topic',2,{body2_topicSentence:'Tàu giúp giảm ùn tắc bền vững.'});
  for(const n of [1,2])await h.pass('body2_si'+n,2,Object.fromEntries(['a','x','b'].map(k=>['body2_'+k+n,'Nội dung '+k+n])));
  await h.vocab(2,'A1 X1 B1 A2 X2 B2');
  const current=(await h.service.openClassroomGuidedWriting(target)).session;
  assert.equal(current.responses.body1_a2,'nháp cần giữ');
  assert.equal(current.completed,true);
  assert.notEqual(current.steps.body1_si2.status,'passed');
  const out=await h.service.readClassroomGuidedWritingOutline(target);
  assert.equal(out.approved,true);
  assert.equal(out.steps.body1_depth.approval.source,'ai');
  const dashboard=dashboardProjection(await h.store.read(h.ref));
  assert.equal(dashboard.state,'complete');
  assert.equal(dashboard.passed,dashboard.totalSections);
  assert.equal(dashboard.filled,dashboard.totalFields);
  assert.deepEqual(dashboard.oneIdeaBodies,[1]);
  assert.notEqual(dashboard.stepStates.body1_si2.status,'passed');
  try {
    process.env.HANDOUT67_PAUSE_DEPTH='*';
    assert.equal((await h.read()).completed,true);
    assert.equal((await h.service.readClassroomGuidedWritingOutline(target)).approved,true);
    assert.equal((await h.service.check(h.ref,h.token,request)).jobRef,ack.jobRef);
  }finally{delete process.env.HANDOUT67_PAUSE_DEPTH;}
  for(const k of ['idea2','a2','x2','b2'])assert.ok(!Object.hasOwn(out.responses,'body1_'+k));
  assert.equal(out.responses.body2_idea2,base.body2_idea2);
  await h.service.revise(h.ref,h.token,await h.input({action:'useTwo',bodyIndex:1}));
  assert.equal((await h.read()).responses.body1_a2,'nháp cần giữ');
  assert.equal((await h.service.readClassroomGuidedWritingOutline(target)).approved,false);
  assert.equal((await h.read()).vocabulary.body1,undefined);
  assert.equal((await h.read()).vocabulary.body2.status,'ready');
});
