import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomaticClassroomCtaScan} from '../src/reading-listening67/classroom-cta-automatic.js';
import {automaticCtaPeriod,createK67CtaRuntime} from '../src/reading-listening67/classroom-cta-runtime.js';

function fixture({count,maxCourses,maxAssignments,pilotCourseId,priorityCourseIds,overrideAdapter,log}){
  const sourceVersion='2026-12-06T01:00:00Z';
  const courses=Array.from({length:count},(_,i)=>({id:String(1000+i),name:'Existing managed class '+i,courseState:'ACTIVE'}));
  const works=new Map(courses.map(course=>[course.id,1])), inspected=[], templates=[];
  const limited=new Map(), newPosts=new Map();
  function work(courseId,index){
    return {id:String(Number(courseId)*100+index),courseId,title:'QA Classroom assignment',workType:'ASSIGNMENT',
      updateTime:sourceVersion,state:'PUBLISHED',
      materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:'fixture_template_'+courseId+'_'+index}}}]};
  }
  let apiCalls=0;
  function throttle(key,code){
    if (!limited.get(key)) return;
    limited.set(key,limited.get(key)-1);
    throw Object.assign(Error('Google HTTP 429 fixture'),{code});
  }
  const get=async(path,params)=>{
    apiCalls++;
    throttle(path,'CTA_CLASSROOM_GET_429');
    if(path==='courses'){
      const start=Number(params.pageToken??0),end=start+100;
      assert.equal(params.teacherId,'me');
      return {courses:courses.slice(start,end),...(end<courses.length?{nextPageToken:String(end)}:{})};
    }
    if (path.endsWith('/studentSubmissions'))return {studentSubmissions:[]};
    const [,c,,w]=path.split('/');
    if (w)return work(c,Number(w)-Number(c)*100);
    return {courseWork:[...(newPosts.get(c)??[]).map(index=>work(c,index)),
      ...Array.from({length:works.get(c)??0},(_,index)=>work(c,index+1))]};
  };
  const docs={async read(id){
    apiCalls++;
    templates.push(id);
    throttle(id,'DOC_HTTP_429');
    return {documentId:id,tabs:[{tabProperties:{tabId:'fixture'},documentTab:{body:{content:[]}}}]};
  }};
  const adapter={name:'writing_fixture',readOnly:true,priorityCourseIds,findCode:()=> 'fixture-writing-classroom',
    registerAssignment:async input=>{
      assert.equal(input.readOnly,true);
      inspected.push({courseId:input.courseId,courseWorkId:input.courseWorkId});
      return {ok:true,status:'eligible',created:false,className:input.course.classroomName};
    }};
  const pilots=[];
  const pilot = pilotCourseId && {...adapter,name:'scoped_practice',
    scopes:[{courseId:pilotCourseId,courseWorkId:pilotCourseId+'01'}],
    async registerAssignment(input){
      pilots.push(input.courseId);
      return {ok:true,status:'eligible',created:false,className:input.course.classroomName};
    }};
  const scan=createAutomaticClassroomCtaScan({get,docs,adapters:overrideAdapter?[overrideAdapter]:pilot?[adapter,pilot]:[adapter],maxCourses,maxAssignments,clock:()=>0,log});
  return {scan,courses,works,inspected,pilots,limited,templates,newPosts,get apiCalls(){return apiCalls;}};
}

test('Google quota preserves the interrupted coursework and allows the ordinary rotation to progress',async()=>{
  const f=fixture({count:8,maxCourses:2,maxAssignments:3});
  f.works.set('1000',12);
  const target='fixture_template_1000_2';
  f.limited.set(target,1);
  let now=0,slot=0;
  const runtime=createK67CtaRuntime({scanAutomatic:f.scan,clock:()=>now,nativeStore:{
    withAutomaticSlot(_publishedAt,execute){return execute(String(++slot));},
  }});
  const first=await runtime.tickAutomatic();
  assert.equal(first.rateLimited,true);
  assert.deepEqual(f.inspected.map(v=>v.courseWorkId),['100001']);
  const before=f.apiCalls;
  for(now=automaticCtaPeriod;now<3*automaticCtaPeriod;now+=automaticCtaPeriod){
    assert.deepEqual(await runtime.tickAutomatic(),{status:'cooling_down'});
    assert.equal(f.apiCalls,before);
  }
  f.newPosts.set('1000',[14,13]);
  f.limited.set('courses/1000/courseWork',1);
  assert.equal((await runtime.tickAutomatic()).rateLimited,true);
  now+=3*automaticCtaPeriod;
  const resumed=await runtime.tickAutomatic();
  assert.equal(resumed.status,'done');
  assert.ok(f.inspected.some(row=>row.courseId==='1001'),'ordinary class still advanced');
  assert.equal(f.templates.filter(id=>id===target).length,2,'exact coursework retried after cooldown');
  assert.ok(f.inspected.some(row=>row.courseWorkId==='100002'));
  assert.ok(f.inspected.some(row=>row.courseWorkId==='100003'));
});

test('A single-course scan alternates persistent quota retries with ordinary courses',async()=>{
  const f=fixture({count:4,maxCourses:1});
  f.limited.set('fixture_template_1000_1',20);
  for(let minute=0;minute<8;minute++)
    await f.scan({runId:'single-course-'+minute});
  const visited=new Set(f.inspected.map(row=>row.courseId));
  assert.deepEqual([...visited].sort(),['1001','1002','1003']);
});

test('A burst of newly opened classes is discovered without starving the existing 485-class rotation',async()=>{
  const f=fixture({count:485});
  const seen=new Map();
  for(let minute=0;minute<50;minute++){
    if(minute===1){
      for(let n=0;n<18;n++){
        const id=String(2000+n);
        f.courses.push({id,name:n%2?'QA new K67 class '+n:'QA new class outside K67 '+n,courseState:'ACTIVE'});
        f.works.set(id,1);
      }
    }
    const before=f.inspected.length;
    const result=await f.scan({runId:'scope-'+minute});
    assert.equal(result.status,'done');
    assert.equal(result.readOnly,true);
    assert.equal(result.courses,12);
    for(const row of f.inspected.slice(before))if(!seen.has(row.courseId))seen.set(row.courseId,minute);
  }
  assert.equal(seen.size,f.courses.length);
  for(let n=0;n<18;n++)assert.ok(seen.get(String(2000+n))<=3);
  assert.ok(Math.max(...seen.values())<=44);
});

test('An explicitly scoped product gets a scan slot while general discovery covers every course',async()=>{
  const f=fixture({count:31,maxCourses:6,maxAssignments:1,pilotCourseId:'1030'});
  for(let i=0;i<7;i++){
    const result=await f.scan({runId:'mixed-'+i});
    assert.equal(result.courses,6);
    assert.deepEqual(f.pilots,Array(i+1).fill('1030'));
  }
  assert.equal(new Set(f.inspected.map(row=>row.courseId)).size,31);
});

test('Newly published work bypasses the historical coursework cursor without consuming it',async()=>{
  const f=fixture({count:1,maxCourses:6,maxAssignments:1,pilotCourseId:'1000'});
  f.works.set('1000',5);
  for(let n=0;n<3;n++)await f.scan({runId:'old-'+n});
  assert.deepEqual(f.inspected.map(row=>row.courseWorkId),['100001','100002','100003']);
  f.newPosts.set('1000',[6]);
  await f.scan({runId:'just-published'});
  assert.equal(f.inspected.at(-1).courseWorkId,'100006');
  const before=f.inspected.length;
  for(let n=0;n<5;n++)await f.scan({runId:'continue-'+n});
  assert.ok(f.inspected.slice(before).some(row=>row.courseWorkId==='100004'));
  assert.ok(f.inspected.slice(before).some(row=>row.courseWorkId==='100005'));
});

test('a priority canary gets a slot and ordinary coursework remains in rotation',async()=>{
 const f=fixture({count:20,maxCourses:3,maxAssignments:1,priorityCourseIds:['1019']});
 await f.scan({runId:'scheduled-canary'});
 assert.deepEqual(f.inspected.map(row=>row.courseId),['1019','1000','1001']);
 f.inspected.length=0;
 await f.scan({runId:'scheduled-next'});
 assert.deepEqual(f.inspected.map(row=>row.courseId),['1019','1002','1003']);
});


test('Speaking hands mapped and legacy assignments to the name picker without requesting their copies',async()=>{
  const events=[];
  const considered=[];
  const f=fixture({count:3,maxCourses:3,log:event=>events.push(event),overrideAdapter:{
    name:'speaking_homework',readOnly:false,findCode:()=> '67-speaking-example',
    async registerAssignment(input){
      considered.push(input.courseId);
      const code={1000:'CLASSROOM_SPEAKING_USE_NAME_PICKER',1001:'CLASSROOM_SPEAKING_EXISTING_SOURCE'}[input.courseId];
      if(code)throw Object.assign(Error(code),{code});
      return {ok:true,status:'registered',className:input.course.classroomName,created:true};
    },
    async registerCopy(){assert.fail('No copy should be queued');},
  }});
  const result=await f.scan({runId:'erp-speaking-routing'});
  assert.equal(result.status,'done');
  assert.equal(result.created,1);
  assert.deepEqual(considered,['1000','1001','1002']);
  assert.deepEqual(events.filter(event=>event.status==='name_picker').map(event=>event.reason),[
    'CLASSROOM_SPEAKING_USE_NAME_PICKER','CLASSROOM_SPEAKING_EXISTING_SOURCE',
  ]);
});
