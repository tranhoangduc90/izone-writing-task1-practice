import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutomaticClassroomCtaScan } from '../src/reading-listening67/classroom-cta-automatic.js';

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
