import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createK67CtaRuntime} from '../src/reading-listening67/classroom-cta-runtime.js';
import {createCtaCadence,createScheduleLedger,createInventoryMemo,classroomRequestInfo} from '../src/reading-listening67/classroom-cta-cadence.js';
import {createCtaGoogleFetch} from '../src/reading-listening67/classroom-cta-google-quota.js';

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
