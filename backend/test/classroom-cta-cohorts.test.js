import assert from 'node:assert/strict';
import test from 'node:test';
import {classroomCtaProducts,createAutomaticCtaScope} from '../src/reading-listening67/classroom-cta-cohorts.js';
import {createK56ClassReader,createK67ClassReader,hasActiveClass} from '../src/reading-listening67/classroom-cta-scope.js';
import {createAutomaticClassroomCtaScan} from '../src/reading-listening67/classroom-cta-automatic.js';
import {createK67CtaRuntime} from '../src/reading-listening67/classroom-cta-runtime.js';
import {createCtaGoogleQuotaStore} from '../src/reading-listening67/classroom-cta-google-quota.js';

const now='2026-12-01T00:00:00.000Z';
const course=id=>({id,name:'IC'+id,courseState:'ACTIVE'});
const snapshot=(...ids)=>({observedAt:now,
  classes:ids.map(id=>({erpClassId:'4'+id,classCode:'IC'+id})),
  mappings:ids.map(id=>({erpClassId:'4'+id,courseId:id,status:'approved',approvedCourseReferences:1}))});
const one=async()=>snapshot('101'),two=async()=>snapshot('102');
const policies={
  ...classroomCtaProducts,
  writing56:{cohort:'56'},
  combined:{sharedCodes:['practice-sample']},
};
const marker='67-practice-reading_fixture',other='56-practice-reading_fixture',shared='practice-sample';
const provider=(opt={})=>createAutomaticCtaScope({products:policies,read67:one,read56:two,...opt});

test('all current product policies, including both Writing receipt keys, use only 67',async()=>{
  const names=['reading_practice','listening_practice','reading_homework','listening_homework',
    'speaking_homework','writing_homework','writing_fast_food'];
  let reads=0;
  const read=createAutomaticCtaScope({read67:one,read56:async()=>{reads++;return two();}});
  const s=await read(names);
  assert.equal(reads,0);
  for(const name of names){
    const code=name.startsWith('writing_')?'hw-writing-67-sample':marker;
    assert.ok(s.allows(name,'101',code));
    for(const v of [other,'hw-writing-56-other',shared,'', '67', 'bad-67-slug', '67-test!'])
      assert.ok(!s.allows(name,'101',v));
    assert.ok(!s.allows(name,'102'));
  }
  await assert.rejects(read(['new_product']),/CTA_PRODUCT_COHORT_MISSING/);
  await assert.rejects(read([]),/CTA_PRODUCT_COHORT_MISSING/);
});

test('only exact registered neutral codes span both cohorts',async()=>{
  for(const code of ['67-blah','hw-writing-56-abc','practice-67-reading','*','common.*','common link'])
    assert.throws(()=>provider({products:{a:{sharedCodes:[code]}}}),/CTA_SHARED_CODE_INVALID/);
  assert.throws(()=>provider({products:{a:{cohort:'both'}}}),/CTA_PRODUCT_COHORT_INVALID/);
  assert.throws(()=>provider({products:{a:{sharedCodes:[shared]},b:{sharedCodes:[shared]}}}),/CTA_SHARED_CODE_INVALID/);
  const s=await provider()(['combined','reading_practice','writing56']);
  for(const id of ['101','102']){
    assert.ok(s.allows('combined',id,shared));
    for(const code of [marker,other,shared+'-copy'])assert.ok(!s.allows('combined',id,code));
  }
  assert.ok(s.allows('writing56','102','hw-writing-56-sample'));
  assert.ok(!s.allows('writing56','101',other));
  assert.ok(!s.allows('reading_practice','102',marker));
  assert.ok(!s.allows('unknown','101',marker));
  assert.ok(!s.allows('combined','103',shared));
  let used67=0;
  const only56=await provider({read67:async()=>{used67++;return one();}})(['writing56']);
  assert.equal(only56.snapshot67,null);
  assert.equal(used67,0);
});

test('SQL readers require fresh complete unique pairs, worker receipt alone does not permit access',async()=>{
  const row={erpClassId:'4101',classCode:'IC101',courseId:'101',observedAt:now,fresh:true};
  for(const [level,hours,read] of [['56',26,createK56ClassReader],['67',36,createK67ClassReader]]){
    let rows=[row];
    const get=read({async query(sql){
      assert.ok(sql.includes('mapping.k'+level+'_cta_classes'));
      assert.ok(sql.includes(hours+' hours'));return {rows};
    }});
    const scope=await get();
    assert.ok(hasActiveClass(scope,{classCode:'IC101',courseId:'101'}));
    assert.ok(!hasActiveClass(scope,{classCode:'IC101',courseId:'103'}));
    assert.ok(!hasActiveClass(scope,{classCode:'IC103',courseId:'101'}));
    rows=[{...row,fresh:false}];await assert.rejects(get(),/CTA_CLASS_SOURCE_STALE/);
    rows=[row,row];await assert.rejects(get(),/CTA_CLASS_SOURCE_INVALID/);
    rows=[];await assert.rejects(get(),/CTA_CLASS_SOURCE_EMPTY/);
  }
});

test('no matching by name, snapshots refreshed when writing, stale or missing feeds are isolated',async()=>{
  let current=await one();
  const read=provider({read67:async()=>current,read56:async()=>{throw Error('offline');}});
  const s=await read(['combined','reading_practice','writing56']);
  assert.equal(s.unavailable.length,1);
  assert.ok(!s.allows('combined','101',shared));
  assert.ok(s.allows('reading_practice','101',marker));
  assert.equal(s.classify({classroomName:' ic101 ',courseId:'101'}),'approved');
  assert.equal(s.classify({classroomName:'IC101',courseId:'102'}),'unapproved_duplicate');
  assert.equal(s.classify({classroomName:'IC103',courseId:'101'}),'conflict');
  await s.revalidate('101');
  current=snapshot('103');await assert.rejects(s.revalidate('101'),/CTA_AUTOMATIC_SCOPE_CHANGED/);
  await assert.rejects(read(['writing56']),/CTA_CLASS_SOURCE_UNAVAILABLE/);
  await assert.rejects(provider({read56:one})(['combined']),/CTA_COHORT_CONFLICT/);
  for(const broken of [snapshot(),{...await one(),mappings:[]},
    {...await one(),mappings:[{...(await one()).mappings[0],status:'pending'}]}]){
    await assert.rejects(provider({read67:async()=>broken})(['reading_practice']),/CTA_CLASS_SOURCE/);
  }
});

// A deliberately shared template ID exercises the marker cache across cohorts.
function fixture({readScope=provider(),names=['reading_practice'],codes=[marker],list=['101','102','103'].map(course),
  fallback,settings={},onGet=()=>{},sweep=12,quotaRetry,activation,queryDraft=true}={}){
  const calls=[],logs=[],assignments=[],copies=[],drafts=[],template='shared_template_document_01';
  const get=account=>async(path,q)=>{
    if(path==='courses'){
      assert.equal(q.teacherId,'me');assert.equal(q.courseStates,'ACTIVE');
      const all=account===1?fallback:list;
      return q.pageToken?{courses:all.slice(1)}:{courses:all.slice(0,1),...(all.length>1?{nextPageToken:'second'}:{})};
    }
    const [,id,,work,sub]=path.split('/');
    calls.push([id,q.courseWorkStates??sub??'target',account]);
    await onGet(id,q,sub,account);
    const key=id+'7',doc='personal_document_for_student_'+id;
    const item={id:key,courseId:id,workType:'ASSIGNMENT',state:'PUBLISHED',updateTime:now,
      materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:template}}}]};
    if(sub==='studentSubmissions')return {studentSubmissions:[{id:'9'+id,courseWorkId:key,courseId:id,userId:'1'+id,
      state:'CREATED',assignmentSubmission:{attachments:[{driveFile:{id:doc,
        alternateLink:'https://docs.google.com/document/d/'+doc+'/edit'}}]}}]};
    if(work)return item;
    if(q.courseWorkStates==='DRAFT')return {courseWork:queryDraft?[{...item,id:id+'9',state:'DRAFT',scheduledTime:now}]:[]};
    return {courseWork:[item]};
  };
  const adapters=names.map(name=>({name,observesSchedules:true,readOnly:false,findCodes:()=>codes,
    async registerAssignment({courseId,assignmentCode}){
      assignments.push([courseId,assignmentCode,name]);return {ok:true,status:'registered',className:'IC'+courseId};},
    async registerCopy(event,code){
      copies.push([event.classroom_course_id,code,name]);return {status:'verified',documentId:event.doc_id};},
    ...settings}));
  const run=createAutomaticClassroomCtaScan({readScope,adapters,get:get(0),fallbackGet:fallback?get(1):undefined,
    docs:{read:async documentId=>({documentId,body:{content:[]}})},clock:()=>Date.parse(now),
    log:l=>logs.push(l),maxScheduleCourses:sweep,classroomSchedules:{
      recentlyReleasedCourses:async()=>['103','102','101'],capture:async x=>drafts.push(x.courseId),clearIfObserved:async()=>{},
    },quotaRetry,activation});
  return {calls,logs,assignments,copies,drafts,run:()=>run({runId:'fixture'})};
}

function diagnosticLane(){
  return {begin:async()=>({state:{},priority:[],tracked:new Set(),pending:new Map(),cache:new Map(),
    blocked:new Set(),timing:{includes:()=>false,drafts:()=>[]},prepare(){},visit(){},select(){},persist(){}})};
}

test('scan summary agrees with the sanitized per-copy failure and never logs raw messages',async()=>{
  for(const [code,expected] of [['DOC_CODE_MISMATCH','DOC_CODE_MISMATCH'],['bad input','CTA_AUTOMATIC_UNKNOWN']]){
    const f=fixture({activation:diagnosticLane(),settings:{async registerCopy(){
      throw Object.assign(Error('private-message'),{code});
    }}});
    const result=await f.run();
    assert.equal(result.status,'partial');
    assert.equal(result.failureDetails[0].code,expected);
    assert.equal(result.partialReason,expected);
    assert.equal(f.logs.find(x=>x.stage==='automatic_classroom_scan').partialReason,expected);
    assert.equal(JSON.stringify(f.logs).includes('private-message'),false);
  }
});

test('timed scan separates assignment failure, copy review, quota deferral and clean completion',async()=>{
  const fail=(extra={})=>{throw Object.assign(Error('hidden'),{code:'CTA_SOURCE_CHANGED',...extra});};
  for(const [expected,settings] of [
    ['CTA_SOURCE_CHANGED',{registerAssignment:async()=>fail()}],
    ['copy_review',{readOnly:true,inspectCopy:async e=>({documentId:e.doc_id,status:'review'})}],
    ['link_conflict',{readOnly:true,inspectCopy:async e=>({documentId:e.doc_id,status:'eligible',linkStatus:'conflict'})}],
    ['quota',{registerCopy:async()=>fail({scopedGoogleQuota:true})}],
    ['',{}],
  ]){
    const f=fixture({activation:diagnosticLane(),settings});
    const result=await f.run();
    assert.equal(result.status,expected?'partial':'done');
    assert.equal(result.partialReason,expected);
    assert.equal(f.logs.find(x=>x.stage==='automatic_classroom_scan').partialReason,expected);
  }
});

test('no source means no Google call, checkpoint mutation or retry consumption',async()=>{
  let touches=0;
  const touch=()=>{touches++;};
  assert.throws(()=>createAutomaticClassroomCtaScan({get:touch,docs:{},adapters:[
    {name:'reading_practice',findCode:touch,registerAssignment:touch}]}),/CTA_AUTOMATIC_SCOPE_REQUIRED/);
  const run=createAutomaticClassroomCtaScan({readScope:provider({read67:async()=>snapshot()}),
    get:touch,docs:{},activation:{begin:touch},quotaRetry:{due:touch},adapters:[
      {name:'reading_practice',findCode:touch,registerAssignment:touch}]});
  await assert.rejects(run({runId:'empty'}),/CTA_CLASS_SOURCE_EMPTY/);
  assert.equal(touches,0);
});

test('draft rotation, ordinary reads, deferred work, priority and both teachers see only current pairs',async()=>{
  for(const sweep of [0,12]){
    let approved=snapshot('101');
    const settled=[],filtered=[];
    const f=fixture({readScope:provider({read67:async()=>approved}),list:[course('102'),course('103'),
      {...course('104'),name:'IC101'}],fallback:[course('101'),course('103')],
      settings:{priorityCourseIds:['102','103']},sweep,
      quotaRetry:{async due(ids){filtered.push(ids);return [{courseId:'103',courseWorkId:null}];},
        async settle(id){settled.push(id);}}});
    assert.equal((await f.run()).status,'done');
    assert.deepEqual([...new Set(f.calls.map(x=>x[0]))],['101']);
    assert.ok(f.calls.every(x=>x[2]===1));
    assert.ok(f.calls.some(x=>x[1]==='studentSubmissions'));
    assert.ok(f.calls.some(x=>x[1]==='PUBLISHED'));
    assert.deepEqual(f.drafts,['101']);
    assert.deepEqual(f.copies,[['101',marker,'reading_practice']]);
    assert.equal(f.logs.find(x=>x.stage==='automatic_classroom_scope').unapprovedDuplicates,1);
    f.calls.length=0;
    approved=snapshot('102'); // class 101 ends, new class 102 appears
    assert.equal((await f.run()).status,'done');
    assert.deepEqual([...new Set(f.calls.map(x=>x[0]))],['102']);
    assert.deepEqual(f.drafts,['101','102']);
    assert.deepEqual(f.copies.map(x=>x[0]),['101','102']);
    assert.deepEqual(filtered,[['101'],['102']]);
    assert.deepEqual(settled,[]);
  }
});

test('cached template and simultaneous 56, 67 and shared markers obey each product',async()=>{
  const f=fixture({names:['reading_practice','writing56','combined'],codes:[other,marker,shared,'unused']});
  assert.equal((await f.run()).status,'done');
  assert.deepEqual(f.drafts.slice().sort(),['101','102']);
  const wanted=[['101',marker,'reading_practice'],['102',other,'writing56'],['101',shared,'combined'],['102',shared,'combined']];
  assert.deepEqual(f.copies.sort(),wanted.sort());
  assert.deepEqual(f.assignments.sort(),wanted);
  assert.ok(f.calls.every(([id])=>id!=='103'));
  for(const [name,code,id] of [['writing56',other,'102'],['reading_practice',marker,'101']]){
    const one=fixture({names:[name],codes:[other,marker,shared]});
    await one.run();
    assert.deepEqual(one.drafts,[id]);
    assert.deepEqual(one.copies,[[id,code,name]]);
    assert.ok(one.calls.every(row=>row[0]===id));
  }
});

test('conflicts, a stale priority and a product allow-list cannot add a course',async()=>{
  const invalid=fixture({fallback:[{...course('101'),name:'IC104'}]});
  assert.equal((await invalid.run()).status,'partial');
  assert.equal(invalid.calls.length,0);
  const mismatched=fixture({list:[{...course('109'),name:'IC101'}]});
  assert.equal((await mismatched.run()).status,'partial');
  assert.equal(mismatched.calls.length,0);
  for(const settings of [{scopes:[{courseId:'102',courseWorkId:'1027'}]},{excludedCourseIds:['101']}]){
    const filtered=fixture({settings});
    await filtered.run();assert.deepEqual(filtered.calls,[]);
  }
  const scheduleOnly=fixture({settings:{scopes:[{courseId:'101',courseWorkId:'1019'}]}});
  await scheduleOnly.run();
  assert.deepEqual(scheduleOnly.drafts,['101']);assert.deepEqual(scheduleOnly.assignments,[]);
  const wrong=fixture({codes:[other]});await wrong.run();
  assert.deepEqual(wrong.assignments,[]);assert.deepEqual(wrong.drafts,[]);
  assert.ok(!wrong.calls.some(x=>x[1]==='studentSubmissions'));
});

test('a class closed after listing or during submission discovery cannot receive a new link',async()=>{
  for(const phase of ['PUBLISHED','studentSubmissions']){
    let current=snapshot('101');
    const f=fixture({readScope:provider({read67:async()=>current}),queryDraft:false,onGet(id,q,sub){
      if(q.courseWorkStates===phase||sub===phase)current=snapshot('103');
    }});
    const status=await f.run();
    assert.equal(status.status,'partial');
    assert.equal(f.assignments.length,phase==='PUBLISHED'?0:1);
    assert.deepEqual(f.copies,[]);
    assert.ok(f.logs.some(x=>x.errorCode==='CTA_AUTOMATIC_SCOPE_CHANGED'));
  }
});

test('a teacher page that fails midway is discarded, another complete teacher can supply the pair',async()=>{
  const calls=[];
  const f=createAutomaticClassroomCtaScan({readScope:provider(),get:async(path,q)=>{
    if(path!=='courses'){calls.push('partial');return {};}
    if(q.pageToken)throw Error('page');return {courses:[course('101')],nextPageToken:'next'};
  },fallbackGet:async path=>{
    if(path==='courses')return {courses:[course('101'),course('102')]};
    calls.push(path);return {};
  },docs:{},adapters:[{name:'reading_practice',findCode:()=>marker,registerAssignment:assert.fail}]});
  assert.equal((await f({runId:'test'})).status,'partial');
  assert.deepEqual(calls,['courses/101/courseWork']);
});

test('filter retries before the SQL page limit, keep deferred history',async()=>{
  const queries=[];
  const store=createCtaGoogleQuotaStore({pool:{async query(sql,values){queries.push([sql,values]);return {rows:[]};}}});
  await store.due(['101']);await store.due([]);
  assert.match(queries[0][0],/course_id=ANY.*\s+ORDER BY .* LIMIT 128/);
  assert.deepEqual(queries.map(r=>r[1]),[[['101']],[[]]]);
  await assert.rejects(store.due(['x']),/CTA_GOOGLE_RETRY_TARGET_INVALID/);
});

test('old Speaking registry entries cannot widen the automatic 67 schedule',async()=>{
  const reads=[],logs=[];
  const runtime=createK67CtaRuntime({
    nativeStore:{withSlot:async (at,run)=>run('test'),ownership:async()=>1},
    listScope:async()=>({courses:[{courseId:'101',classCode:'IC101',shared:true}],missing:[]}),
    readSpeakingScopes:async()=>({ok:true,assignments:['101','102'].map(id=>({class_code:'IC'+id,course_id:id,
      course_work_id:id+'7',delivery_mode:'docs_cta',opened_at:now,assignment_code:'67-speaking-paraphrase'}))}),
    resolveSpeakingCourse:async()=>{reads.push('outside');},log:e=>logs.push(e),
    async produce(c){reads.push(c.courseId);return {status:'done',speaking:[]};},
  });
  assert.equal((await runtime.tick()).status,'done');
  assert.deepEqual(reads,['101']);
  assert.ok(logs.some(row=>row.reason==='CTA_SPEAKING_OUTSIDE_ACTIVE_SCOPE'));
});
