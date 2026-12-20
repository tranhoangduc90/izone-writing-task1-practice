import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutomaticClassroomCtaScan } from '../test-support/classroom-inventory-fixture.js';

const assignmentTime = '2026-12-08T00:00:00.000Z';
const docsId = courseId => 'fixture_cta_template_' + courseId;

function forCourse(id) {
  const course = { id, name: 'QA course ' + id, courseState: 'ACTIVE' };
  const work = { id: id + '01', courseId: id, title: 'QA assignment', workType: 'ASSIGNMENT',
    state: 'PUBLISHED', updateTime: assignmentTime,
    materials: [{ driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: docsId(id) } } }] };
  return async path => {
    if (path === 'courses') return { courses: [course] };
    if (path.endsWith('/studentSubmissions')) return { studentSubmissions: [] };
    if (path.endsWith('/courseWork')) return { courseWork: [work] };
    assert.equal(path, 'courses/' + id + '/courseWork/' + work.id);
    return work;
  };
}

test('a scoped Docs rejection leaves independent coursework within the same scan available', async () => {
  const log = [];
  const registered = [];
  const primaryReads = [];
  const fallbackReads = [];
  const scan = createAutomaticClassroomCtaScan({
    get: forCourse('1001'), fallbackGet: forCourse('1002'),
    docs: { async read(documentId) {
      primaryReads.push(documentId);
      throw Object.assign(Error('Google Docs rate limit fixture'), {
        code: 'DOC_HTTP_429', status: 429, retryAfter: '120', scopedGoogleQuota: true,
      });
    } },
    fallbackDocs: { async read(documentId) {
      fallbackReads.push(documentId);
      return { documentId, body: { content: [] } };
    } },
    adapters: [{
      name: 'reading_homework', findCode: () => 'qa-reading-k67',
      async registerAssignment({ courseId, course }) {
        registered.push(courseId);
        return { ok: true, status: 'eligible', className: course.classroomName };
      },
    }],
    maxCourses: 6, maxAssignments: 1, maxCopies: 1,
    log: event => log.push(event),
  });

  const result = await scan({ runId: 'scope-fixture' });
  assert.deepEqual(primaryReads, [docsId('1001')], 'the limited account was exercised');
  assert.deepEqual(fallbackReads, [docsId('1002')], 'independent template remains available in the same slot');
  assert.deepEqual(registered, ['1002']);
  assert.equal(result.status, 'partial');
  assert.notEqual(result.rateLimited, true, 'the whole scanner must remain available');
  assert.ok(log.some(event => event.errorCode === 'DOC_HTTP_429' && event.courseId === '1001'));
});

test('the next scanner process reopens the exact deferred coursework after its deadline', async () => {
  let now = 0;
  let record;
  const registered = [];
  const retry = {
    async due() { return record?.nextAt <= now ? [record] : []; },
    async postpone(courseId, courseWorkId, nextAt) { record = { courseId, courseWorkId, nextAt }; },
    async settle(courseId, courseWorkId) {
      assert.deepEqual([courseId, courseWorkId], [record.courseId, record.courseWorkId]);
      record = undefined;
    },
  };
  const makeScan = () => createAutomaticClassroomCtaScan({
    get: forCourse('1001'), fallbackGet: forCourse('1002'), quotaRetry: retry, clock: () => now,
    docs: { async read(documentId) {
      if (now < 120_000) throw Object.assign(Error('DOC_HTTP_429'), {
        code: 'DOC_HTTP_429', scopedGoogleQuota: true, retryAt: 120_000,
      });
      return { documentId, body: { content: [] } };
    } },
    fallbackDocs: { async read(documentId) { return { documentId, body: { content: [] } }; } },
    adapters: [{
      name: 'reading_homework', findCode: () => 'qa-reading-k67',
      async registerAssignment({ course, courseWorkId }) {
        registered.push(courseWorkId);
        return { ok: true, status: 'eligible', className: course.classroomName };
      },
    }],
    maxCourses: 6, maxAssignments: 1, maxCopies: 1,
  });

  await makeScan()({ runId: 'first-process' });
  assert.deepEqual(record, { courseId: '1001', courseWorkId: '100101', nextAt: 120_000 });
  assert.deepEqual(registered, ['100201']);
  now = 120_000;
  await makeScan()({ runId: 'replacement-process' });
  assert.equal(record, undefined);
  assert.deepEqual(registered, ['100201', '100201', '100101']);
});

test('Writing local capacity survives restart without freezing Reading on the same work',async()=>{
  let now=1000, deadline=0, calls=0, other=0;
  const queue=new Map();
  const quotaRetry={
    async writingUntil(){return deadline},
    async pauseWriting(at){deadline=Math.max(deadline,at)},
    async postpone(courseId,courseWorkId,nextAt){queue.set(courseWorkId,{courseId,courseWorkId,nextAt})},
    async due(){return [...queue.values()].filter(x=>x.nextAt<=now)},
    async settle(id,key){queue.delete(key)}
  };
  const make=()=>createAutomaticClassroomCtaScan({
    get:forCourse('1001'),clock:()=>now,quotaRetry,
    docs:{async read(documentId){return {documentId,body:{content:[]}}}},
    adapters:['writing_homework','reading_homework'].map(name=>({
      name,findCode:()=>name,async registerAssignment({course}){
        if(name==='writing_homework'){
          if(++calls===1)throw Object.assign(Error('busy'),{status:503,code:'GOOGLE_RATE_LIMITED',retryAfter:'55'});
        }else other++;
        return {ok:true,status:'eligible',className:course.classroomName}
      }
    }))
  });
  const first=await make()({runId:'local-1'});
  assert.notEqual(first.rateLimited,true);
  assert.equal(other,1);
  assert.equal(deadline,56000);
  now=50000;
  await make()({runId:'local-2'});
  assert.equal(calls,1);assert.equal(other,2);
  now=56001;
  await make()({runId:'local-3'});
  assert.equal(calls,2);assert.equal(queue.size,0);
});

test('internal client forwards typed Writing waits only for a matching response',async()=>{
  const {createK67InternalClient}=await import('../src/reading-listening67/classroom-cta-clients.js');
  const budget={source:'writing_internal',scope:'docs_write',retryAtMs:90001};
  for(const [status,code,info,typed] of [[503,'GOOGLE_RATE_LIMITED',budget,true],
    [503,'GOOGLE_RATE_LIMITED',null,false],[503,'UNAVAILABLE',budget,false],[429,'GOOGLE_HTTP_429',budget,false]]){
    const call=createK67InternalClient({origin:'http://localhost',token:'a'.repeat(32),
      fetcher:async()=>Response.json({code,budget:info},{status,headers:{'Retry-After':'30'}})});
    await assert.rejects(call('/register',{}),err=>err.code===code&&err.status===status&&
      err.retryAfter==='30'&&err.budgetScope===(typed?'docs_write':undefined)&&
      err.retryAtMs===(typed?90001:undefined));
  }
});

test('Writing isolation is opt-in per rollout and rejects ambiguous class selectors',async()=>{
  const {writingIsolationMode}=await import('../src/reading-listening67/classroom-cta-automatic.js');
  assert.equal(writingIsolationMode(),false);
  assert.equal(writingIsolationMode('1'),true);
  const includes=writingIsolationMode('pilot:100,200');
  assert.equal(includes('100'),true);
  assert.equal(includes('10'),false);
  for(const invalid of ['pilot:','pilot:100,','all','pilot:01'])assert.throws(()=>writingIsolationMode(invalid));
});
