import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessSharedCta, createClassroomCtaDiscovery, createClassroomCtaInventory } from '../src/reading-listening67/classroom-cta-discovery.js';

const base = 'courses/100/courseWork';
const doc = 'document_123456789012345';
const timestamp = '2026-11-19T02:15:00Z';
const work = { id: '200', courseId: '100', state: 'PUBLISHED', updateTime: timestamp };
const speaking = [{ courseId: '100', courseWorkId: '200', assignmentCode: '67-speaking-paraphrase', deliveryMode: 'docs_cta' }];
const course = { courseId: '100', classCode: 'IC-TEST', shared: true, speaking };
const row = (files, extra = {}) => ({
  id: 'submission', userId: 'owner', courseId: '100', courseWorkId: '200',
  assignmentSubmission: { attachments: files.map(driveFile => ({ driveFile })) },
  ...extra,
});
const googleDoc = { id: doc, alternateLink: 'https://docs.google.com/document/d/' + doc + '/edit' };

test('reuses pages for both scanners and notices a late copy without a Coursework update', async () => {
  const requests = [];
  let files = [];
  const scan = createClassroomCtaDiscovery({
    get: async (path, params) => {
      requests.push(path);
      if (path === base) return { courseWork: [work] };
      assert.equal(path, base + '/200/studentSubmissions');
      assert.match(params.fields, /driveFile\(id,alternateLink\)/);
      return { studentSubmissions: [row(files)] };
    },
  });
  const before = await scan(course);
  assert.equal(before.sources.length, 0);
  assert.equal(before.speaking[0].submissions[0].documentId, null);
  files = [googleDoc];
  const after = await scan(course);
  assert.equal(after.sources[0].documentId, doc);
  assert.equal(after.sources[0].classroom.studentId, 'owner');
  assert.equal(after.sources[0].classroom.sourceVersion, timestamp);
  assert.equal(after.speaking[0].submissions[0].documentId, doc);
  assert.deepEqual(requests, [base, base + '/200/studentSubmissions', base, base + '/200/studentSubmissions']);
});

test('keeps shared attachments when the Speaking snapshot requires review', async () => {
  const scan = createClassroomCtaDiscovery({ get: async path => path === base
    ? { courseWork: [work] }
    : { studentSubmissions: [row([googleDoc, { id: 'not-a-doc' }])] } });
  const result = await scan(course);
  assert.equal(result.sources.length, 1);
  assert.equal(result.speaking[0].reason, 'CLASSROOM_COPY_AMBIGUOUS');
  assert.equal(result.speaking[0].submissions, undefined);
});

test('does not infer closed Speaking work from missing or inaccessible Coursework', async () => {
  const calls = [];
  const scan = createClassroomCtaDiscovery({
    get: async path => {
      calls.push(path);
      if (path === base) return {};
      throw Object.assign(new Error('not accessible'), { code: 'CLASSROOM_FORBIDDEN' });
    },
  });
  await assert.rejects(scan(course), { code: 'CLASSROOM_FORBIDDEN' });
  assert.deepEqual(calls, [base, base + '/200']);
});

test('rejects wrong scope, mismatched attachment and repeated page token', async () => {
  for (const [candidate, nextPageToken, code] of [
    [row([googleDoc], { courseWorkId: '201' }), undefined, 'CLASSROOM_SUBMISSION_IDENTITY'],
    [row([{ ...googleDoc, id: 'wrong' }]), undefined, 'CLASSROOM_ATTACHMENT_IDENTITY'],
    [row([googleDoc]), 'repeat', 'CLASSROOM_PAGE_TOKEN_INVALID'],
  ]) {
    const scan = createClassroomCtaDiscovery({ get: async path => path === base
      ? { courseWork: [work] }
      : { studentSubmissions: [candidate], nextPageToken } });
    await assert.rejects(scan(course), { code });
  }
});

test('preserves Speaking direct and explicit unpublished lifecycle decisions', async () => {
  const heard = [];
  const scan = createClassroomCtaDiscovery({
    get: async path => {
      heard.push(path);
      return path === base + '/200' ? work : { ...work, id: '201', state: 'DELETED' };
    },
  });
  const result = await scan({ ...course, shared: false, speaking: [
    { ...speaking[0], deliveryMode: 'direct' }, { ...speaking[0], courseWorkId: '201' },
  ] });
  assert.deepEqual(heard, [base + '/200', base + '/201']);
  assert.deepEqual(result.speaking.map(item => item.status), ['direct', 'not_published']);
});

test('predicts dispatch without reviving an old ready source or taking a lease', () => {
  const source = { classroom: { studentId: 'owner', sourceVersion: timestamp } };
  const prior = { student_id: 'owner', source_version: timestamp, cta_state: 'ready', cta_pipeline_version: 2 };
  const now = Date.parse(timestamp);
  assert.equal(assessSharedCta(source, null, now), 'new');
  assert.equal(assessSharedCta(source, prior, now), 'no_change');
  assert.equal(assessSharedCta(source, { ...prior, cta_pipeline_version: 1 }, now), 'historical_baseline');
  assert.equal(assessSharedCta(source, { ...prior, student_id: 'other' }, now), 'owner_conflict');
  const pending = { ...prior, cta_state: 'pending', cta_lease_until: new Date(now + 30_000) };
  assert.equal(assessSharedCta(source, pending, now), 'publish_existing_lease');
  assert.equal(assessSharedCta(source, { ...pending, cta_enqueued_at: new Date(now) }, now), 'in_flight');
  const retry = { ...prior, cta_state: 'error', cta_attempts: 7, cta_retry_at: new Date(now + 1000) };
  assert.equal(assessSharedCta(source, retry, now), 'backoff');
  assert.equal(assessSharedCta(source, retry, now + 1000), 'retry_due');
  assert.equal(assessSharedCta(source, { ...retry, cta_attempts: 8 }, now + 1000), 'retry_exhausted');
});

test('discovers active managed classes beyond K67 and published student-copy templates before copies exist', async () => {
  const template = { driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: doc } } };
  const share = { driveFile: { shareMode: 'VIEW', driveFile: { id: 'different_template_12345' } } };
  const read = createClassroomCtaInventory({ get: async (path, params) => {
    if (path === 'courses') {
      assert.equal(params.teacherId, 'me');
      assert.equal(params.courseStates, 'ACTIVE');
      return !params.pageToken
        ? { courses: [{ id: '100', name: 'QA Course 56', courseState: 'ACTIVE' }], nextPageToken: 'second' }
        : { courses: [{ id: '101', name: 'New Course', courseState: 'ACTIVE' }] };
    }
    assert.equal(path, base);
    assert.equal(params.courseWorkStates, 'PUBLISHED');
    return { courseWork: [
      { ...work, title: 'Fast Food', workType: 'ASSIGNMENT', materials: [share, template] },
      { ...work, id: '201', workType: 'ASSIGNMENT', materials: [share] },
      { ...work, id: '202', workType: 'SHORT_ANSWER_QUESTION', materials: [template] },
    ] };
  } });
  const courses = [];
  for await (const item of read.managedCourses()) courses.push(item);
  assert.deepEqual(courses, [
    { courseId: '100', classroomName: 'QA Course 56' },
    { courseId: '101', classroomName: 'New Course' },
  ]);
  const assignments = [];
  for await (const item of read.copyAssignments('100')) assignments.push(item);
  assert.deepEqual(assignments, [{
    courseId: '100', courseworkId: '200', title: 'Fast Food', sourceVersion: timestamp, templateIds: [doc],
  }]);
});

test('rejects duplicate classes, coursework from another class and duplicate copy templates', async () => {
  const material = { driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: doc } } };
  const courseRow = { id: '100', name: 'Test', courseState: 'ACTIVE' };
  const cases = [
    [{ courses: [courseRow, courseRow] }, 'managedCourses', 'CLASSROOM_MANAGED_COURSE_INVALID'],
    [{ courseWork: [{ ...work, courseId: '101' }] }, 'copyAssignments', 'CLASSROOM_COURSEWORK_INVALID'],
    [{ courseWork: [{ ...work, workType: 'ASSIGNMENT', materials: [material, material] }] },
      'copyAssignments', 'CLASSROOM_COPY_TEMPLATE_INVALID'],
  ];
  for (const [reply, operation, code] of cases) {
    const read = createClassroomCtaInventory({ get: async () => reply });
    await assert.rejects(async () => {
      for await (const _ of read[operation]('100')) { /* Consume the stream. */ }
    }, { code });
  }
});

test('copy signal survives reordering, detects a changed learner or file and rejects incomplete pagination',async()=>{
  const other={id:'second',userId:'another'};
  let members=[row([googleDoc]),row([],other)],cycle=false;
  const get=async(path,query)=>{
    if(path===base+'/200')return work;
    assert.equal(path,base+'/200/studentSubmissions');
    if(query.pageToken)return {studentSubmissions:[members[1]],...(cycle?{nextPageToken:'p2'}:{})};
    return {studentSubmissions:[members[0]],nextPageToken:'p2'};
  };
  const signal=()=>createClassroomCtaInventory({get}).copySignal('100','200');
  const found=await createClassroomCtaDiscovery({get})({
    courseId:'100',classCode:'TEST',courseWorkId:'200',shared:true,templateIds:['template'],trackCopies:true,
  });
  const baseline=await signal();
  assert.equal(baseline.count,2);
  assert.match(baseline.digest,/^[a-f0-9]{64}$/);
  assert.equal(baseline.digest,found.copySignal);
  members.reverse();
  members[0].state='TURNED_IN';
  assert.deepEqual(await signal(),baseline);
  members[0]=row([],{...other,userId:'different'});
  assert.notEqual((await signal()).digest,baseline.digest);
  members[0]=row([googleDoc],other);
  assert.notEqual((await signal()).digest,baseline.digest);
  cycle=true;
  await assert.rejects(signal(),/CLASSROOM_PAGE_TOKEN_INVALID/);
  cycle=false;
  members[0]=members[1];
  await assert.rejects(signal(),/CLASSROOM_SUBMISSION_DUPLICATE/);
});
