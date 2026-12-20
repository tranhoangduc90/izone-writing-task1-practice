import test from 'node:test';
import assert from 'node:assert/strict';
import { createPausedLearnerReader } from '../src/reading-listening67/classroom-cta-discovery.js';
import { createClassroomCtaProducer } from '../src/reading-listening67/classroom-cta-pipeline.js';
import { createK67SpeakingCta } from '../src/reading-listening67/classroom-cta-speaking.js';

const scope = { courseId:'100', courseWorkId:'200', classCode:'IC2353', assignmentCode:'67-speaking-paraphrase', deliveryMode:'docs_cta' };
const id = 'fixture_document_123456789012345';
const source = studentId => ({ documentId:id+studentId, classroom:{ courseId:'100', courseworkId:'200', submissionId:studentId, classCode:'IC2353', studentId } });

test('Only a positive hold excludes delivery, and a return needs no Classroom revision',async()=>{
  let registration='on_hold';
  const readPaused=createPausedLearnerReader({async query(sql,args){
    assert.deepEqual(args,['100']);
    return {rows:[{student:'400',registration},{student:'401',registration:'on_going'}]};
  }});
  const shared=[],writing=[],log=[];
  const run=createClassroomCtaProducer({ readPaused, ownsScope:async()=>true, withScanLock:fn=>fn(), log:r=>log.push(r),
    discover:async()=>({courseId:'100', sources:['400','401','402'].map(source), counts:{}, speaking:[]}),
    store:{async sourceBatch({sources}){
      shared.push(sources.map(s=>s.classroom.studentId));
      return {sources:sources.map(s=>({...s.classroom,documentId:s.documentId,saved:true,ctaNeeded:false}))};
    }},
    recordOtherSources:async(_,sources)=>writing.push(sources.map(s=>s.classroom.studentId))
  });
  assert.equal((await run(scope)).counts.pausedCopies,1);
  registration='on_going';
  await run(scope);
  assert.deepEqual(shared,[['401','402'],['400','401','402']]);
  assert.deepEqual(writing,shared);
  assert.equal(log.filter(r=>r.outcome==='on_hold').length,1);
});
test('Duplicate document is still rejected before exclusion',async()=>{
  const run=createClassroomCtaProducer({ownsScope:async()=>true,withScanLock:f=>f(),readPaused:async()=>new Set(['400']),
    discover:async()=>({courseId:'100',sources:[source('400'),source('400')]})});
  await assert.rejects(run(scope),/CTA_DOCUMENT_SOURCE_CONFLICT/);
});
test('Mapping outage is never reported as a hold',async()=>{
  await assert.rejects(createPausedLearnerReader({query:async()=>{throw Error('offline');}})('100'),/offline/);
});
test('Speaking keeps full inventory but skips paused writes', async()=>{
  let locked=0;
  const submissions=[{id:'300',userId:'400',documentId:id}];
  const service=createK67SpeakingCta({ownsScope:async()=>true,readPaused:async()=>new Set(['400']),
    lockDocument:async()=>{locked++;},api:{sync:async input=>{
      assert.deepEqual(input.submissions,submissions);
      return {pending:[{...scope,documentId:id,classroomSubmissionId:'300'}]};
    }}});
  const result=await service.reconcile(scope,{...scope,status:'snapshot',classroomState:'PUBLISHED',submissions},1);
  assert.equal(result.status,'done');
  assert.equal(result.verified,0);
  assert.equal(locked,0);
});

import { createHash } from 'node:crypto';
import { enrollmentOverview, updateActivationAlerts, updateActivationCases } from '../src/reading-listening67/classroom-cta-activation.js';
test('A held copy closes its own incident only, without erasing evidence or masking a return',async()=>{
  const hash=id=>createHash('sha256').update(JSON.stringify(['100',id])).digest('hex');
  const accounts=new Map([['a',hash('400')],['b',hash('401')]]);
  const item={...scope,product:'reading_homework',expected:2,observed:2,copies:2,verified:0,review:2,
    targets:['a','b'].map(key=>({key,status:'review',reason:'DOC_TARGET_CHANGED'}))};
  const state={};
  async function poll(holds){
    const rows=await enrollmentOverview([item],accounts,async()=>new Set(holds));
    updateActivationCases(state,rows,accounts,0,()=>{});
    updateActivationAlerts(state,rows,0,()=>{});
    return rows[0];
  }
  await poll([]);
  assert.equal(state.cases.length,2);
  assert.equal((await poll(['400'])).review,1);
  assert.equal(state.cases.length,1);
  assert.equal(state.alerts.length,1);
  await poll(['400','401']);
  assert.equal(state.cases.length,0);
  assert.equal(state.alerts.length,0);
  await poll([]);
  assert.equal(state.cases.length,2);
  assert.equal(item.targets[0].status,'review');
  item.targets[1].status='running';
  item.targets[1].overdue=true;
  assert.equal((await poll(['400'])).unknown,1);
});

test('A transfer excludes only the former class and ends on re-enrollment', async () => {
  let status = 'transferred';
  const read = createPausedLearnerReader({async query(sql,[course]) {
    return {rows:[{student:'400',registration:course==='100'?status:'on_going'},
      {student:'401',registration:null},{student:'402',registration:'cancelled'}]};
  }});
  assert.deepEqual([...await read('100')], ['400']);
  assert.deepEqual([...await read('101')], []);
  status='on_going';
  assert.deepEqual([...await read('100')], []);
});

test('Transfers and holds have separate counters, unlinked learners remain visible', async () => {
  const readPaused=createPausedLearnerReader({async query(){
    return {rows:[{student:'400',registration:'transferred'},{student:'401',registration:'on_hold'}]};
  }});
  const events=[], kept=[];
  const run=createClassroomCtaProducer({readPaused,ownsScope:async()=>true,withScanLock:f=>f(),
    log:r=>events.push(r),discover:async()=>({courseId:'100',sources:['400','401','402'].map(source),counts:{},speaking:[]}),
    store:{async sourceBatch({sources}){
      kept.push(...sources.map(s=>s.classroom.studentId));
      return {sources:sources.map(s=>({...s.classroom,documentId:s.documentId,saved:true,ctaNeeded:false}))};
    }}});
  const {counts}=await run(scope);
  assert.deepEqual(kept,['402']);
  assert.equal(counts.pausedCopies,1);
  assert.equal(counts.transferredCopies,1);
  assert.deepEqual(events.filter(x=>x.stage==='enrollment').map(x=>[x.outcome,x.count]),[['on_hold',1],['transferred',1]]);
});

test('Confirmed withdrawal requires same class, exact event and a single current match', async () => {
  const item={course:'100',student:'400',class:'800',contact:'900',stamp:'2026-12-17 00:00:00+00'};
  let matches=[{}],checks=0;
  const read=createPausedLearnerReader({async query(sql,args) {
    if (args.length===1) return {rows:[{student:'401',registration:'dropped'}]};
    assert.deepEqual(args,['100','800','900',item.stamp,'400']);
    checks++;
    return {rows:matches};
  }},[item]);
  assert.equal((await read('101')).size,0);
  assert.equal(checks,0);
  assert.deepEqual([...await read('100')],['400']);
  assert.equal((await read('100')).dropped.has('400'),true);
  matches=[];
  assert.equal((await read('100')).size,0);
  matches=[{},{}];
  assert.equal((await read('100')).size,0);
  assert.throws(()=>createPausedLearnerReader({},[item,{...item,student:'402'}]),/CONFLICT/);
  assert.throws(()=>createPausedLearnerReader({},[{...item,student:''}]),/INVALID/);
});

test('Confirmed teacher alias is excluded only in the selected course across shared and Writing delivery',async()=>{
  const item={course:'100',student:'110000000000000000001'};
  const pool={query:async()=>({rows:[]})};
  const readPaused=createPausedLearnerReader(pool,[],[item]);
  const aliases=await readPaused('100');
  assert.equal(aliases.has(item.student),true);
  assert.equal(aliases.teachers.has(item.student),true);
  assert.equal((await readPaused('101')).has(item.student),false);
  assert.equal((await createPausedLearnerReader(pool,[],[])('100')).has(item.student),false);
  const roster=[item.student,...Array.from({length:20},(_,i)=>String(i+400))];
  const delivered=[],writing=[],logs=[];
  const run=createClassroomCtaProducer({readPaused,ownsScope:async()=>true,withScanLock:f=>f(),log:x=>logs.push(x),
    discover:async()=>({courseId:'100',sources:roster.map(source),counts:{},speaking:[]}),
    store:{async sourceBatch({sources}){
      delivered.push(...sources.map(s=>s.classroom.studentId));
      return {sources:sources.map(s=>({...s.classroom,documentId:s.documentId,saved:true,ctaNeeded:false}))};
    }},recordOtherSources:async(_,sources)=>writing.push(...sources.map(s=>s.classroom.studentId))});
  const result=await run(scope);
  assert.deepEqual(delivered,roster.slice(1));
  assert.deepEqual(writing,delivered);
  assert.equal(result.counts.teacherCopies,1);
  assert.equal(result.counts.pausedCopies,undefined);
  assert.equal(logs.filter(e=>e.outcome==='teacher_account').length,1);
  assert.ok(!JSON.stringify(logs).includes(item.student));
  assert.throws(()=>createPausedLearnerReader(pool,[],[item,item]),/CONFLICT/);
  for(const bad of [null,{},[{course:'*',student:'400'}],[{course:'100',student:400}]]){
    assert.throws(()=>createPausedLearnerReader(pool,[],bad),/INVALID/);
  }
});
