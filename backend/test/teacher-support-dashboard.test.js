import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import express from 'express';
import {PGlite} from '@electric-sql/pglite';
import {createTeacherSupportRouter} from '../src/reading-listening67/teacher-support-runtime.js';
import {createLearnerSupportReader, latestCompleteK67Policy} from '../src/reading-listening67/learner-support-reader.js';
import {createTeacherSupportStore} from '../src/reading-listening67/teacher-support-store.js';
import {WebGradingError} from '../src/reading-listening67/web-grader.js';

const schemaDir = process.env.K67_SUPPORT_TEST_SCHEMA;
const termSource = process.env.K67_SUPPORT_TEST_TERM_SOURCE;
test('teacher label survives an automatic update and is read by Materials for the right class', {
  skip: !(schemaDir && termSource) && 'Requires the paired Term/Mini source and migrations',
}, async t => {
  const classId = '11';
  const contactId = '22';
  const studentRef = randomUUID();
  const otherClassStudent = randomUUID();
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA assessment_support;
    CREATE TABLE assessment_support.learner_classification (
      test_slug text, erp_course_class_id bigint, erp_student_contact_id bigint, decision text
    );
    CREATE ROLE reading67_materials_support_ro;
    CREATE ROLE reading67_support_dashboard;
    CREATE ROLE k67_support_worker;
    GRANT USAGE ON SCHEMA assessment_support TO reading67_support_dashboard,k67_support_worker;
    GRANT SELECT ON assessment_support.learner_classification TO k67_support_worker;`);
  const {readFile} = await import('node:fs/promises');
  const {join} = await import('node:path');
  for (const name of ['001-classification.sql', '004-teacher-decisions.sql', '005-score-projection.sql']) {
    await db.exec(await readFile(join(schemaDir, name), 'utf8'));
  }
  const {reconcileK67Support} = await import(pathToFileURL(join(termSource, 'learner-support-reconciliation.js')));
  const {projectK67TestScores} = await import(pathToFileURL(join(termSource, 'learner-support-scores.js')));
  const {k67SupportTests} = await import(pathToFileURL(join(termSource, 'learner-support-policy.js')));
  const final = band => ({status: 'final', band, receipt: 'fixture', scale: 'native_k67_band'});
  const sample = (test, values, status) => {
    const grades = {};
    const displaySkills = {};
    test.skills.forEach((skill, index) => {
      const value = values[index];
      if (value === 'waiting') displaySkills[skill] = {state: 'waiting'};
      else if (value != null) grades[skill] = final(value);
    });
    const record = {status, revision: JSON.stringify(values), grades, displaySkills,
      ...(status === 'pending' ? {stage: 'awaiting_writing_grade'} : {})};
    return {...record, scoreProgress: projectK67TestScores(test, record, record, record, (a, b) => a === b)};
  };
  const [term2, term1, mini] = k67SupportTests;
  const tests = {
    [term2.slug]: sample(term2, [], 'missing'),
    [term1.slug]: sample(term1, [], 'missing'),
    [mini.slug]: sample(mini, [5.5, 6], 'verified'),
  };
  let sourceUnavailable = false;
  const cron = () => reconcileK67Support({
    pool: {async connect() { return {
      async query(query, args) {
        const result = await db.query(query, args);
        return {...result, rowCount: result.affectedRows ?? 0};
      },
      release() {},
    }; }},
    readScope: async () => ({complete: true, activeClassIds: [classId], revision: 'fixture-roster'}),
    readClass: async () => {
      if (sourceUnavailable) throw new Error('fixture source temporarily unavailable');
      return {complete: true, classId, scopeRevision: 'fixture-roster', students: [{contactId, tests}]};
    },
    projectScores: true,
  });
  assert.equal((await cron()).scoresRefreshed, 1);

  let canEdit = true;
  let active = true;
  let canViewScores = true;
  const identity = {
    async authorizeTeacher(q, _r, key, {fresh}) {
      if (!q.headers.cookie) throw new WebGradingError('TEACHER_LOGIN_REQUIRED', 401);
      if (key !== classId) throw new WebGradingError('ACCESS_DENIED', 403);
      if (q.method === 'POST') assert.equal(fresh, true);
      return {email: 'teacher@example.test', google_subject: 'fixture-teacher'};
    },
    async teacherClasses() { return [{id: classId, classCode: 'QA'}]; },
  };
  const context = {
    async snapshot() {
      return {
        students: [
          {erp_course_class_id: classId, erp_student_contact_id: contactId, public_id: studentRef,
            erp_student_name_snapshot: 'Học viên QA', status: 'approved'},
          {erp_course_class_id: '12', erp_student_contact_id: contactId, public_id: otherClassStudent,
            erp_student_name_snapshot: 'Học viên QA', status: 'approved'},
        ],
        memberships: [{erp_course_class_id: classId, erp_student_contact_id: contactId,
          source_state: active ? 'active' : 'inactive'}],
      };
    },
  };
  const app = express();
  const origin = 'https://teacher-fixture.invalid';
  app.use(createTeacherSupportRouter({
    identity, context, store: createTeacherSupportStore(db), origins: [origin],
    mayWrite: async () => canEdit, mayViewScores: async () => canViewScores,
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = '/classes/' + classId + '/students/' + studentRef;
  const auth = {cookie: 'teacher=fixture', origin, 'x-izone-csrf': '1', 'content-type': 'application/json'};
  const req = (path, body, headers = auth) => fetch(base + path, {
    headers, ...(body && {method: 'POST', body: JSON.stringify(body)}),
  });
  const save = (mode, expectedRevision, operationId = randomUUID()) => ({mode, expectedRevision, operationId});
  const readMaterial = createLearnerSupportReader(db, {useTeacherDecisions: true});
  const student = {classId, contactId, test: latestCompleteK67Policy};
  assert.equal((await readMaterial(student)).decision, 'needs_support');
  let summary = (await (await req('/classes/' + classId)).json()).students[0].scoreSummary;
  assert.equal(summary.basis.average, 5.75);
  const first = save('needs_support', 0);
  assert.equal((await req(url, first, {})).status, 403);
  assert.equal((await req(url, first, {...auth, origin: 'https://wrong.invalid'})).status, 403);
  assert.equal((await req(url.replace('/11/', '/12/'), first)).status, 403);
  assert.equal((await req(url.replace(studentRef, otherClassStudent), first)).status, 403);
  assert.equal((await req(url, first)).status, 200);
  assert.equal((await req(url, first)).status, 200);
  assert.equal((await req(url, {...first, mode: 'standard'})).status, 409);
  assert.deepEqual((await (await req(url + '/operations/' + first.operationId)).json()).operation, {status: 'saved', revision: 1});
  tests[term1.slug] = sample(term1, [5.5, 6, 6.5], 'verified');
  tests[term2.slug] = sample(term2, [6, 6.5, 'waiting'], 'pending');
  assert.equal((await cron()).scoresRefreshed, 1);
  assert.equal((await readMaterial(student)).decision, 'needs_support');
  assert.equal((await readMaterial({...student, classId: '12'})).decision, 'pending');
  const list = await (await req('/classes/' + classId)).json();
  assert.equal(list.students[0].decision, 'needs_support');
  assert.equal(list.students[0].automatic.sourceTest, term1.slug);
  assert.equal(list.students[0].scoreSummary.latest.slug, term2.slug);
  assert.equal(list.students[0].scoreSummary.latest.ready, 2);
  assert.deepEqual(list.students[0].scoreSummary.latest.waiting, ['writing']);
  assert.equal(list.students[0].scoreSummary.basis.average, 6);
  assert.equal('assessments' in list.students[0].scoreSummary, false);
  const detail = await (await req(url + '/scores')).json();
  assert.equal(detail.scoreDetails.assessments[0].skills.writing.state, 'waiting');
  assert.equal(detail.scoreDetails.assessments[2].average, 5.75);
  canViewScores = false;
  assert.equal((await req(url + '/scores')).status, 403);
  assert.equal('scoreSummary' in (await (await req('/classes/' + classId)).json()).students[0], false);
  canViewScores = true;
  assert.equal((await req(url.replace('/11/', '/12/') + '/scores')).status, 403);
  sourceUnavailable = true;
  assert.equal((await cron()).status, 'partial');
  summary = (await (await req('/classes/' + classId)).json()).students[0].scoreSummary;
  assert.equal(summary.stale, true);
  assert.equal(summary.basis.average, 6);
  sourceUnavailable = false;
  tests[term2.slug] = sample(term2, [6, 6.5, 7], 'verified');
  assert.equal((await cron()).scoresRefreshed, 1);
  summary = (await (await req('/classes/' + classId)).json()).students[0].scoreSummary;
  assert.equal(summary.basis.slug, term2.slug);
  assert.equal(summary.stale, false);
  assert.equal((await readMaterial(student)).decision, 'needs_support');
  assert.equal((await req(url, save('automatic', 0))).status, 409);
  canEdit = false;
  assert.equal((await req(url, save('automatic', 1))).status, 403);
  assert.equal((await (await req('/classes/' + classId)).json()).canEdit, false);
  canEdit = true;
  active = false;
  assert.equal((await req(url, save('automatic', 1))).status, 403);
  active = true;
  assert.equal((await req(url, save('automatic', 1))).status, 200);
  assert.equal((await readMaterial(student)).decision, 'standard');
  const entries = (await (await req(url + '/history')).json()).entries;
  assert.equal(entries.length, 2);
  assert.equal(entries[1].nextManual, 'needs_support');
  assert.equal(entries[0].nextManual, null);
});
