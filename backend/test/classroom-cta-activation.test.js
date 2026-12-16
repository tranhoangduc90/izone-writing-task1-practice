import {test} from 'node:test';
import {createCtaCadence} from '../src/reading-listening67/classroom-cta-cadence.js';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createClassroomSessionLock} from '../src/reading-listening67/classroom-cta-pipeline.js';
import {createConfirmationInspector} from '../src/reading-listening67/classroom-cta-confirmation.js';
import {writingReadback,updateActivationCases,activationCourses,createCtaActivation,emptyDuplicates,updateActivationAlerts} from '../src/reading-listening67/classroom-cta-activation.js';
import {createCtaActivationStore,activationOutcome,withActivationWaits} from '../src/reading-listening67/classroom-cta-activation-store.js';
import {createAutomaticClassroomCtaScan} from '../test-support/classroom-inventory-fixture.js';
import {createNativeHomeworkCtaAdapter,createScheduledHomeworkRegistrar} from '../src/reading-listening67/classroom-cta-native-homework.js';

const code='67-listening-paper-on-public-libraries';
const reading='67-reading-the-desolenator';
const spoken='67-speaking-so_sanh';
const minute=60000;
function classroom(id){
  return {courseId:String(600000+id),erpClassId:String(id),classCode:'IC'+(id+880000)};
}
function portal(classes,now) {
  return {status:'completed',data:{cols:[{name:'payload'}],rows:[[{source:'portal_erp_live',schemaVersion:1,
    observedAt:new Date(now).toISOString(),count:classes.length,
    classes:classes.map(c=>({...c,courseId:5,courseShortName:'67',status:'on_going',courseDeletedAt:null,classDeletedAt:null}))}]]}};
}
const approved=c=>({...c,status:'approved',approvedCourseReferences:1});
test('activation requires an unambiguous active pair, isolates bad classes and never uses a trailing name',()=>{
  const [a,b,c,d,e,f]=[1,2,3,4,5,6].map(classroom);
  const managed=new Map([a,b,{...b,courseId:'3'},c,d,{...f,classCode:'old '+f.classCode}]
    .map(({courseId,classCode})=>[courseId,{courseId,classroomName:classCode}]));
  const got=activationCourses({classes:[a,b,c,d,e,f]},[a,b,d,d,e,f].map(approved),managed);
  assert.deepEqual(got.courses.map(row=>row.courseId),[a.courseId]);
  assert.deepEqual(got.missing.map(m=>m.reason),['CTA_COURSE_NAME_CONFLICT','CTA_MAPPING_PENDING',
    'RL67_MAPPING_AMBIGUOUS','CTA_COURSE_NOT_MANAGED','CTA_COURSE_NAME_CONFLICT']);
  assert.ok(got.blocked.has(b.courseId)&&got.blocked.has(f.courseId));
});
test('uncertain writes, permission errors, quota and known waits have distinct outcomes',()=>{
  assert.equal(activationOutcome('CTA_NATIVE_HTTP_503').status,'unknown');
  assert.equal(activationOutcome('DOC_TARGET_CHANGED').status,'review');
  assert.equal(activationOutcome('CTA_PRACTICE_COPY_OWNER_CHANGED').status,'review');
  assert.equal(activationOutcome('SPEAKING_SOURCE_CODE_AMBIGUOUS').next,null);
  assert.equal(activationOutcome('OWNER_NOT_MAPPED',{attempts:99}).status,'waiting');
  assert.equal(activationOutcome('CTA_NATIVE_HTTP_429',{now:1,retryAt:240000}).next,240000);
  assert.equal(activationOutcome('CTA_NATIVE_HTTP_503',{writing:false}).status,'pending');
});

function lesson(id,skill,link) {
  const marker=skill==='READING'?reading:skill==='LISTENING'?code:spoken;
  const text='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP '+skill+'\n';
  const paragraph=(startIndex,content,url)=>({startIndex,paragraph:{elements:[{startIndex,textRun:{
    content,textStyle:url?{link:{url}}:{}}}]}});
  return {tabProperties:{tabId:'tab_'+skill},documentTab:{body:{content:[
    paragraph(1,text,link),paragraph(text.length+1,marker+'\n')]}}};
}
function doc(id,links={}) {
  return {documentId:id,revisionId:'fixture-rev',tabs:['LISTENING','READING','SPEAKING'].map(s=>lesson(id,s,links[s]))};
}

for(const rollout of ['off','all'])test('PostgreSQL journal, two clocks, lost ACK, delayed copies and three simultaneous 20-learner classes '+rollout,async t=>{
  const cadence=createCtaCadence(rollout);
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('CREATE ROLE reading_listening67_api; CREATE SCHEMA reading_listening67;');
  await db.exec(await readFile(new URL('../../docs/migrations/2026-12-13-k67-cta-activation.sql',import.meta.url),'utf8'));
  const pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
  let now=Date.now()+minute;
  const clock=()=>now;
  const store=createCtaActivationStore({pool,clock});
  assert.equal((await store.policy()).mode,'off');
  await db.exec("UPDATE reading_listening67.cta_activation_policy SET mode='live',max_copies=2");
  const rooms=[71,72,73].map(classroom);
  const offset=now;
  let mapped=false,started=false,generation=0,joined=false;
  const writes=new Map(),registrations=new Set(),links=new Map(),logs=[],enrolled=new Set();
  const inventory=new Map();
  const sourceVersion=new Date(now).toISOString();
  const workId=id=>'4'+id;
  const documentId=(id,i)=>'doc_fixture_k67_'+id+'_'+i;
  const template=id=>'template_fixture_k67_'+id;
  const makeWork=id=>({id:workId(id),courseId:id,title:'Fixture multi-CTA',state:'PUBLISHED',
    workType:'ASSIGNMENT',updateTime:sourceVersion,
    materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:template(id)}}}]});
  const get=async(path)=>{
    if(path==='courses')return {courses:[...rooms.map(c=>({id:c.courseId,name:c.classCode,courseState:'ACTIVE'})),
      ...Array.from({length:18},(_,i)=>({id:String(i+1),name:'Ordinary '+i,courseState:'ACTIVE'}))]};
    const [,id,,w]=path.split('/');
    if(!rooms.some(c=>c.courseId===id)){inventory.set(id,(inventory.get(id)??0)+1);return {courseWork:[]};}
    if(path.endsWith('/studentSubmissions'))return {studentSubmissions:Array.from({length:joined&&id===rooms[0].courseId?21:20},(_,i)=>{
      const attached=i!==19||now-offset>=5*minute;
      return {id:'2'+id+i,userId:'3'+id+i,courseId:id,courseWorkId:workId(id),state:attached?'CREATED':'NEW',
        assignmentSubmission:{attachments:attached?[{driveFile:{id:documentId(id,i),
          alternateLink:'https://docs.google.com/document/d/'+documentId(id,i)+'/edit'}}]:[]}};
    })};
    return w?makeWork(id):{courseWork:started?[makeWork(id)]:[]};
  };
  const docs={read:async id=>doc(id,links.get(id))};
  const entrance=(id,skill,marker)=>'https://tranhoangduc90.github.io/izone-ai-team-pages/'+
    (skill==='READING'?'reading-skills67/':'listening-homework/')+
    '?documentId='+id+'&assignmentCode='+marker+'&classroomHomework=1&contentVersion=v1';
  const coordinators=new Set(),writerLocks=new Set();
  const acquire=set=>async(id,action)=>{
    assert.ok(!set.has(id),'lock contention');
    set.add(id);
    try{return await action();}finally{set.delete(id);}
  };
  const adapter=(name,skill,marker)=>({
    name,readOnly:false,writeNotBefore:new Date(offset-1000).toISOString(),findCode:()=>marker,
    async registerAssignment(input){
      const key=input.courseId+input.courseWorkId+marker;
      const created=!registrations.has(key);registrations.add(key);
      return {ok:true,status:'registered',created,className:rooms.find(r=>r.courseId===input.courseId).classCode,version:'v1'};
    },
    async registerCopy(event){
      const id=event.doc_id,k=id+marker;
      assert.ok(coordinators.has(id),'missing dispatch lock');
      if(skill==='SPEAKING')assert.ok(writerLocks.has(id),'missing direct writer lock');
      else await acquire(writerLocks)(id,async()=>true); // remote worker can take the writer lock
      writes.set(k,(writes.get(k)??0)+1);
      const link=entrance(id,skill,marker);
      links.set(id,{...links.get(id),[skill]:link});
      if(skill==='READING'&&id===documentId(rooms[0].courseId,0))
        throw Object.assign(Error('lost ack'),{code:'CTA_NATIVE_HTTP_UNAVAILABLE'});
      return {ok:true,status:'verified',documentId:id,assignmentCode:marker,entryUrl:link};
    },
    async verifyCopy(event,key,version){
      assert.equal(skill,'SPEAKING');
      assert.equal(version,'v1');
      assert.equal(key,marker);
      assert.equal(links.get(event.doc_id)?.[skill],entrance(event.doc_id,skill,marker));
      return {ok:true,status:'verified',documentId:event.doc_id,assignmentCode:key,version};
    },
    async readVerified(event,key,receipt,url){
      assert.equal(url,entrance(event.doc_id,skill,marker));
      return {ok:true,status:'verified',documentId:event.doc_id,assignmentCode:key,entryUrl:url};
    },
  });
  const adapters=[adapter('reading_homework','READING',reading),adapter('listening_homework','LISTENING',code),
    adapter('speaking_homework','SPEAKING',spoken)];
  const services={cadence,getPortal:async()=>portal(started?rooms:[],now),getMappings:async()=>mapped?rooms.map(approved):[],
    autoEnroll:true,nativeStore:{ownership:async row=>enrolled.has(row.courseId)?1:null,
      enrollScope:async row=>{enrolled.add(row.courseId);return {status:'enrolled',epoch:1};}},
    store,clock,docs,lockDocument:acquire(writerLocks),dispatchDocument:acquire(coordinators),log:q=>logs.push(q)};
  const restart=()=>{
    generation++;
    return createAutomaticClassroomCtaScan({get,docs,adapters,clock,cadence,activation:createCtaActivation(services),
      maxCourses:6,maxAssignments:1,maxCopies:1,log:q=>logs.push(q)});
  };
  let scan=restart();
  const tick=async()=>{await scan({runId:randomUUID()});now+=minute;};
  await tick();
  started=true;
  await tick();
  assert.equal(enrolled.size,0);
  assert.equal(logs.filter(e=>e.reason==='CTA_MAPPING_PENDING').length,3);
  mapped=true;
  for(let i=0;i<14;i++){
    if([2,5,10].includes(i))scan=restart();
    await tick();
  }
  assert.equal(generation,4);
  assert.equal(enrolled.size,3);
  assert.equal(inventory.size,18,'ordinary courses did not starve');
  assert.equal(writes.size,180);
  const overview=await store.overview(rooms.map(c=>c.courseId));
  assert.equal(overview.length,9);
  assert.ok(overview.every(row=>row.expected===20&&row.verified===20&&row.review===0));
  assert.ok(!logs.some(e=>e.stage==='activation_monitor_unavailable'));
  assert.equal(links.size,60);
  assert.equal(registrations.size,9);
  const counts=async()=> (await db.query('SELECT status,count(*)::int AS n FROM reading_listening67.cta_activation_target GROUP BY status')).rows;
  assert.deepEqual(await counts(),[{status:'verified',n:180}]);
  assert.ok(logs.some(e=>e.stage==='activation_copy'&&e.status==='unknown'));
  assert.ok(logs.some(e=>e.stage==='activation_copy'&&e.readbackOnly));
  scan=restart();
  for(let i=0;i<5;i++)await tick();
  assert.equal([...writes.values()].reduce((v,n)=>v+n,0),180);
  assert.ok(logs.some(e=>e.stage==='activation_copy_poll'&&e.checked>0));
  assert.ok(!logs.some(e=>e.stage==='activation_copy_set_changed'));
  // A student joins after all links are verified. Nothing updates the coursework.
  const key=rooms[0].courseId+'/'+workId(rooms[0].courseId);
  const checkpoint=await store.load();
  const memo=new Map(checkpoint.work).get(key);
  assert.ok(memo.copySignal);
  // Start exactly at the next probe, before the slower ordinary rotation.
  now=Math.max(now,memo.copyPollAt);
  assert.ok(new Map(checkpoint.pending).get(key)>now);
  joined=true;
  scan=restart();
  for(let i=0;i<6;i++)await tick();
  assert.ok(logs.some(e=>e.stage==='activation_copy_set_changed'&&e.courseId===rooms[0].courseId));
  assert.equal(writes.size,183);
  assert.equal(links.size,61);
  scan=restart();
  for(let i=0;i<4;i++)await tick();
  assert.deepEqual(await counts(),[{status:'verified',n:183}],
    JSON.stringify((await db.query('SELECT product,reason,count(*)::int n FROM reading_listening67.cta_activation_target WHERE reason IS NOT NULL GROUP BY 1,2')).rows));
  assert.equal([...writes.values()].reduce((v,n)=>v+n,0),183);
  assert.equal(registrations.size,9);
  assert.doesNotMatch(JSON.stringify(await store.load()),/doc_fixture|studentId|entryUrl/);
  const c=rooms[0],id=documentId(c.courseId,0);
  const context={source:{documentId:id,classroom:{sourceVersion,courseId:c.courseId,courseworkId:workId(c.courseId),
    studentId:'3'+c.courseId+0,submissionId:'2'+c.courseId+0}},runId:randomUUID(),assertOwnership:async()=>{}};
  const scheduled=createScheduledHomeworkRegistrar({name:'listening_homework',adapter:{
    ...adapters[1],accepts:k=>k===code,scopes:[],excludedCourseIds:[]},request:()=>assert.fail('second publisher'),
    activation:createCtaActivation(services)});
  const event={doc_id:id,classroom_course_id:c.courseId,coursework_id:workId(c.courseId),class_name:c.classCode,
    student_id:context.source.classroom.studentId,submission_id:context.source.classroom.submissionId};
  // The native retry queue retains its trace prefix. Both activation tables store UUIDs.
  for(const prefix of ['', 'cta-run-']){
    const uuid=randomUUID();
    context.runId=prefix+uuid;
    assert.equal((await scheduled(event,code,await docs.read(id),context)).status,'verified');
    assert.equal(context.runId,prefix+uuid);
    for(const table of ['work','target']){
      const {rows}=await db.query('SELECT count(*)::int n FROM reading_listening67.cta_activation_'+table+
        ' WHERE run_id=$1 AND product=$2 AND code=$3',[uuid,'listening_homework',code]);
      assert.equal(rows[0].n,1,table);
    }
    assert.equal(writes.get(id+code),1);
  }
  assert.equal(writes.get(id+code),1);
  const unchanged=await docs.read(id);
  const changed=await docs.read(id);
  changed.tabs[0].tabProperties.tabId='another';
  docs.read=async()=>changed;
  await assert.rejects(scheduled(event,code,unchanged,context),/CTA_POSITION_CHANGED/);
  assert.equal(writes.get(id+code),1);

  // A prior shared Practice conflict may be reconciled by reading a pinned assignment.
  // No stale URL, mismatched version, unrelated review or changed position reaches a writer.
  const practiceCode='67-practice-reading_unit';
  const rpRow={courseId:c.courseId,courseWorkId:workId(c.courseId),assignmentCode:practiceCode,
    product:'reading_practice',sourceVersion,runId:randomUUID()};
  const rpReceipt={version:'v1'};
  await store.record(rpRow,{receipt:rpReceipt});
  const practiceDoc=doc(id);
  const marker=practiceDoc.tabs[1].documentTab.body.content[1];
  marker.paragraph.elements[0].textRun.content=practiceCode+'\n';
  let checks=0,tasks=0;
  const rp=createCtaActivation({...services,docs:{read:async()=>practiceDoc}});
  const loaded={row:rpRow,source:context.source,receipt:rpReceipt,event,product:{readVerifiedCopy:async()=>{
    ++checks;
    return {documentId:id,status:'verified',assignmentCode:practiceCode,version:'v1',confirmationState:'awaiting_student'};
  }},task:async()=>{++tasks;throw Object.assign(Error('conflict'),{code:'CLASSROOM_PRACTICE_COPY_CONFLICT'});}};
  const run=()=>rp.execute(loaded);
  await assert.rejects(run(),/conflict/);
  assert.equal((await run()).status,'verified');
  const waiting=(await store.overview([c.courseId])).find(r=>r.assignmentCode===practiceCode);
  assert.equal(waiting.verified,1);
  assert.equal(waiting.awaiting,1);
  assert.equal(waiting.review,0);
  assert.equal(waiting.targets[0].reason,'CTA_AWAITING_SELF_CONFIRMATION');
  const reset=async(reason='CLASSROOM_PRACTICE_COPY_CONFLICT')=>{
    await db.query("UPDATE reading_listening67.cta_activation_target SET status='review',reason=$1,next_check=NULL WHERE product='reading_practice'",[reason]);
  };
  await reset('CTA_REVOKED');
  await assert.rejects(run(),/CTA_REVOKED/);
  await reset();
  marker.startIndex++;
  await assert.rejects(run(),/CTA_POSITION_CHANGED/);
  marker.startIndex--;
  await assert.rejects(run(),/CTA_PRACTICE_UNRESOLVED_REVIEW_REQUIRED/);
  await reset();
  rpReceipt.version='v2';
  await assert.rejects(run(),/DOC_TARGET_CHANGED/);
  assert.equal(checks,1);
  assert.equal(tasks,1);
  await db.exec(`CREATE TABLE reading_listening67.source_document AS SELECT '1' course_id,'2' coursework_id,
    '3' submission_id,'doc' document_id,'run' cta_execution_id,'lease' cta_dispatch_token,
    'pending' cta_state,now()+interval '4 minutes' cta_lease_until,8 cta_attempts,NULL::text cta_error_code,
    now() cta_retry_at,now() cta_enqueued_at,NULL::jsonb cta_proof,now() updated_at`);
  const waits=withActivationWaits({sourceCtaResult:async()=>assert.fail('must defer')},pool);
  const job={state:'error',errorCode:'OWNER_NOT_MAPPED',courseId:'1',courseworkId:'2',submissionId:'3',
    documentId:'doc',executionId:'run',dispatchToken:'lease',proof:[]};
  assert.equal((await waits.sourceCtaResult(job)).state,'error');
  await assert.rejects(waits.sourceCtaResult(job),/LEASE_EXPIRED/);
  assert.equal((await db.query('SELECT cta_attempts FROM reading_listening67.source_document')).rows[0].cta_attempts,7);
});

test('Listening old, excluded and stale work remain on the original API, current uses the code and version',async()=>{
  const calls=[];
  const request=async(path,body,query)=>{
    calls.push([path,body,query]);
    assert.equal(query.assignmentCode,code);
    if(path.endsWith('register-cta'))return {ok:true,old:true};
    if(path.endsWith('classroom-assignment'))return {ok:true,code,version:'v2',status:'registered',
      className:'IC100000',courseId:'123',courseWorkId:'124'};
    return {ok:true,status:'verified',assignmentCode:code,version:'v2',documentId:body.doc_id,
      entryUrl:'https://test.invalid/?documentId='+body.doc_id+'&assignmentCode='+code+'&classroomHomework=1&contentVersion=v2'};
  };
  const adapter=createNativeHomeworkCtaAdapter({name:'listening_homework',request,settings:{
    readOnly:false,lessons:[{code}],writeAllScopes:true,writeNotBefore:'2026-12-06T00:00:00.000Z',excludedCourseIds:['125']}});
  const run=createScheduledHomeworkRegistrar({name:adapter.name,request,adapter});
  const event={doc_id:'doc_id_123456789123456789',classroom_course_id:'123',coursework_id:'124',class_name:'IC100000'};
  const go=(day,id)=>run({...event,classroom_course_id:id},code,null,{assertOwnership:async()=>{},
    source:{classroom:{sourceVersion:'2026-12-'+day+'T01:00:00Z'}}});
  assert.ok((await go('05','123')).old);
  assert.ok((await go('13','125')).old);
  assert.equal((await go('13','123')).status,'verified');
  assert.equal(calls.length,4);
});

test('empty sibling is quarantined only with the same confirmed owner and two empty states',async()=>{
  const a=classroom(121);
  const other='612345';
  let bad=false,wrong=false,learner=false;
  const reader={readClassroom:async(path,params)=>{
    const id=path.split('/')[1];
    if(path.endsWith('/students'))return learner?{students:[{courseId:id}]}:{};
    if(path.endsWith('/teachers/me'))return {courseId:id,userId:'101'};
    if(path.endsWith('/courseWork'))return bad&&params.courseWorkStates==='DRAFT'?{courseWork:[{id:'301'}]}:{};
    return {id,courseState:'ACTIVE',ownerId:id===other&&wrong?'707':'101'};
  }};
  const managed=new Map([a.courseId,other].map(courseId=>[courseId,
    {courseId,classroomName:a.classCode,readers:[reader]}]));
  const snap={classes:[a]},rows=[approved(a)];
  const read=()=>emptyDuplicates(snap,rows,managed,()=>{});
  const got=activationCourses(snap,rows,managed,await read());
  assert.equal(got.courses.length,1);
  assert.equal(got.courses[0].courseId,a.courseId);
  assert.deepEqual([...got.blocked],[other]);
  bad=true;
  assert.equal((await read()).size,0);
  bad=false;learner=true;
  assert.equal((await read()).size,0);
  learner=false;wrong=true;
  assert.equal((await read()).size,0);
  assert.equal((await emptyDuplicates(snap,[],managed,()=>{})).size,0);
});

test('two writers reserve two DB clients, reuse their session for a nested key, release on failure',async()=>{
  let total=0,high=0;
  const pool={async connect(){
    total++;high=Math.max(high,total);
    return {release(){total--;},async query(){return {rows:[{locked:true,released:true}]};}};
  }};
  const lock=createClassroomSessionLock(pool,()=>{throw Error('CTA_DOCUMENT_BUSY');},'UNLOCK');
  const gate=Promise.withResolvers(),both=Promise.withResolvers();
  let ready=0;
  const run=id=>lock('document:'+id,async()=>lock('assignment:'+id,async()=>{
    if(++ready===2)both.resolve();
    await gate.promise;
    throw Error('lost ack');
  }));
  const jobs=Promise.allSettled([run('a'),run('b')]);
  await both.promise;
  await assert.rejects(run('c'),/DOCUMENT_BUSY/);
  gate.resolve();
  const outcomes=await jobs;
  assert.ok(outcomes.every(x=>x.reason?.message==='lost ack'));
  assert.equal(total,0);assert.equal(high,2);
  assert.equal(await lock('next',async()=>true),true);
});

test('one concurrent extra copy only with both RSS and charged memory headroom',async()=>{
  const {copyWidth}=await import('../src/reading-listening67/classroom-cta-automatic.js');
  const width=(rss,used,max=128)=>copyWidth({rss:rss*1048576,read:p=>String((p.endsWith('max')?max:used)*1048576)});
  assert.equal(width(121,71),2);
  assert.equal(width(121,85),1);
  assert.equal(width(141,72),1);
  assert.equal(width(91,70,100),1);
  assert.equal(width(101,70,NaN),1);
});

test('alerts survive restart, include slow or unacknowledged targets and close only after complete readback',()=>{
  const base=Date.parse('2026-12-12T00:00:00Z');
  const task={courseId:'101',courseWorkId:'102',product:'reading_homework',assignmentCode:'fixture-cta',
    expected:20,copies:20,verified:0,observed:20,review:0,unknown:0,oldest:base,firstSeen:base};
  let state={};
  const events=[];
  const poll=(at,rows=[task])=>{updateActivationAlerts(state,rows,base+at*minute,(stage,item)=>events.push({stage,...item}));};
  poll(9);assert.equal(events.length,0);
  poll(10);state=JSON.parse(JSON.stringify(state));poll(11);
  assert.equal(events.length,1);assert.equal(events[0].reason,'CTA_CLASS_NO_LINK_10M');
  task.verified=19;poll(14);poll(29);assert.equal(state.alerts.length,1);
  poll(30);poll(33);
  assert.equal(events.at(-1).reason,'CTA_MISSING_AFTER_30M');
  task.unknown=1;poll(34);assert.equal(events.at(-1).reason,'CTA_ACK_RECONCILIATION_REQUIRED');
  poll(35,[]);assert.equal(events.length,3);assert.equal(state.alerts.length,1);
  task.unknown=0;task.review=1;poll(36);assert.equal(events.at(-1).reason,'CTA_TARGET_REVIEW_REQUIRED');
  task.review=0;task.copies=19;task.observed=19;poll(37);
  assert.equal(events.at(-1).level,'waiting');assert.equal(events.at(-1).reason,'CTA_WAITING_FOR_DOCS');
  Object.assign(task,{copies:20,observed:20,verified:20});poll(38);poll(39);
  assert.equal(events.at(-1).stage,'activation_resolved');assert.equal(state.alerts.length,0);
  const missing={...task,expected:null,copies:null,verified:0,reason:'OWNER_NOT_MAPPED'};
  poll(40,[missing]);assert.equal(events.at(-1).responsible,'mapping');
});

test('unrecognized markers report opaque keys, do not retain prose or flag the known Q51 spelling',async()=>{
  const {unregisteredK67Codes}=await import('../src/reading-listening67/classroom-cta-automatic.js');
  const line=text=>({paragraph:{elements:[{textRun:{content:text}}]}});
  const items=['67-speaking-unknown-999','67-speaking-unknown-999','67-reading-known','hw-writing-67-practice-q51','private prose'].map(line);
  const markers=new Map([['reading',{codes:['67-reading-known']}],['writing',{codes:['hw-writing-67-practice-skills']}]]);
  const next=unregisteredK67Codes({tabs:[{childTabs:[{documentTab:{body:{content:items}}}]}]},markers);
  assert.equal(next.length,1);assert.match(next[0],/^[a-f0-9]{64}$/);
});

test('Group unresolved buttons by account, course and cause. Missing evidence never resolves them',()=>{
  let s={},seq=[];
  const entries=new Map([['k1','p'],['k2','p'],['k3','q'],['k4','p']]);
  const row=(key,reason,status='review')=>({courseId:'100',courseWorkId:'101',product:key==='k1'?'reading_practice':'listening_practice',
    assignmentCode:'test',targets:[{key,status,reason}]});
  const poll=items=>updateActivationCases(s,items,entries,0,(event,x)=>seq.push([event,x]));
  const wait='CTA_AWAITING_SELF_CONFIRMATION',bad='CTA_CONFIRMATION_NO_ELIGIBLE_PROFILE_REVIEW_REQUIRED';
  const gap=[row('k1',bad),row('k2',bad),row('k3',bad),row('k4',wait,'verified')];
  poll(gap);assert.equal(s.cases.length,3);
  assert.equal(s.cases[0][1].buttons.length,2);
  assert.equal(s.cases[0][1].responsible,'mapping');
  assert.equal(s.cases[2][1].responsible,'student');
  s=JSON.parse(JSON.stringify(s));
  poll([]);poll(gap);assert.equal(seq.length,3);
  poll([row('k1',null,'verified')]);assert.equal(s.cases.length,3);
  poll([row('k2',null,'verified')]);assert.equal(s.cases.length,2);
  assert.equal(seq.at(-1)[0],'activation_case_closed');
});

test('Writing read-only evidence is conditional on exact delivery and actual turn-in',()=>{
  const source={documentId:'abc',submissionState:'TURNED_IN'},row={assignmentCode:'writing'};
  const receipt={assignmentId:'issued',contentVersion:1};
  const check=(change={},state=source)=>writingReadback({ok:true,...row,...receipt,documentId:'abc',
    status:'review',linkStatus:'current',readOnlyVerified:true,...change},row,receipt,state);
  assert.equal(check().status,'verified');
  for(const bad of [{ok:false},{assignmentCode:'different'},{contentVersion:2},{assignmentId:'other'},
    {documentId:'wrong'},{status:'eligible'},{readOnlyVerified:false},{linkStatus:'conflict'},{linkStatus:'missing'}])
    assert.throws(()=>check(bad),/CTA_WRITING_/);
  for(const state of ['RETURNED','CREATED','RECLAIMED_BY_STUDENT',undefined])
    assert.throws(()=>check({},{...source,submissionState:state}),/SUBMISSION_MISMATCH/);
  assert.equal(check({status:'eligible',readOnlyVerified:undefined},{...source,submissionState:'RETURNED'}).status,'verified');
});

test('Personal Homework cards keep ordinary links separate from the one-time Classroom choice',async()=>{
  const event={doc_id:'example_private_doc_0001',classroom_course_id:'101',coursework_id:'102',submission_id:'103',
    student_id:'104',class_name:'IC99991'};
  const id='00000000-0000-4000-8000-000000000001';
  const link='https://tranhoangduc90.github.io/izone-ai-team-pages/classroom-confirmation/#'+id;
  for(const [name,marker,route] of [['reading_homework',reading,'/the-desolenator'],['listening_homework',code,undefined]]){
    let value={ok:true,state:'awaiting_student'},calls=0;
    const inspectConfirmation=createConfirmationInspector({name,token:'z'.repeat(48),fetcher:async(url,opts)=>{
      assert.equal(url,'http://izone-rl67-cta-confirmation:4341/internal/inspect');
      assert.equal(opts.redirect,'error');assert.notEqual(opts.headers.authorization,'Bearer '+'z'.repeat(48));
      assert.deepEqual(JSON.parse(opts.body),{id,product:name.replace('_','-'),assignmentCode:marker,
        documentId:event.doc_id,courseId:'101',courseWorkId:'102',submissionId:'103',googleUserId:'104',classCode:'IC99991'});
      calls++;
      return Response.json(value);
    }});
    const a=createNativeHomeworkCtaAdapter({name,request:async()=>assert.fail('no registration'),inspectConfirmation,
      settings:{lessons:[{code:marker,route}]}});
    const read=(url=link,more={})=>a.readVerified(event,marker,{className:event.class_name,code:marker,version:'v1',courseId:'101',courseWorkId:'102',...more},url);
    assert.equal((await read()).confirmationState,'awaiting_student');
    await assert.rejects(read(link+'?extra'),/SOURCE_MISMATCH/);
    await assert.rejects(read(link,{courseWorkId:'different'}),/SOURCE_MISMATCH/);
    assert.equal(calls,1);
    for(const reason of ['NO_ELIGIBLE_PROFILE','TOO_MANY_PROFILES','OWNER_UNRESOLVED','MAPPING_CONFLICT','CLASS_MISMATCH']){
      value={ok:true,state:'blocked',reason};await assert.rejects(read(),{code:'CTA_CONFIRMATION_'+reason+'_REVIEW_REQUIRED'});
    }
    value={ok:true,state:'ready',token:'unexpected'};
    await assert.rejects(read(),/RECEIPT_MISMATCH/);
    value={ok:true,state:'ready'};
    assert.equal((await read()).confirmationState,'ready');
  }
});

test('Legacy Homework must match the canonical page, original owner, actual document and current entitlement',async()=>{
  const root='https://tranhoangduc90.github.io/izone-ai-team-pages/';
  for(const [name,marker,route,page] of [
    ['reading_homework',reading,'/the-desolenator','reading-skills67/the-desolenator/'],
    ['reading_homework','67-reading-homework-butterflies-britain-tfng','/lesson12','reading-skills67/butterflies-britain-tfng/'],
    ['reading_homework','67-reading-materials-beyond-concrete-matching-information-nen-cap-1','/','reading-skills67/materials-beyond-concrete/'],
    ['listening_homework',code,undefined,'listening-homework/paper-on-public-libraries.html']]){
    const event={classroom_course_id:'601',coursework_id:'801',submission_id:'201',student_id:'301',
      class_name:'IC999991',doc_id:'fixture_personal_1001'};
    const assignment={className:event.class_name,version:'v1'};
    let owner={state:'mapped',studentRef:'owner',classId:'90001',classCode:event.class_name};
    const entry={code:marker,documentId:event.doc_id,version:'v1',studentRef:'owner',classId:'90001',classCode:event.class_name};
    const calls=[];
    const resolveLegacyOwner=async input=>{
      assert.deepEqual(input,{courseId:'601',googleUserId:'301'});
      return owner;
    };
    const request=async(path,body,query,options)=>{
      calls.push(path);
      const prefix=route?'/api/reading-skills67'+(route==='/'?'':route):'/api/listening-homework67';
      if(!route)assert.equal(query.assignmentCode,marker);
      if(body){
        assert.equal(path,prefix+'/admin/register-cta');
        assert.deepEqual(body,{...event,check_only:true});
        return {ok:true,status:'eligible',documentId:event.doc_id,assignmentCode:marker};
      }
      assert.equal(path,prefix+'/entry');
      assert.equal(options.sendCredential,false);
      assert.equal(query.documentId,event.doc_id);
      return {ok:true,entry};
    };
    const adapter=createNativeHomeworkCtaAdapter({name,request,resolveLegacyOwner,settings:{lessons:[{code:marker,route}]}});
    const link=root+page+'?server=1&assignmentCode='+marker+'&mode=student&class='+event.class_name+'&documentId='+event.doc_id;
    const go=url=>adapter.readVerified(event,marker,assignment,url);
    for(const bad of [link.replace(page,'other/'),link+'&class=IC999991',link.replace('student','teacher'),
      link.replace(event.doc_id,'other'),link+'&classroomHomework=1',link.replace('https://','https://other@')])
      await assert.rejects(go(bad),/CTA_LINK_CONFLICT/);
    owner.state='review';
    await assert.rejects(go(link),/CTA_LEGACY_OWNER_REVIEW_REQUIRED/);
    assert.equal(calls.length,0);
    owner.state='mapped';
    for(const field of ['studentRef','version','classCode','classId','code','documentId']){
      const saved=entry[field];
      entry[field]='other';
      await assert.rejects(go(link),/CTA_ENTRY_MISMATCH/);
      entry[field]=saved;
    }
    assert.equal((await go(link)).status,'verified');
  }
});

test('probe upgrades, 429 and frozen Coursework times do not grant access or erase the ordinary deadline',async()=>{
  const room=classroom(500),other=classroom(501),id=room.courseId;
  let now=Date.now(),calls=0,limit=0;
  const key=id+'/700',version=new Date(now-5*60*minute).toISOString();
  const originalDeadline=now+360*minute;
  let checkpoint={discoveryEpoch:now,monitored:[id],approvedCourses:[id],pending:[[key,originalDeadline]],
    work:[[key,{v:version,at:now-60*minute,attempted:true}]]};
  let mode='live',active=[room],digest='a'.repeat(64),quota=false;
  const item={courseId:id,courseworkId:'700',sourceVersion:version};
  const inventory={
    async *copyAssignments(courseId){ yield {...item,courseId}; },
    async copySignal(c,w){
      assert.equal(c,id);
      assert.equal(w,'700');
      calls++;
      if(quota)throw Object.assign(Error('quota'),{status:429,retryAfter:'300'});
      return {digest,count:20};
    },
  };
  const managed=new Map([room,other].map(c=>[c.courseId,{
    courseId:c.courseId,classroomName:c.classCode,readers:[{inventory}],
  }]));
  const logs=[];
  const check=async()=>{
    const svc=createCtaActivation({
      clock:()=>now,log:e=>logs.push(e),getPortal:async()=>portal(active,now),getMappings:async()=>active.map(approved),
      store:{policy:async()=>({mode}),load:async()=>structuredClone(checkpoint),save:async value=>{checkpoint=value;},
        overview:async()=>[{courseId:id,courseWorkId:'700',expected:20,verified:20,copies:20,observed:20}]},
    });
    const lane=await svc.begin({runId:randomUUID()});
    await lane.prepare(managed,true,()=>{limit++;});
    return lane.priority.map(c=>c.courseId);
  };
  assert.deepEqual(await check(),[]);
  assert.equal(calls,0);
  assert.deepEqual(await check(),[]);
  assert.equal(calls,1);
  now+=3*minute;
  mode='observe';
  assert.deepEqual(await check(),[]);
  assert.equal(calls,1);
  mode='live';quota=true;
  assert.deepEqual(await check(),[]);
  assert.equal(limit,1);
  assert.ok(logs.some(e=>e.stage==='activation_copy_poll_failed'&&e.next===now+5*minute));
  quota=false;digest='b'.repeat(64);now+=4*minute;
  assert.deepEqual(await check(),[]);
  assert.equal(calls,2);
  assert.equal(new Map(checkpoint.pending).get(key),originalDeadline);
  now+=minute;
  assert.deepEqual(await check(),[id]);
  assert.equal(calls,3);
  assert.equal(logs.filter(e=>e.stage==='activation_copy_set_changed').length,1);
  // Existing managed room has only now become eligible. Its aged latest work wakes up.
  active=[room,other];
  assert.deepEqual((await check()).sort(),[id,other.courseId].sort());
  assert.equal(calls,3);
  assert.doesNotMatch(JSON.stringify(logs),/aaaaaaa|bbbbbbb/);
});
