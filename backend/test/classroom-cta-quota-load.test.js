import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutomaticClassroomCtaScan } from '../test-support/classroom-inventory-fixture.js';

const products = ['writing_fast_food', 'reading_homework', 'listening_homework', 'speaking_homework',
  'reading_practice', 'listening_practice'];
const since = '2026-12-08T01:00:00.000Z';
const minute = 60_000;

function replay({ scale, groups, maxCourses, maxCopies, lostAck=false }) {
  const reads = [0, 0];
  const inventory = [];
  const actualWrites = new Map();
  const receipts = new Map(), applied=new Set();
  let clock = 0, limitedUntil = 0;
  const peak = Math.ceil(245 * scale);
  for (const [index, product] of products.entries()) {
    const courses = scale > 1 && index % 2 === 0 ? 2 : 1;
    for (let batch = 0; batch < courses; batch++) {
      const courseId = String(5000 + index * 10 + batch);
      const courseworkId = courseId + '01';
      const templateId = 'qa_template_document_' + courseId;
      const copies = Array.from({ length: 4 }, (_, i) => ({
        docId: 'qa_personal_document_' + courseId + '_' + i, owner: '80' + courseId + i,
        submission: courseworkId + String(i + 1),
      }));
      inventory.push({ courseId, courseworkId, templateId, product, copies, reader: index === 0 ? 0 : 1 });
    }
  }
  const index = new Map(inventory.map(row => [row.courseId, row]));
  const get = reader => async path => {
    reads[reader]++;
    if (path === 'courses') return { courses: inventory.filter(row => row.reader === reader)
      .map(row => ({ id: row.courseId, name: 'QA Load ' + row.courseId, courseState: 'ACTIVE' })) };
    const [,courseId] = path.split('/');
    const row = index.get(courseId);
    const work = { id: row.courseworkId, courseId, title: 'QA work', state: 'PUBLISHED', workType: 'ASSIGNMENT',
      updateTime: since, materials: [{ driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: row.templateId } } }] };
    if (path.endsWith('/courseWork')) return { courseWork: [work] };
    if (path.endsWith('/studentSubmissions')) return { studentSubmissions: row.copies.map(copy => ({
      id: copy.submission, courseId, courseWorkId: row.courseworkId, userId: copy.owner,
      assignmentSubmission: { attachments: [{ driveFile: { id: copy.docId, alternateLink: 'https://docs.google.com/document/d/' + copy.docId + '/edit' } }] },
    })) };
    return work;
  };
  const docs = reader => ({ async read(templateId) {
    reads[reader]++;
    const row = inventory.find(item => item.templateId === templateId);
    assert.equal(reader, row.reader);
    if (reader === 0 && clock < 120_000) {
      limitedUntil = 120_000;
      throw Object.assign(Error('DOC_HTTP_429'), {
        code: 'DOC_HTTP_429', status: 429, scopedGoogleQuota: groups, retryAt: limitedUntil,
      });
    }
    return { documentId: templateId, body: { content: [] }, product: row.product };
  } });
  const adapters = products.map(product => ({
    name: product, scopes: inventory.filter(row => row.product === product)
      .map(({ courseId, courseworkId }) => ({ courseId, courseWorkId: courseworkId })),
    findCode: template => template.product === product ? 'qa-' + product : null,
    readOnly: false,
    registerAssignment: async ({ course }) => ({ ok: true, status: 'registered', className: course.classroomName }),
    async registerCopy(event, assignmentCode) {
      const row = index.get(event.classroom_course_id);
      const copy = row.copies.find(item => item.docId === event.doc_id);
      assert.equal(row.product, product);
      assert.equal(event.coursework_id, row.courseworkId);
      assert.equal(event.student_id, copy.owner);
      assert.equal(event.submission_id, copy.submission);
      const key = [assignmentCode, event.doc_id].join(':');
      if (!receipts.has(key)) {
        if(!applied.has(key)){
          actualWrites.set(key, (actualWrites.get(key) ?? 0) + 1);
          applied.add(key);
          if(lostAck&&applied.size===1)throw Object.assign(Error('lost'),{code:'CTA_PENDING'});
        }
        receipts.set(key, { clock, product });
      }
      return { documentId: event.doc_id, status: 'verified' };
    },
  }));
  const scan = createAutomaticClassroomCtaScan({
    get: get(0), fallbackGet: get(1), docs: docs(0), fallbackDocs: docs(1), adapters, clock: () => clock,
    maxCourses, maxAssignments: 1, maxCopies,
  });
  return async () => {
    const expected = inventory.length * 4;
    let globalPauseUntil = 0, firstAvailable = 0, whilePaused = 0;
    for (let slot = 0; slot < 42 && receipts.size < expected; slot++) {
      clock = slot * minute;
      if (clock < globalPauseUntil) continue;
      // Other measured calls occupy the background fixture; they do not confer ownership of any target.
      reads[0] += peak;
      const result = await scan({ runId: 'load-' + slot });
      if (result.rateLimited) globalPauseUntil = limitedUntil;
      if (slot === 0) firstAvailable = receipts.size;
      if (clock < limitedUntil) whilePaused = receipts.size;
    }
    const delays = [...receipts.values()].map(row => row.clock).sort((a, b) => a - b);
    const p95EligibleMinutes = delays[Math.ceil(delays.length * .95) - 1] / minute;
    assert.equal(receipts.size, expected);
    assert.deepEqual([...new Set([...receipts.values()].map(row => row.product))].sort(), [...products].sort());
    assert.ok([...actualWrites.values()].every(count => count === 1));
    const bySubject=Object.fromEntries(products.map(product=>{
      const group=[...receipts.values()].filter(r=>r.product===product).map(r=>r.clock/minute).sort((a,b)=>a-b);
      return [product,group[Math.ceil(group.length*.95)-1]];
    }));
    return { peak, firstAvailable, whilePaused, p95EligibleMinutes, receipts: receipts.size, bySubject };
  };
}

for (const scale of [1, 1.5]) {
  test('mixed five-skill CTA load and Writing control at ' + scale + 'x', async () => {
    const base = await replay({ scale, groups: false, maxCourses: 6, maxCopies: 1 })();
    const guarded = await replay({ scale, groups: true, maxCourses: 6, maxCopies: 1 })();
    const moreCopies = await replay({ scale, groups: true, maxCourses: 6, maxCopies: 2 })();
    const moreCourses = await replay({ scale, groups: true, maxCourses: 8, maxCopies: 1 })();
    assert.equal(base.firstAvailable, 0);
    assert.ok(guarded.whilePaused > 0);
    assert.ok(moreCopies.p95EligibleMinutes <= guarded.p95EligibleMinutes);
    assert.ok(moreCourses.p95EligibleMinutes <= guarded.p95EligibleMinutes);
    console.log('CTA_QUOTA_REPLAY ' + JSON.stringify({ scale, base, guarded, moreCopies, moreCourses }));
  });
}

for(const scale of [1,1.5]){
  test('ordinary copy width under 429 and lost acknowledgement '+scale,async()=>{
    const settings={scale,groups:true,maxCourses:6,lostAck:true};
    const one=await replay({...settings,maxCopies:1})();
    const two=await replay({...settings,maxCopies:2})();
    assert.equal(one.receipts,two.receipts);
    console.log('COPY_REPLAY',JSON.stringify({scale,one,two}));
  });
}
