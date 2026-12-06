import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomaticClassroomCtaScan} from '../src/reading-listening67/classroom-cta-automatic.js';

const releaseAt = '2026-12-06T10:03:29.613Z';
const sourceVersion = '2026-12-06T10:00:00.000Z';
const marker = '67-practice-reading_fixture';
const course = id => ({id, name:'Scheduled practice '+id,courseState:'ACTIVE'});
const draft = (id, schedule) => ({
  id:String(Number(id)*100+20),courseId:id,workType:'ASSIGNMENT',state:'DRAFT',updateTime:sourceVersion,
  ...(schedule ? {scheduledTime:schedule} : {}),
  materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:'scheduled_template_'+id}}}],
});

function fixture({maxScheduleCourses, courses, problem, fallback = false, pending = new Map()}) {
  const reads = [], saved = [], cleared = [], calls = [];
  const request = account => async (path, params) => {
    if (path === 'courses') return {courses:courses.map(course)};
    const [, courseId, resource] = path.split('/');
    assert.equal(resource,'courseWork');
    const isDraft = params.courseWorkStates === 'DRAFT';
    reads.push({courseId,isDraft,account});
    const failure = isDraft && problem?.(courseId, account);
    if (failure) throw Object.assign(Error(failure), {code:failure});
    return {courseWork:isDraft && pending.has(courseId) ? [draft(courseId,pending.get(courseId))] : []};
  };
  const observer = {
    async capture(value) { saved.push(value); },
    async clearIfObserved(value) { cleared.push(value); },
  };
  const docs = {async read(documentId){return {documentId,body:{content:[]}};}};
  const scanner = createAutomaticClassroomCtaScan({
    get:request('main'),...(fallback ? {fallbackGet:request('fallback'),fallbackDocs:docs} : {}),
    docs,adapters:[{
      name:'reading_practice',observesSchedules:true,readOnly:true,findCode:() => marker,
      async registerAssignment() { assert.fail('Reading a DRAFT cannot register an assignment'); },
    }],
    maxCourses:1,maxAssignments:1,maxCopies:1,maxScheduleCourses,
    classroomSchedules:observer,log:event=>calls.push(event),clock:()=>0,
  });
  return {scanner,reads,saved,cleared,calls};
}

test('a bounded draft rotation reaches a class ahead of the publication rotation', async () => {
  const courses = Array.from({length:24},(_,i)=>String(1000+i));
  const f = fixture({courses,maxScheduleCourses:8,pending:new Map([['1013',releaseAt],['1014',null]])});
  await f.scanner({runId:'first'});
  assert.equal(f.saved.length,0);
  await f.scanner({runId:'second'});
  assert.deepEqual(f.saved.map(item=>[item.courseId,item.scheduledAt]),[['1013',releaseAt]]);
  assert.deepEqual(f.cleared.map(item=>[item.courseId,item.scheduledAt]),[['1014',null]]);
  assert.deepEqual(f.reads.filter(item=>!item.isDraft).map(item=>item.courseId),['1000','1001']);
  assert.deepEqual(f.calls.filter(item=>item.stage==='automatic_classroom_schedule_pass')
    .map(item=>[item.scheduledCourseReads,item.eligibleCourses]),[[8,24],[8,24]]);
});

test('the second verified reader handles a missing primary course', async () => {
  const f = fixture({
    courses:['1000','1001'],maxScheduleCourses:2,fallback:true,pending:new Map([['1001',releaseAt]]),
    problem:(id,account)=>id==='1001'&&account==='main'?'CTA_CLASSROOM_GET_404':null,
  });
  assert.equal((await f.scanner({runId:'fallback'})).status,'done');
  assert.deepEqual(f.saved.map(item=>item.courseId),['1001']);
  assert.deepEqual(f.reads.filter(item=>item.courseId==='1001').map(item=>item.account),['main','fallback']);
});

test('quota stops publication work and the next available slot advances its schedule cursor', async () => {
  const courses = Array.from({length:20},(_,i)=>String(1000+i));
  const f = fixture({
    courses,maxScheduleCourses:8,problem:id=>id==='1000'?'CTA_CLASSROOM_GET_429':null,
    pending:new Map([['1010',releaseAt]]),
  });
  const limited=await f.scanner({runId:'limited'});
  assert.equal(limited.rateLimited,true);
  assert.equal(f.reads.filter(item=>!item.isDraft).length,0);
  assert.equal(f.reads.filter(item=>item.isDraft).length,8);
  const again=await f.scanner({runId:'after-cooldown'});
  assert.equal(again.rateLimited,undefined);
  assert.deepEqual(f.saved.map(item=>item.courseId),['1010']);
});

test('the default retains the co-located schedule read and a zero-cost configuration', async () => {
  const f = fixture({courses:['1000','1001'],maxScheduleCourses:0,pending:new Map([['1000',releaseAt]])});
  await f.scanner({runId:'existing-mode'});
  assert.deepEqual(f.reads.map(item=>[item.courseId,item.isDraft]),[['1000',false],['1000',true]]);
  assert.deepEqual(f.saved.map(item=>item.courseId),['1000']);
});
