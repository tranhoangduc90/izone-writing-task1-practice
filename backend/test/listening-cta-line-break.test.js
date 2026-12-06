import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import { createK67ProductAdapters, findK67ListeningHomeworkCode } from '../src/reading-listening67/classroom-cta-adapters.js';
import { locateReading67Homework, planReading67HomeworkWrite } from '../src/reading-listening67/web-homework-docs.js';
import { DOC_CONTRACT, createListeningHomeworkApp } from '../src/listening-homework67/app.js';
import { createReading67HomeworkOwner } from '../src/reading-listening67/web-homework-owner.js';
import { createReading67Homework } from '../src/reading-listening67/web-homework.js';
import { createReading67CtaRegistrar } from '../src/reading-listening67/web-homework-cta.js';
import { createReading67OwnerEntry } from '../src/reading-listening67/web-owner-entry.js';

const code = '67-listening-horton-castle';
const documentId = 'fixture-horton-classroom-doc';
const binding = { document_id: documentId, tab_id: 't.1', code, last_doc_text: '' };
const left = 'NHẤN VÀO';
const right = 'ĐÂY ĐỂ LUYỆN TẬP LISTENING';
const target = 'https://fixture.test/listening-horton/?mode=student&assignmentCode=' + code + '&documentId=' + documentId;
const cta = { kind: 'cta', payload: { url: target } };
const whiteLink = url => ({ link: { url }, underline: false, foregroundColor: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } } });
const paragraph = (startIndex, text, textStyle = {}) => ({
  paragraph: { elements: [{ startIndex, endIndex: startIndex + text.length + 1, textRun: { content: text + '\n', textStyle } }] },
});
const cell = (...content) => ({ content });
const row = (...tableCells) => ({ tableCells });

function fixture({ split = true, marker = code, links = [], inDifferentCells = false } = {}) {
  const first = paragraph(20, split ? left : left + ' ' + right, links[0] ? whiteLink(links[0]) : {});
  const last = paragraph(20 + left.length + 1, right, links[1] ? whiteLink(links[1]) : {});
  const markerLine = paragraph(100, marker);
  const listening = inDifferentCells ? row(cell(first), cell(last, markerLine)) :
    row(cell(first, ...(split ? [last] : []), markerLine));
  const speaking = row(cell(paragraph(190, 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP SPEAKING', whiteLink('https://fixture.test/speaking')),
    paragraph(241, '67-speaking-freestyle_on_tap')));
  return { documentId, revisionId: 'fixture-r1', tabs: [{
    tabProperties: { tabId: 't.1' }, documentTab: { body: { content: [{ table: { tableRows: [
      listening, row(cell(paragraph(140, DOC_CONTRACT.status))), row(cell(paragraph(170, 'Ghi chú Listening'))), speaking,
    ] } }] } },
  }] };
}

test('Scanner vẫn phát hiện Horton Castle khi nhãn Listening bị tách thành hai đoạn', () => {
  assert.equal(findK67ListeningHomeworkCode(fixture({ split: false })), code);
  assert.equal(findK67ListeningHomeworkCode(fixture()), code);
});

test('CTA Horton Castle tách đoạn chỉ gắn hai dải chữ; đọc lại cùng link ghi 0 lần', () => {
  const doc = fixture();
  const plan = planReading67HomeworkWrite(doc, binding, cta, DOC_CONTRACT);
  assert.equal(plan.revisionId, 'fixture-r1');
  assert.deepEqual(plan.requests.map(r => r.updateTextStyle.range), [
    { tabId: 't.1', startIndex: 20, endIndex: 20 + left.length },
    { tabId: 't.1', startIndex: 20 + left.length + 1, endIndex: 20 + left.length + 1 + right.length },
  ]);
  assert.ok(plan.requests.every(r => r.updateTextStyle.textStyle.link.url === target));
  const readback = planReading67HomeworkWrite(fixture({ links: [target, target] }), binding, cta, DOC_CONTRACT);
  assert.equal(readback.verified, true);
  assert.deepEqual(readback.requests, []);
});

test('Mã sai và nhãn bắc qua hai ô vẫn bị chặn', () => {
  const wrong = fixture({ marker: code + '-other' });
  assert.throws(() => locateReading67Homework(wrong, binding, DOC_CONTRACT), { code: 'DOC_CODE_MISMATCH' });
  const acrossCells = fixture({ inDifferentCells: true });
  assert.equal(findK67ListeningHomeworkCode(acrossCells), null);
  assert.throws(() => planReading67HomeworkWrite(acrossCells, binding, cta, DOC_CONTRACT), { code: 'DOC_CTA_PAIR_INVALID' });
});

test('Hai phần nhãn trỏ hai URL khác nhau phải dừng trước khi gắn lại', () => {
  const doc = fixture({ links: [target, 'https://fixture.test/wrong-doc'] });
  assert.throws(() => planReading67HomeworkWrite(doc, binding, cta, DOC_CONTRACT), { code: 'DOC_CTA_PAIR_INVALID' });
});

test('Existing confirmation link is preserved by Classroom Homework without changing legacy link handling', async () => {
  const confirmation = 'https://fixture.test/classroom-confirmation/#00000000-0000-4000-8000-000000000001';
  const document = fixture({ links: [confirmation, confirmation] });
  const classroom = { ...binding, sourceMode: 'classroom_homework' };
  const plan = doc => planReading67HomeworkWrite(doc, classroom, cta, DOC_CONTRACT);
  assert.throws(() => plan(document), { code: 'DOC_CTA_LINK_EXISTS' });
  assert.ok(plan(fixture()).requests.some(request => request.updateTextStyle.textStyle.link?.url === target));
  assert.deepEqual(plan(fixture({ links: [target, target] })).requests, []);
  assert.ok(planReading67HomeworkWrite(document, binding, cta, DOC_CONTRACT).requests.length > 0);

  const homework = createReading67Homework({
    db: { query: () => assert.fail('Read-only inspection must not access storage') },
    metadata: { code, version: 'fixture-v1' },
    pageBase: 'https://fixture.test/listening-horton/',
    docs: { read: async id => { assert.equal(id, documentId); return document; } },
    planWrite: (doc, row, job) => planReading67HomeworkWrite(doc, row, job, DOC_CONTRACT),
  });
  const scope = { code, version: 'fixture-v1' };
  const targetCopy = { documentId, tabId: classroom.tab_id, sourceMode: classroom.sourceMode };
  await assert.rejects(() => homework.inspectClassroomCta(scope, targetCopy), { code: 'DOC_CTA_LINK_EXISTS' });
});

test('Horton Castle qua scanner, xác minh Classroom, worker Docs, đọc lại và HTTP mở đúng chủ', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../ops/listening-homework67/schema.sql', import.meta.url), 'utf8'));

  const doc = fixture();
  const tableRows = doc.tabs[0].documentTab.body.content[0].table.tableRows;
  const listeningRuns = tableRows[0].tableCells[0].content.slice(0, 2).map(p => p.paragraph.elements[0]);
  const neighbors = structuredClone(tableRows.slice(1));
  let writes = 0;
  const docs = {
    async read(id) {
      assert.equal(id, documentId);
      return structuredClone(doc);
    },
    async write(id, plan) {
      assert.equal(id, documentId);
      assert.equal(plan.revisionId, doc.revisionId);
      assert.equal(plan.requests.length, 2);
      for (const { updateTextStyle } of plan.requests) {
        const { range, textStyle } = updateTextStyle;
        assert.equal(range.tabId, 't.1');
        const run = listeningRuns.find(item => item.startIndex === range.startIndex);
        assert.equal(range.endIndex, run.endIndex - 1);
        run.textRun.textStyle = textStyle;
      }
      doc.revisionId = 'fixture-r' + (++writes + 1);
    },
  };

  const studentRef = '11111111-1111-4111-8111-111111111111';
  const foreignRef = '22222222-2222-4222-8222-222222222222';
  const person = { classId: '1293', studentRef, courseId: '100', googleUserId: '400' };
  const metadata = { code, version: 'fixture-v1' };
  const ownerSource = {
    async member() { return person; },
    async resolveClassroom(input) {
      assert.deepEqual(input, { courseId: '100', googleUserId: '400' });
      return person;
    },
  };
  const identity = {
    async member(classId, ref) {
      assert.equal(classId, person.classId);
      assert.equal(ref, studentRef);
      return { ownerId: ref, courseId: classId, className: 'QA67', name: 'Fixture owner' };
    },
    async authenticate() { return null; },
    async loginStudent() { assert.fail('Opening a CTA must not log in a foreign identity'); },
  };

  const assignments = {
    id: '200', courseId: '100', state: 'PUBLISHED', workType: 'ASSIGNMENT',
    materials: [{ driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: 'fixture-template-not-student-copy' } } }],
  };
  const submission = {
    id: '300', userId: '400', courseId: '100', courseWorkId: '200',
    assignmentSubmission: { attachments: [{ driveFile: { id: documentId } }] },
  };
  const locate = (value, id) => locateReading67Homework(value, id, DOC_CONTRACT);
  const planWrite = (value, id, job) => planReading67HomeworkWrite(value, id, job, DOC_CONTRACT);
  const owner = createReading67HomeworkOwner({ docs, metadata, ownerSource, locate,
    auth: { async getAccessToken() { return 'fixture'; } },
    async fetcher(url) {
      const path = new URL(url).pathname;
      assert.ok(['/v1/courses/100/courseWork/200', '/v1/courses/100/courseWork/200/studentSubmissions/300'].includes(path));
      return Response.json(path.endsWith('/300') ? submission : assignments);
    },
  });
  const ownerEntry = createReading67OwnerEntry({ db, identity, ownerSource, metadata,
    policy: { classes: [{ classId: person.classId, classCode: 'QA67', courseId: person.courseId }] } });
  const homework = createReading67Homework({ db, metadata, pageBase: 'https://fixture.test/listening-horton/',
    owner, docs, ownerEntry, planWrite });
  const registerCta = createReading67CtaRegistrar({ homework, owner, docs, identity, metadata, ownerEntry, locate, planWrite,
    waitMs: 10000, sleep: async () => assert.equal(await homework.once(), true) });
  const runtime = createListeningHomeworkApp({ db, lesson: { ...metadata, title: 'Horton Castle fixture', minimumCompletion: .8,
    groups: [], questions: [], items: [{ id: 'D1', group: 'dictation', question: 'Fixture', core: 'Fixture target', answer: 'fixture answer',
      units: [{ id: 'D1.u1', meaning: 'Fixture target' }] }] }, identity, studentsOpen: true, origins: [],
    homeworkRuntime: { homework, ownerEntry, registerCta, adminKey: 'fixture-admin-key-not-a-real-secret' },
    provider: async () => assert.fail('Opening a CTA must never call AI') });
  const api = request(runtime.app);
  const prefix = '/api/listening-homework67';
  const absent = async () => assert.fail('Unexpected sibling adapter call');
  const adapters = createK67ProductAdapters({
    readDocument: docs.read, readingHomework: absent, readingPractice: absent, listeningPractice: absent, speaking: absent, legacy: absent,
    async listeningHomework(event, selectedCode) {
      assert.equal(selectedCode, code);
      const response = await api.post(prefix + '/admin/register-cta').set('Authorization', 'Bearer fixture-admin-key-not-a-real-secret')
        .send(event).expect(200);
      return response.body;
    },
  });
  const context = { source: { documentId, classroom: { courseId: '100', courseworkId: '200', submissionId: '300',
    studentId: '400', classCode: 'QA67', homeworkTitle: 'Fixture' } }, nativeReceipts: new Map(),
    dispatchToken: 'f10c4710-446b-4cde-8197-2fbd002ec468', async assertOwnership() {} };

  assert.equal((await adapters.listening_homework(context)).status, 'verified');
  const expectedEntry = context.nativeReceipts.get('listening_homework').entryUrl;
  const href = new URL(expectedEntry);
  assert.equal(href.searchParams.get('assignmentCode'), code);
  assert.equal(href.searchParams.get('documentId'), documentId);
  assert.equal(href.searchParams.get('class'), 'QA67');
  assert.ok(listeningRuns.every(run => run.textRun.textStyle.link.url === expectedEntry));
  assert.deepEqual(tableRows.slice(1), neighbors);
  assert.equal(writes, 1);

  const opened = await api.get(prefix + '/entry').query({ documentId: href.searchParams.get('documentId') }).expect(200);
  assert.equal(opened.body.entry.studentRef, studentRef);
  assert.equal(opened.body.entry.code, code);
  const denied = await api.post(prefix + '/student/login').set('X-Reading-Homework-Document', documentId)
    .send({ classId: person.classId, studentRef: foreignRef }).expect(403);
  assert.equal(denied.body.error, 'HOMEWORK_ENTRY_OWNER_MISMATCH');

  const verifiedRevision = doc.revisionId;
  assert.equal((await adapters.listening_homework(context)).status, 'verified');
  assert.equal(writes, 1);
  assert.equal(doc.revisionId, verifiedRevision);
  const { rows } = await db.query('SELECT kind,status FROM reading_listening67.web_homework_job');
  assert.deepEqual(rows, [{ kind: 'cta', status: 'verified' }]);
});

test('Shift+Enter và NBSP nhận cùng nhãn, dấu xuống dòng nằm ngoài dải gắn link', () => {
  const doc = fixture({ split: false });
  const run = doc.tabs[0].documentTab.body.content[0].table.tableRows[0].tableCells[0].content[0].paragraph.elements[0];
  const first = left.replace(' ', '\u00a0');
  run.textRun.content = first + '\v' + right + '\n';
  run.endIndex = run.startIndex + run.textRun.content.length;
  assert.equal(findK67ListeningHomeworkCode(doc), code);
  assert.deepEqual(planReading67HomeworkWrite(doc, binding, cta, DOC_CONTRACT).requests.map(r => r.updateTextStyle.range), [
    { tabId: 't.1', startIndex: run.startIndex, endIndex: run.startIndex + first.length },
    { tabId: 't.1', startIndex: run.startIndex + first.length + 1, endIndex: run.endIndex - 1 },
  ]);
});

test('Nhãn trùng liền kề dừng gắn; nhãn tách hợp lệ vẫn xác định đúng ô trạng thái', () => {
  const duplicate = fixture();
  const paragraphs = duplicate.tabs[0].documentTab.body.content[0].table.tableRows[0].tableCells[0].content;
  paragraphs.unshift(paragraph(1, DOC_CONTRACT.cta));
  assert.throws(() => planReading67HomeworkWrite(duplicate, binding, cta, DOC_CONTRACT), { code: 'DOC_CTA_PAIR_INVALID' });
  const status = planReading67HomeworkWrite(fixture(), binding, { kind: 'status', payload: { text: 'Đã nộp bài' } }, DOC_CONTRACT);
  assert.equal(status.requests[0].insertText.location.index, 170 + 'Ghi chú Listening'.length);
});
