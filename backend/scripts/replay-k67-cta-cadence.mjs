// Offline matched workload. No credentials, classroom identifiers or network.
// Simulated time measures scheduling only. Database and provider latency belong
// in the separate before/after report. Only the historical baseline reads all
// synthetic classrooms. Compare the filter alone before trying a slower clock.
import assert from 'node:assert/strict';
import {createCtaCadence} from '../src/reading-listening67/classroom-cta-cadence.js';
import {createCtaActivation} from '../src/reading-listening67/classroom-cta-activation.js';
import {activationKey} from '../src/reading-listening67/classroom-cta-activation-store.js';
import {createAutomaticClassroomCtaScan} from '../src/reading-listening67/classroom-cta-automatic.js';
import {createAutomaticCtaScope} from '../src/reading-listening67/classroom-cta-cohorts.js';
import {readFixtureScope} from '../test-support/classroom-inventory-fixture.js';
import {createClassroomCtaDiscovery} from '../src/reading-listening67/classroom-cta-discovery.js';
import {createK67CtaRuntime} from '../src/reading-listening67/classroom-cta-runtime.js';

const minute=60_000,epoch=Date.UTC(2026,10,9),days=1440;
const version=t=>new Date(epoch+t*minute).toISOString();
const code='hw-writing-67-fixture';
function stats(values){
  const a=values.slice().sort((x,y)=>x-y);
  const value=p=>a[Math.ceil(p*a.length)-1]??null;
  return {n:a.length,median:value(.5),p95:value(.95),max:value(1)};
}
const count=(counts,key)=>{counts[key]=(counts[key]||0)+1;};
const rooms=Array.from({length:512},(_,i)=>({courseId:String(10000+i),classCode:'IC'+(50000+i),erpClassId:String(1000+i)}));
const classes=rooms.slice(0,9);
const listing=rooms.map(c=>({id:c.courseId,name:c.classCode,courseState:'ACTIVE'}));
const all=[];
function add(index,at,students){
  const courseId=classes[index].courseId;
  const id=String(1000000+all.length);
  const template='template_document_for_'+id;
  const work={id,courseId,title:'',state:'PUBLISHED',workType:'ASSIGNMENT',updateTime:version(at),
    materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:template}}}]};
  const copies=Array.from({length:students},(_,i)=>{
    const late=i===students-1;
    const joined=late&&Number(id)%2===0;
    const readyAt=late?at+7+Number(id)%18:at;
    const doc='personal_fixture_document_'+id+'_'+i;
    return {doc,late,joined,readyAt,submission:{id:'6'+id+i,userId:'5'+courseId+i,courseId,courseWorkId:id,
      state:'CREATED',assignmentSubmission:{attachments:[{driveFile:{id:doc,alternateLink:'https://docs.google.com/document/d/'+doc+'/edit'}}]}}};
  });
  all.push({courseId,id,at,work,copies,template});
}
// 229 existing published assignments. Only six have a relevant active code.
for(let i=0;i<229;i++)add(i%9,i<6?-100:-5000-i,i<6?4:0);
for(let i=0;i<48;i++)add((i*5)%9,20+Math.floor(i*27.25),3+i%4);
const tasks=new Map(all.map(x=>[x.id,x]));
const relevant=all.filter(x=>x.copies.length);
const markers=new Set(relevant.map(x=>x.template));
const submissions=new Map(relevant.flatMap(x=>x.copies.map(c=>[c.doc,{...c,work:x.id,at:x.at}])));
const byClass=new Map(classes.map(c=>[c.courseId,all.filter(x=>x.courseId===c.courseId).reverse()]));
const expected=[...submissions.keys()].sort();

async function replay(rollout,filtered=true){
  let outsideReads=0,oldestDue=0,repeated=0,prior=new Set();
  const cadence=createCtaCadence(rollout);
  let now=0,checkpoint={},scan,phase,peak=0,mainBusyUntil=-1,interrupted=false;
  const clock=()=>epoch+now*minute;
  const reads={},writes=new Map(),verified=new Map(),detected=new Map(),errors={},allocated=new Map(),registrations=new Set();
  const saved=new Set(),status=new Map(),restarts=new Set([82,351,712,1173]),depth=[];
  let doubleWrite=0,extra=0,wrong=0,slotVolume=0,pages=0,peakQueue=0;
  async function get(path,query={}){
    if(query.pageToken)pages++;
    slotVolume++;
    if(path==='courses'){
      count(reads,'classes');const start=Number(query.pageToken??0);
      return {courses:listing.slice(start,start+100),...(start+100<listing.length?{nextPageToken:String(start+100)}:{})};
    }
    const [,courseId,,id,kind]=path.split('/');
    if(!byClass.has(courseId))outsideReads++;
    if(kind==='studentSubmissions'){
      count(reads,phase==='main'?'mainSubmissions':'signalsAndSubmissions');
      const task=tasks.get(id);assert.equal(courseId,task.courseId);
      const data=task.copies.filter(c=>!c.joined||c.readyAt<=now).map(c=>c.readyAt<=now?c.submission:
        {...c.submission,state:'NEW',assignmentSubmission:{attachments:[]}});
      if(!interrupted&&now>=70&&task.at>0&&data.length>=2&&phase!=='main'){
        if(!query.pageToken)return {studentSubmissions:data.slice(0,1),nextPageToken:'interrupt'};
        if(query.pageToken==='interrupt'){
          interrupted=true;
          throw Object.assign(Error('incomplete'),{code:'CLASSROOM_SNAPSHOT_INCOMPLETE'});
        }
      }
      return {studentSubmissions:data};
    }
    if(id){count(reads,'courseWorkById');return tasks.get(id).work;}
    const list=byClass.get(courseId)??[];
    if(query.courseWorkStates==='DRAFT'){
      count(reads,'drafts');
      return {courseWork:list.filter(t=>t.at>now&&t.at-now<=40).map(t=>({...t.work,
        state:'DRAFT',updateTime:version(t.at-40),scheduledTime:version(t.at)}))};
    }
    count(reads,phase==='main'?'mainPublished':'published');
    return {courseWork:list.filter(t=>t.at<=now).map(t=>t.work)};
  }
  const docs={async read(id){
    if(!id.startsWith('template_'))extra++;
    return {documentId:id,revisionId:'r1',body:{content:[{startIndex:1,paragraph:{elements:[{textRun:{content:code+'\n'}}]}}]}};
  }};
  const store={
    policy:async()=>({mode:'live',limit:2}),
    load:async()=>structuredClone(checkpoint),save:async v=>{checkpoint=structuredClone(v);},
    register:async(row,action)=>action(),record:async()=>{},
    sync:async(row,receipt,copies)=>{
      const records=new Map();
      for(const source of copies){
        const k=activationKey(row,source);
        if(!status.has(k))status.set(k,{status:'pending',next:clock(),attempts:0});
        records.set(k,status.get(k));allocated.set(k,source.documentId);
      }
      return records;
    },
    claim:async(k,row,position)=>{Object.assign(status.get(k),{status:'running',position_hash:position});},
    async finish(k,row,outcome){
      Object.assign(status.get(k),outcome,{position_hash:outcome.position,next:outcome.next??Infinity});
      if(outcome.status==='verified'&&!verified.has(allocated.get(k)))verified.set(allocated.get(k),now);
    },
  };
  const check=event=>{
    const x=submissions.get(event.doc_id);
    if(!x||event.student_id!==x.submission.userId||event.submission_id!==x.submission.id||
      event.classroom_course_id!==x.submission.courseId||x.work!==event.coursework_id||now<x.readyAt){
      wrong++;throw Error('wrong destination');
    }
    // Charge target-specific proof reads separately from discovery.
    count(reads,'ownerProof');slotVolume++;
  };
  const adapter={name:'writing_homework',readOnly:false,observesSchedules:true,
    findCode:doc=>markers.has(doc.documentId)?code:undefined,
    async registerAssignment({courseId,courseWorkId,templateDocumentId}){
      const task=tasks.get(courseWorkId);
      assert.equal(courseId,task.courseId);assert.equal(templateDocumentId,task.template);
      assert.ok(task.at<=now);
      registrations.add(courseWorkId);
      return {ok:true,status:'registered',contentVersion:1,assignmentId:courseWorkId,className:classes.find(c=>c.courseId===courseId).classCode};
    },
    async registerCopy(event){
      check(event);
      if(writes.has(event.doc_id))doubleWrite++;
      writes.set(event.doc_id,now);
      return {ok:true,status:'verified',documentId:event.doc_id};
    },
    async inspectCopy(event){
      check(event);assert.ok(writes.has(event.doc_id));
      return {ok:true,documentId:event.doc_id,assignmentCode:code,assignmentId:event.coursework_id,contentVersion:1,status:'eligible',linkStatus:'current'};
    },
  };
  const schedules={capture:async x=>{saved.add(x.courseWorkId);},clearIfObserved:async()=>{},
    recentlyReleasedCourses:async()=>[...new Set(relevant.filter(t=>saved.has(t.id)&&t.at<=now&&t.at>now-20).map(t=>t.courseId))]};
  const log=e=>{
    if(e.stage==='activation_detected'&&!detected.has(e.courseWorkId))detected.set(e.courseWorkId,now);
    if(e.errorCode)count(errors,e.errorCode);
  };
  const start=()=>{
    const readClasses=async()=>({classes,mappings:classes.map(c=>({...c,status:'approved',approvedCourseReferences:1}))});
    const activation=createCtaActivation({cadence,store,clock,docs,log,lockDocument:(_id,fn)=>fn(),readClasses});
    const readScope=filtered?createAutomaticCtaScope({read67:readClasses}):readFixtureScope;
    return createAutomaticClassroomCtaScan({get,docs,cadence,activation,readScope,adapters:[adapter],clock,maxCourses:6,
      maxAssignments:1,maxCopies:1,classroomSchedules:schedules,maxScheduleCourses:180,log});
  };
  const discover=createClassroomCtaDiscovery({get});
  const main=createK67CtaRuntime({clock,cadence,nativeStore:{
    withSlot:async (slot,action)=>action(String(+slot)),ownership:async()=>1},
    listScope:async()=>({courses:classes.map(c=>({...c,shared:true})),missing:[]}),
    readSpeakingScopes:async()=>({ok:true,assignments:[]}),
    produce:async row=>{count(reads,'mainCourse');slotVolume++;await discover(row);return {status:'done',speaking:[]};}});
  scan=start();
  const misses=[];
  for(now=0;now<days;now++){
    slotVolume=0;
    if(now%(main.schedulePeriod/minute)===0){
      phase='main';await main.tick();
      // Simulated two-minute reservation for the common DB slot.
      mainBusyUntil=now+2;
    }
    if(now>=mainBusyUntil){
      phase='automatic';
      if(restarts.has(now))scan=start();
      await scan({runId:'offline-'+now});
    }
    peak=Math.max(peak,slotVolume);
    if(now%30===29){
      const due=[...submissions].filter(([doc,x])=>x.readyAt<=now&&!verified.has(doc));
      peakQueue=Math.max(peakQueue,due.length);
      for(const [doc,x] of due){
        oldestDue=Math.max(oldestDue,now-x.readyAt);
        if(prior.has(doc))repeated++;
      }
      prior=new Set(due.map(([doc])=>doc));
      depth.push(due.length);
      if(now%60===59)misses.push(...due.filter(([,x])=>x.readyAt<=now-60));
    }
  }
  const duration=late=>[...submissions].filter(([,s])=>s.at>=0&&s.late===late).map(([id,s])=>verified.get(id)-s.readyAt);
  const durationAll=[...submissions].filter(([,s])=>s.at>=0).map(([id,s])=>verified.get(id)-s.at);
  const seen=relevant.filter(t=>t.at>=0).map(t=>detected.get(t.id)-t.at);
  const result={rollout,filtered,outsideReads,oldestDue,repeated,requests:Object.values(reads).reduce((a,b)=>a+b,0),reads,continuations:pages,
    writes:writes.size,verified:verified.size,assignments:registrations.size,expected:expected.length,
    drafts:saved.size,planned:seen.length,interrupted,errors,peakQueue,queueEnd:depth.at(-1),
    hourMisses:misses.length,wrong,doubleWrite,docReads:extra,peakSlotVolume:peak,
    publicationToDetection:stats(seen),newReady:stats(duration(false)),lateReady:stats(duration(true)),
    publicationToReady:stats(durationAll)};
  console.log(JSON.stringify(result));
  assert.ok(interrupted);
  assert.equal(wrong+doubleWrite+misses.length,0);
  if(filtered)assert.equal(outsideReads,0);
  assert.equal(repeated,0);
  assert.deepEqual([...verified.keys()].sort(),expected);
  assert.equal(registrations.size,relevant.length);
  assert.ok(seen.every(Number.isFinite));
  assert.equal(saved.size,seen.length);
  return result;
}
const mode=process.argv[2]??'compare';
if(mode==='compare'){
  const before=await replay('off',false);
  const scoped=await replay('off');
  const after=await replay('all');
  for(const result of [scoped,after]){
    const reduction=1-result.requests/before.requests;
    console.log(JSON.stringify({rollout:result.rollout,reduction,unit:'simulated_minutes',network:false}));
    assert.ok(reduction>=0.5);
    for(const key of ['newReady','lateReady'])assert.ok(result[key].p95<=before[key].p95+2,key);
  }
}else{
  const policy={before:'off',current:'off',pilot:'pilot:'+classes[0].courseId,all:'all',
    pilotBefore:'pilot:'+classes[0].courseId,quarter:'group:25',half:'group:50'};
  assert.ok(Object.hasOwn(policy,mode));
  await replay(policy[mode],!['before','pilotBefore'].includes(mode));
}
