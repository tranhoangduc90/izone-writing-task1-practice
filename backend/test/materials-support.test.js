import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import {
  assertMaterialsSupportScope,
  createMaterialsSupport,
  materialsAuthority,
} from '../src/reading-listening67/materials-support.js';
import {createReading67WebRouter} from '../src/reading-listening67/web-routes.js';

const code = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const version = 'materials-demo-v2';
const student = '11111111-1111-4111-8111-111111111111';
const gradeScope = {classId: '1293', contactId: '63', test: 'mini-test-lesson-5'};
const authenticated = {courseId: '-12', ownerId: '22222222-2222-4222-8222-222222222222', classroomHomework: true};
const authority = {classId: '1293', studentRef: student};
const bundle = {version, preHomework: {title: 'Fixture Pre'}, glossary: {A: [{text: 'fixture'}]}};
const complete = (reading, listening) => ({...gradeScope, state: 'complete', reading, listening});
const missing = (reading = null, listening = null) => ({...gradeScope, state: 'missing', reading, listening});

function makeSupport({official = complete(5.5, 6), native, logs = [], budgetMs} = {}) {
  return createMaterialsSupport({
    version,
    bundle,
    identity: {async member(classId, learner) {
      assert.deepEqual({classId, studentRef: learner}, authority);
      return {courseId: classId, ownerId: learner, erpId: gradeScope.contactId};
    }},
    async readOfficial(subject, options) {
      assert.deepEqual(subject, gradeScope);
      return typeof official === 'function' ? official(options) : official;
    },
    readNative: native ? async subject => {
      assert.deepEqual(subject, gradeScope);
      return native;
    } : undefined,
    log: event => logs.push(event),
    budgetMs,
  });
}

const classroomLearner = () => Object.defineProperty({...authenticated}, materialsAuthority, {value: authority});

test('ERP 5.75 gets both supports and exactly 6.0 does not', async () => {
  const below = makeSupport().forLearner(classroomLearner());
  const onThreshold = makeSupport({official: complete(5.5, 6.5)}).forLearner(classroomLearner());
  assert.deepEqual(await below, bundle);
  assert.equal(await onThreshold, null);
});

test('Native fallback needs a scoped complete pair consistent with any known official band', async () => {
  assert.deepEqual(await makeSupport({official: missing(), native: complete(4.5, 7)}).forLearner(classroomLearner()), bundle);
  assert.equal(await makeSupport({official: missing(6), native: complete(4.5, 7)}).forLearner(classroomLearner()), null);
  assert.equal(await makeSupport({official: missing(), native: {...gradeScope, state: 'conflict'}}).forLearner(classroomLearner()), null);
  assert.equal(await makeSupport({official: missing()}).forLearner(classroomLearner()), null);
});

test('A different learner, a different class, or no mapped authority does not receive aids', async () => {
  const other = makeSupport({official: {...complete(4, 6), contactId: '555'}});
  assert.equal(await other.forLearner(classroomLearner()), null);
  const otherClass = makeSupport({official: missing(), native: {...complete(4, 6), classId: '24'}});
  assert.equal(await otherClass.forLearner(classroomLearner()), null);
  assert.equal(await makeSupport().forLearner(authenticated), null);
});

test('A timeout or failing score system leaves the common lesson accessible', async () => {
  const logs = [];
  const stalled = makeSupport({
    official: ({signal}) => new Promise(resolve => signal.addEventListener('abort', () => resolve(missing()), {once: true})),
    budgetMs: 15,
    logs,
  });
  assert.equal(await stalled.forLearner(classroomLearner()), null);
  assert.deepEqual(logs, [{event: 'materials_support_resolved', outcome: 'source_timeout', version}]);
  const failed = makeSupport({official: () => { throw Error('mock outage'); }});
  assert.equal(await failed.forLearner(classroomLearner()), null);
});

test('Feature can only mount on the configured Materials version', () => {
  const support = makeSupport();
  assert.doesNotThrow(() => assertMaterialsSupportScope({code, version}, support));
  assert.throws(() => assertMaterialsSupportScope({code, version: 'v1'}, support), /SCOPE_MISMATCH/);
  assert.throws(() => assertMaterialsSupportScope({code: 'unrelated', version}, support), /SCOPE_MISMATCH/);
});

test('The lesson route includes support only after auth and never sends subject or band data in it', async () => {
  const docId = 'synthetic-homework-document-12345';
  let score = complete(5.5, 6);
  const support = makeSupport({official: () => score});
  const app = express();
  const classroomHomework = {
    async authenticate(req, doc, options) {
      assert.equal(options.describe, true);
      assert.equal(options.includeMaterialsAuthority, true);
      return doc === docId && req.headers.authorization === 'Bearer fixture' ? classroomLearner() : null;
    },
    async entry() { return false; },
  };
  app.use(createReading67WebRouter({
    content: {code, version}, grader: {pins: {}}, store: {}, authenticate: async () => null, classroomHomework,
    materialsSupport: support,
  }));
  await request(app).get('/lesson').set('X-Reading-Homework-Document', docId).expect(401);
  const get = () => request(app).get('/lesson').set('X-Reading-Homework-Document', docId).set('Authorization', 'Bearer fixture');
  const active = await get().expect(200).expect('Cache-Control', 'no-store');
  assert.deepEqual(active.body.learningSupport, bundle);
  assert.deepEqual(active.body.identity, authenticated);
  score = complete(5.5, 6.5);
  const standard = await get().expect(200);
  assert.equal(Object.hasOwn(standard.body, 'learningSupport'), false);
});
