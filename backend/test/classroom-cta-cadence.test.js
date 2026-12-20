import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createK67CtaRuntime} from '../src/reading-listening67/classroom-cta-runtime.js';
import {createCtaCadence,createScheduleLedger,createInventoryMemo,classroomRequestInfo} from '../src/reading-listening67/classroom-cta-cadence.js';
import {createCtaGoogleFetch} from '../src/reading-listening67/classroom-cta-google-quota.js';

import {createCtaActivation} from '../src/reading-listening67/classroom-cta-activation.js';
import {activationKey} from '../src/reading-listening67/classroom-cta-activation-store.js';

const minute=60_000;
test('rollout is a temporary scheduling filter, never an allow list and never authorizes a class',()=>{
  assert.equal(createCtaCadence('off'),null);
  assert.equal(createCtaCadence(undefined),null);
  for(const invalid of ['','on','all,123','pilot:0','pilot:any','group:100','1'])
    assert.throws(()=>createCtaCadence(invalid),/CADENCE_INVALID/);
  const pilot=createCtaCadence('pilot:821');
  assert.ok(pilot.includes('821'));
  assert.ok(!pilot.includes('822'));
  const initial=createCtaCadence('group:25'),next=createCtaCadence('group:50');
  const ids=Array.from({length:500},(_,i)=>String(i+800));
  const selected=ids.filter(initial.includes);
  assert.ok(selected.length>90&&selected.length<166);
  assert.ok(selected.every(next.includes));
  assert.ok(ids.every(createCtaCadence('all').includes));
});

test('main schedule changes only the assigned group and manual checks still run immediately',async()=>{
  let now=0;
  const called=[];
  const courses=['821','822'].map(courseId=>({courseId,classCode:'IC'+courseId}));
  const run=async value=>{
    const slots=new Set();
    const runtime=createK67CtaRuntime({
      cadence:createCtaCadence(value),clock:()=>now,
      nativeStore:{withSlot:async(t,f)=>{
        if(slots.has(+t))return {status:'already_run'};
        slots.add(+t);return f(+t);
      },ownership:async()=>1},
      readSpeakingScopes:async()=>({ok:true,assignments:[]}),listScope:async({classCode})=>({courses:courses.filter(c=>!classCode||classCode===c.classCode),missing:[]}),
      produce:async c=>{called.push(c.courseId);return {status:'done',speaking:[]};},
    });
    for(const slot of [0,15,30,45]){now=slot*minute;await runtime.tick();}
    return runtime;
  };
  await run('off');
  assert.equal(called.length,8);called.length=0;
  const pilot=await run('pilot:821');
  assert.equal(called.filter(id=>id==='821').length,2);
  assert.equal(called.filter(id=>id==='822').length,4);
  await pilot.manual({classCode:'IC821'});
  assert.equal(called.at(-1),'821');called.length=0;
  const all=await run('all');
  assert.equal(called.length,4);
  assert.equal(all.schedulePeriod,30*minute);
});

test('three-minute discovery survives a restart, a skipped minute, and incomplete inventory',()=>{
  const cadence=createCtaCadence('all');
  let state={},now=0;
  const read=()=>createScheduleLedger(cadence,state,()=>now);
  assert.ok(read().headDue('500'));
  assert.ok(read().headDue('500'),'no checkpoint until all pages verified');
  read().sawHead('500');
  assert.ok(!read().headDue('500'));
  state=structuredClone(state);
  const seen=[];
  for(let step=1;step<=15;step++){
    now=step*minute;
    const saved=read();
    if(saved.headDue('500')){seen.push(step);saved.sawHead('500');}
  }
  assert.equal(seen.length,5);
  assert.ok(seen.slice(1).every((x,i)=>x-seen[i]===3));
  now+=6*minute;
  assert.ok(read().headDue('500'));
});

test('draft observations rotate beyond the cohort, including interrupted pages, without starving scheduled cohorts',()=>{
  const mode=createCtaCadence('all');
  let now=0,state={};
  const list=Array.from({length:512},(_,i)=>({courseId:String(100+i)}));
  const watched=new Set(list.slice(0,9).map(x=>x.courseId)),counts=new Map();
  for(let i=0;i<60;i++){
    now=i*minute;
    if(i%6===0)state=structuredClone(state);
    const plan=createScheduleLedger(mode,state,()=>now);
    const selected=plan.drafts(list,180,watched);
    assert.ok(selected.length<=53,'cold draft work must be spread out');
    for(const c of selected){
      const id=c.courseId;
      if(id==='104'&&i===0)continue;
      plan.sawDraft(id);
      counts.set(id,1+(counts.get(id)||0));
    }
  }
  assert.equal(counts.size,512);
  assert.ok([...watched].every(id=>counts.get(id)>=19));
  assert.ok([...counts.values()].every(n=>n>=3));
});

test('memo shares complete inventory pages for a single reader, never entry/authorization or a retry after failure',async()=>{
  let calls=0;
  const read=async(_path,q)=>{calls++;if(q?.pageToken==='bad')throw Error('bad');return {calls};};
  const a=createInventoryMemo(read),b=createInventoryMemo(read);
  const path='courses/1/courseWork/2/studentSubmissions';
  const fields={fields:'nextPageToken,studentSubmissions(id)',pageSize:'100'};
  await Promise.all([a.get(path,fields),a.get(path,fields)]);
  assert.equal(calls,1);
  await b.get(path,fields);
  await a.get(path,{...fields,pageToken:'p'});
  await a.get(path,{...fields,fields:'other'});
  await a.get('courses/1/courseWork/2',fields);
  await a.get('courses/1/courseWork/2',fields);
  assert.equal(calls,6);
  await assert.rejects(a.get(path,{...fields,pageToken:'bad'}));
  await assert.rejects(a.get(path,{...fields,pageToken:'bad'}));
  assert.equal(calls,8);
  a.reset();await a.get(path,fields);assert.equal(calls,9);
});

test('telemetry classifies request purposes without a student id, URL, page token or OAuth headers',()=>{
  const uri=new URL('https://classroom.googleapis.com/v1/courses/1234/courseWork/4567/studentSubmissions?pageToken=secret');
  const info=classroomRequestInfo(uri);
  assert.equal(info.requestType,'copies');
  assert.equal(info.page,'continuation');
  assert.doesNotMatch(JSON.stringify(info),/1234|4567|secret|https/);
  assert.equal(classroomRequestInfo(new URL('https://classroom.googleapis.com/v1/courses/1/courseWork?courseWorkStates=DRAFT')).requestType,'drafts');
});

test('incremental Classroom guard uses exponential jitter and retains longer provider cooldowns',async()=>{
  let now=0;
  const delays=[];
  const read=createCtaGoogleFetch({identity:{account:'a',project:'p'},clock:()=>now,random:()=>0.5,
    quota:{admit:async()=>({}),pause:async(_,time)=>delays.push(time-now)},softPercent:70,
    fetcher:async()=>new Response('{}',{status:429,headers:{'Retry-After':delays.length===2?'3600':'2'}})});
  for(let i=0;i<3;i++){
    await assert.rejects(read('https://classroom.googleapis.com/v1/courses'),{providerStatus:429});
    now+=delays[i]+100;
  }
  assert.ok(delays[0]>2000&&delays[1]>delays[0]&&delays[2]>=3_600_000);
});

async function targetFixture(){
  const courseId='10001',courseworkId='112212',classCode='IC50001',erpClassId='1024';
  let now=Date.UTC(2026,10,9),checkpoint={},reads=0;
  const clock=()=>now;
  const item={courseId,courseworkId,sourceVersion:new Date(now).toISOString()};
  const record=[],log=[];
  const store={
    policy:()=>({mode:'live',limit:1}),load:()=>structuredClone(checkpoint),save:v=>{checkpoint=structuredClone(v);},
    sync:(target,_receipt,sources)=>new Map(sources.map(x=>[activationKey(target,x),
      {status:'verified',reason:null,next:clock()+360*minute}])),
    record:(_target,result)=>record.push(result)
  };
  const room={courseId,classCode,erpClassId};
  const managed=new Map([[courseId,{courseId,classroomName:classCode,readers:[{inventory:{
    copyAssignments:async function*(){reads++;yield item;},copySignal:async()=>({digest:'1'.repeat(64),count:3})}}]}]]);
  const activation=createCtaActivation({cadence:createCtaCadence('all'),store,clock,log:l=>log.push(l),
    readClasses:async()=>({classes:[room],mappings:[{...room,status:'approved',approvedCourseReferences:1}]})});
  const begin=async(minutes=0)=>{
    now+=minutes*minute;
    const lane=await activation.begin({runId:'test'});
    await lane.prepare(managed,true,()=>{throw Error('quota');});
    return lane;
  };
  const copies=[0,1,2].map(i=>({documentId:'document_for_test_'+i,submissionState:'CREATED',
    classroom:{submissionId:'submission_for_test_'+i,studentId:'recipient_for_test_'+i}}));
  async function visit(lane,adapter='reading_practice'){
    const v=lane.visit(item);
    const target=v.row(adapter,'practice');
    const selected=await v.choose(target,{version:'1'},{copyInventory:{submissions:3,
      waitingForDocs:0,attachedTemplateOnly:0},sources:copies,copySignal:'1'.repeat(64)},copies,1);
    return {v,target,selected};
  }
  return {visit,begin,copies,record,item,now,key:courseId+'/'+courseworkId,log,checkpoint:()=>checkpoint,reads:()=>reads};
}

test('a submission change selects the exact link, across restart and partial batches, before a rotating probe',async()=>{
  const f=await targetFixture();
  const start=await f.begin();
  const initial=await f.visit(start);
  assert.deepEqual(initial.selected,[]);
  await initial.v.end();
  const [a,b,c]=f.copies;
  b.submissionState='TURNED_IN';c.submissionState='RETURNED';
  const lane=await f.begin(5);
  lane.work.get(f.key).changedAt=f.now+5*minute;
  const next=await f.visit(lane);
  assert.deepEqual(next.selected,[b]);
  // Interrupted before reading b. Do not consume the unfinished work.
  await next.v.end();
  const restart=await f.begin(1);
  const resumed=await f.visit(restart);
  assert.deepEqual(resumed.selected,[b]);
  delete resumed.v.observed(resumed.target,b).check;
  await resumed.v.end();
  const final=await f.visit(await f.begin(1));
  assert.deepEqual(final.selected,[c]);
  assert.ok(!final.selected.includes(a));
  delete final.v.observed(final.target,c).check;
  await final.v.end();
  const quiet=await f.visit(await f.begin(6));
  assert.deepEqual(quiet.selected,[]);
  assert.doesNotMatch(JSON.stringify(f.checkpoint()),/_for_test_/);
  const changes=f.log.filter(l=>l.stage==='activation_observed'&&l.reason==='state');
  assert.equal(changes.length,2);
  assert.ok(changes.every(l=>l.workKey===classroomRequestInfo(new URL('https://classroom.googleapis.com/v1/courses/10001/courseWork/112212')).workKey));
});

test('existing Practice source stays visible and a stale safety timer cannot undo its retry',async()=>{
  const f=await targetFixture();
  const lane=await f.begin();
  const visit=lane.visit(f.item);
  lane.work.get(f.key).safetyAt=f.now;
  await visit.error('reading_practice','practice',{code:'CLASSROOM_PRACTICE_EXISTING_SOURCE'});
  await visit.end();
  assert.equal(f.record.at(-1).reason,'CLASSROOM_PRACTICE_EXISTING_SOURCE');
  assert.equal(f.record.at(-1).next,f.now+30*minute);
  const early=await f.begin(4);
  assert.equal(early.pending.get(f.key),f.now+30*minute);
  assert.equal(early.priority.length,0);
  assert.equal((await f.begin(26)).priority.length,1);
});

test('request attempts are reported separately without leaking retry metadata',async()=>{
  const logs=[];
  const get=createCtaGoogleFetch({identity:{account:'a',project:'p'},log:r=>logs.push(r),
    quota:{admit:async()=>({})},fetcher:async()=>new Response('{}')});
  for(const attempt of [0,1,2])await get('https://classroom.googleapis.com/v1/courses',{},attempt);
  assert.deepEqual(logs.map(x=>x.retry),[0,1,2]);
});

test('template reads only share an in-flight version, rejected promises expire',async()=>{
  const {createTemplateReads}=await import('../src/reading-listening67/classroom-cta-cadence.js');
  const read=createTemplateReads();
  let calls=0;
  const fetch=async()=>++calls;
  const values=await Promise.all(['a:1','a:1','b:1','a:2'].map(key=>read(key,fetch)));
  assert.deepEqual(values,[1,1,2,3]);
  await assert.rejects(read('a:1',async()=>{throw Error('denied')}));
  assert.equal(await read('a:1',fetch),4);
});

test('stable copy errors wait 5,15,30 minutes at most, changes wake immediately',async()=>{
  const {createInspectionDelay}=await import('../src/reading-listening67/classroom-cta-cadence.js');
  let now=0;
  const d=createInspectionDelay(()=>now);
  for(const minutes of [5,15,30,30]){
    d.record('a','1','CTA_OWNER_CHANGED');
    now+=minutes*60000-1;
    assert.equal(d.waiting('a','1'),true);
    assert.equal(d.waiting('b','1'),false);
    now++;
    assert.equal(d.waiting('a','1'),false);
  }
  d.record('a','1','DOC_CODE_MISMATCH');
  assert.equal(d.waiting('a','2'),false);
  d.record('a','2','CTA_PENDING');
  assert.equal(d.waiting('a','2'),false);
});
