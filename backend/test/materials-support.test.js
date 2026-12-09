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
function makeSupport({decision='needs_support', source, logs=[], budgetMs, allowedClassIds}={}){
  return createMaterialsSupport({
    version,bundle,
    identity:{async member(classId,learner){
      assert.deepEqual({classId,studentRef:learner},authority);
      return {courseId:classId,ownerId:learner,erpId:gradeScope.contactId};
    }},
    async readClassification(subject,options){
      assert.deepEqual(subject,gradeScope);
      return source?source(options):{...gradeScope,decision};
    },
    log:event=>logs.push(event),budgetMs,allowedClassIds,
  });
}

const classroomLearner = () => Object.defineProperty({...authenticated}, materialsAuthority, {value: authority});

test('Only the stored support label returns the two aids', async () => {
  assert.deepEqual(await makeSupport().forLearner(classroomLearner()),bundle);
  for(const decision of ['standard','pending','conflict']){
    assert.equal(await makeSupport({decision}).forLearner(classroomLearner()),null);
  }
  const outside=makeSupport({allowedClassIds:['555'],source:()=>assert.fail('outside canary must not query')});
  assert.equal(await outside.forLearner(classroomLearner()),null);
});

test('A different learner, a different class, or no mapped authority does not receive aids', async () => {
  const other = makeSupport({source:()=>({...gradeScope,decision:'needs_support',contactId:'555'})});
  assert.equal(await other.forLearner(classroomLearner()), null);
  const otherClass = makeSupport({source:()=>({...gradeScope,decision:'needs_support',classId:'24'})});
  assert.equal(await otherClass.forLearner(classroomLearner()), null);
  assert.equal(await makeSupport().forLearner(authenticated), null);
});

test('A timeout or failing score system leaves the common lesson accessible', async () => {
  const logs = [];
  const stalled = makeSupport({
    source: ({signal}) => new Promise(resolve => signal.addEventListener('abort', () => resolve({...gradeScope,decision:'pending'}), {once:true})),
    budgetMs: 15,
    logs,
  });
  assert.equal(await stalled.forLearner(classroomLearner()), null);
  assert.deepEqual(logs, [{event: 'materials_support_resolved', assignmentCode:code, outcome: 'source_timeout', version}]);
  const failed = makeSupport({source: () => { throw Error('mock outage'); }});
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
  let decision='needs_support';
  const support=makeSupport({source:()=>({...gradeScope,decision})});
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
  decision='standard';
  const standard = await get().expect(200);
  assert.equal(Object.hasOwn(standard.body, 'learningSupport'), false);
});
