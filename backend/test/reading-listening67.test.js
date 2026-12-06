// Nhận dữ liệu giả; chạy SQL PostgreSQL nhúng và HTTP thật của app dùng chung.
// Kiểm định danh, lease, ngưỡng và lỗi module mới không làm đổi tuyến Writing.
// Không gọi n8n/Google, không ghi production; ca lỗi phải trả mã đúng và giữ dữ liệu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import express from 'express';
import { mountReadingListening67 } from '../src/reading-listening67/routes.js';
import { createReadingListening67Store, enoughCompletion } from '../src/reading-listening67/store.js';
import { loadReadingListening67Config } from '../src/reading-listening67/config.js';
import { createReadingListening67Runtime } from '../src/reading-listening67/runtime.js';
import { createReadingListening67AccessGuard } from '../src/reading-listening67/database-access.js';
import { createApp } from '../src/app.js';
const doc = 'fixture_document_123456789012345';
const code = '67-reading-02';
const migration = await readFile(new URL('../../docs/migrations/2026-10-07-reading-listening67-v1.sql', import.meta.url), 'utf8');
const permissions = await readFile(new URL('../../docs/migrations/2026-10-07-reading-listening67-permissions.sql', import.meta.url), 'utf8');
const sourceMigration=await readFile(new URL('../../docs/migrations/2026-10-07-reading-listening67-classroom-source.sql',import.meta.url),'utf8');
const scanMigration=await readFile(new URL('../../docs/migrations/2026-10-07-reading-listening67-source-scan.sql',import.meta.url),'utf8');
const dispatchMigration=await readFile(new URL('../../docs/migrations/2026-10-07-reading-listening67-cta-dispatch.sql',import.meta.url),'utf8');
async function database(t) {
  const db = new PGlite();
  await db.exec(migration);
  await db.exec(sourceMigration.replace(/^GRANT .*;$/gm,''));
  await db.exec(scanMigration.replace(/^GRANT .*;$/gm,''));
  await db.exec(dispatchMigration);
  await db.exec(await readFile(new URL('../../docs/migrations/2026-11-06-homework-cta-recovery.sql',import.meta.url),'utf8'));
  // Sentinel giúp phát hiện đọc/ghi nhầm bảng Writing trong ca SQL thực.
  await db.exec("CREATE SCHEMA writing_flow; CREATE TABLE writing_flow.sentinel (id integer); INSERT INTO writing_flow.sentinel VALUES(7);");
  const c = { query: (...args) => db.query(...args), release() {} };
  const store = createReadingListening67Store({ pool: { ...c, connect: async () => c } });
  t.after(async () => { assert.deepEqual((await db.query('SELECT * FROM writing_flow.sentinel')).rows, [{ id: 7 }]); await db.close(); });
  return { store, db };
}
function app(module = null) {
  const writing = createApp({ config: { trustProxyHops: 0, allowedOrigins: new Set(), internalApiToken: 'w'.repeat(32) }, pool: { query: async () => ({ rows: [] }) }, service: {}, writingFlowService: { syncClassesFromMapping: async () => ({ pairs: 3 }) } });
  if (!module) return writing;
  // Chỉ ghép trong bài kiểm để phát hiện ảnh hưởng chéo; production chạy hai tiến trình riêng.
  const harness = express();
  mountReadingListening67(harness, module);
  harness.use(writing);
  return harness;
}

test('CTA Classroom không có tab trong URL mở đúng tab của từng mã', async t => {
  const { store, db } = await database(t);
  const classroom = { courseId: 'c1', courseworkId: 'cw1', submissionId: 's1', studentId: 'st1', sourceEventId: 'evt1' };
  await store.register({ documentId: doc, assignmentCode: code, tabId: 't.1', classroom });
  await store.register({ documentId: doc, assignmentCode: '67-listening-01', tabId: 't.2', classroom });
  const reading = { documentId: doc, assignmentCode: code, requestId: 'rc1' };
  const first = await store.accept(reading);
  assert.deepEqual((await store.accept(reading)).jobId, first.jobId);
  await assert.rejects(store.accept({ ...reading, tabId: 't.2' }), { code: 'REQUEST_IDENTITY_MISMATCH' });
  await assert.rejects(store.accept({ ...reading, tabId: 't.2', requestId: 'new' }), { code: 'CLASSROOM_TAB_MISMATCH' });
  const held = await store.claim({ jobId: first.jobId, executionId: 'e1' });
  assert.equal(held.tabId, 't.1');
  await store.executionFailed({ jobId: first.jobId, executionId: 'e1', errorCode: 'QA_FAILURE' });
  const second = await store.accept({ ...reading, requestId: 'lc1', assignmentCode: '67-listening-01' });
  assert.equal((await store.claim({ jobId: second.jobId, executionId: 'e2' })).tabId, 't.2');
  const { rows } = await db.query('SELECT tab_id FROM reading_listening67.document_unit ORDER BY tab_id');
  assert.deepEqual(rows, [{ tab_id: 't.1' }, { tab_id: 't.2' }]);
});

test('CTA Classroom mơ hồ dừng trước khi đặt lượt chấm', async t => {
  const { store, db } = await database(t);
  const classroom = { courseId: 'c1', courseworkId: 'cw1', submissionId: 's1', studentId: 'st1', sourceEventId: 'evt1' };
  for (const tabId of ['t.1', 't.2']) {
    await store.register({ documentId: doc, assignmentCode: code, tabId, classroom });
  }
  await assert.rejects(store.accept({ documentId: doc, assignmentCode: code, requestId: 'q1' }), { code: 'CLASSROOM_TAB_AMBIGUOUS' });
  assert.equal((await db.query('SELECT count(*)::int AS count FROM reading_listening67.job')).rows[0].count, 0);
});

test('Chỉ lượt đã qua kiểm bài mới chuyển sang ghi; lỗi ghi cần rà lại', async t => {
  const {store}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  const c=await store.claim({jobId:'j1',executionId:'e1'});
  await assert.rejects(store.renew({...c,phase:'writing'}),{code:'WRITING_VALIDATION_REQUIRED'});
  await store.validate({...c,sourceRevision:'r1',templateVersion:'v1',graderVersion:'g1',answerSha256:'a'.repeat(64),done:80,total:100});
  await store.renew({...c,phase:'writing'});
  assert.equal((await store.status({jobId:'j1'})).status,'writing');
  await store.executionFailed({jobId:'j1',executionId:'e1',errorCode:'DOCS_WRITE_FAILED'});
  assert.equal((await store.status({jobId:'j1'})).status,'needs_review');
});
test('Ngưỡng 80% dùng tỉ lệ chính xác, không làm tròn lên', () => {
  assert.equal(enoughCompletion(79,100),false); assert.equal(enoughCompletion(80,100),true);
  assert.equal(enoughCompletion(4,5),true); assert.equal(enoughCompletion(5,7),false);
  assert.throws(() => enoughCompletion(1,0), /COMPLETION_INVALID/);
});
test('Không cấu hình mới: Writing khởi động và không cần token/DB Reading', async () => {
  assert.deepEqual(loadReadingListening67Config({}), { enabled:false });
  assert.equal(createReadingListening67Runtime({}).mount,null);
  await request(app()).get('/health').expect(200,{ok:true});
  await request(app()).get('/api/v1/internal/reading-listening67/ready').expect(404);
});
test('Không mượn kết nối và token Writing làm cấu hình Reading', () => {
  assert.throws(()=>loadReadingListening67Config({READING_LISTENING67_ENABLED:'true',INTERNAL_API_TOKEN:'w'.repeat(32),DATABASE_URL:'postgres://writing/db'}),/RL67_TOKEN_REQUIRED/);
  assert.throws(()=>loadReadingListening67Config({READING_LISTENING67_ENABLED:'true',READING_LISTENING67_INTERNAL_TOKEN:'r'.repeat(32),READING_LISTENING67_DATABASE_URL:'postgres://writing/db',DATABASE_URL:'postgres://writing/db'}),/RL67_SEPARATE_DATABASE_ROLE_REQUIRED/);
  const env={READING_LISTENING67_ENABLED:'true',READING_LISTENING67_INTERNAL_TOKEN:'r'.repeat(32),READING_LISTENING67_DATABASE_URL:'postgres://writing:new@other/db',READING_LISTENING67_NOTIFY_URL:'https://example.invalid/jobs'};
  assert.throws(()=>loadReadingListening67Config(env),/RL67_SEPARATE_DATABASE_ROLE_REQUIRED/);
  assert.equal(loadReadingListening67Config({...env,READING_LISTENING67_DATABASE_URL:'postgres://reading_listening67_api:fixture@local/mapping_db'}).poolMax,2);
});
test('Token riêng; lỗi Reading vẫn giữ health và hợp đồng Writing', async () => {
  const a=app({token:'r'.repeat(32),store:{ready:async()=>{throw Error('connection_failed');}}});
  await request(a).get('/api/v1/internal/reading-listening67/ready').set('Authorization','Bearer '+'w'.repeat(32)).expect(401);
  await request(a).get('/api/v1/internal/reading-listening67/ready').set('Authorization','Bearer '+'r'.repeat(32)).expect(503);
  await request(a).get('/health').expect(200,{ok:true});
  await request(a).post('/api/v1/internal/writing-flow/classes/sync-from-mapping').set('Authorization','Bearer '+'w'.repeat(32)).send({}).expect(200,{ok:true,result:{pairs:3}});
});
test('JSON lỗi của Reading trả 400 qua parser riêng, Writing vẫn dùng parser cũ', async () => {
  const a=app({token:'r'.repeat(32),store:{accept:async()=>({})}});
  await request(a).post('/api/v1/internal/reading-listening67/accept').set('Authorization','Bearer '+'r'.repeat(32)).set('Content-Type','application/json').send('{broken').expect(400,{ok:false,error:'RL67_INVALID_JSON'});
  await request(a).post('/api/v1/internal/reading-listening67/accept').set('Authorization','Bearer '+'r'.repeat(32)).send({documentId:doc,assignmentCode:code,requestId:'q1',trackingRecordId:'lark'}).expect(400);
});
test('File ngoài Classroom tự có hồ sơ; bấm lặp trả cùng lượt, khác kỹ năng chờ', async t => {
  const {store,db}=await database(t);
  const one=await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  assert.equal(one.jobId,'j1');
  assert.equal((await store.accept({documentId:doc,assignmentCode:code,requestId:'q2'})).jobId,'j1');
  await assert.rejects(store.accept({documentId:doc,assignmentCode:'67-listening-01',requestId:'q3'}),{code:'DOCUMENT_BUSY'});
  assert.equal((await db.query('SELECT source_kind FROM reading_listening67.document_unit')).rows[0].source_kind,'outside_classroom');
  const claimed=await store.claim({jobId:'j1',executionId:'exec1'});
  await assert.rejects(store.claim({jobId:'j1',executionId:'exec2'}),{code:'JOB_NOT_CLAIMABLE'});
  await assert.rejects(store.validate({...claimed,sourceRevision:'r1',templateVersion:'v1',graderVersion:'g1',answerSha256:'a'.repeat(64),done:80,total:100,leaseToken:'11111111-1111-4111-8111-111111111111'}),{code:'LEASE_NOT_OWNED'});
});
test('Đã đủ bài không báo xong nếu chưa xác minh Docs và xóa cảnh báo', async t => {
  const {store}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  const c=await store.claim({jobId:'j1',executionId:'e1'});
  const v=await store.validate({...c,sourceRevision:'r1',templateVersion:'v1',graderVersion:'g1',answerSha256:'a'.repeat(64),done:80,total:100});
  assert.equal(v.enough,true);
  const result={...c,status:'done',result:{summary:'ok',count:1},warningState:'absent_verified'};
  await assert.rejects(store.finish(result),{code:'READBACK_PROOF_REQUIRED'});
  const proof={jobId:'j1',documentId:doc,assignmentCode:code,verified:true,revisionId:'r2'};
  await assert.rejects(store.finish({...result,proof:{...proof,documentId:'another_document_123456789012'}}),{code:'READBACK_PROOF_REQUIRED'});
  await store.finish({...result,proof});
  assert.equal((await store.finish({...result,result:{count:1,summary:'ok'},proof})).replayed,true);
  await assert.rejects(store.finish({...result,status:'incomplete',proof}),{code:'RESULT_REPLAY_MISMATCH'});
  assert.equal((await store.status({jobId:'j1'})).status,'done');
});
test('Dưới ngưỡng và lỗi ghi cảnh báo được lưu riêng, lần sửa tiếp tạo lượt mới', async t => {
  const {store}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  const c=await store.claim({jobId:'j1',executionId:'e1'});
  assert.equal((await store.validate({...c,sourceRevision:'r1',templateVersion:'v1',graderVersion:'g1',answerSha256:'a'.repeat(64),done:79,total:100})).enough,false);
  await assert.rejects(store.finish({...c,status:'done',warningState:'absent_verified',proof:{jobId:'j1',documentId:doc,assignmentCode:code,verified:true,revisionId:'r2'}}),{code:'DONE_PROOF_INVALID'});
  await store.finish({...c,status:'incomplete',warningState:'write_failed',errorCode:'DOCS_PERMISSION_DENIED',proof:{jobId:'j1',documentId:doc,assignmentCode:code,verified:true,revisionId:'r1'}});
  const status=await store.status({jobId:'j1'});
  assert.equal(status.status,'incomplete'); assert.equal(status.warningState,'write_failed');
  assert.equal((await store.accept({documentId:doc,assignmentCode:code,requestId:'q2',jobId:'j2'})).jobId,'j2');
});
test('Lease hết hạn không tự chấm lại hoặc nhận callback cũ', async t => {
  const {store,db}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  const c=await store.claim({jobId:'j1',executionId:'e1'});
  await db.query("UPDATE reading_listening67.job SET lease_expires_at=now()-interval '1 second' WHERE job_id='j1'");
  await assert.rejects(store.renew(c),{code:'LEASE_NOT_OWNED'});
  assert.equal((await store.recoverExpired()).needsReview,1);
  assert.equal((await store.status({jobId:'j1'})).status,'needs_review');
  await assert.rejects(store.finish({...c,status:'done'}),{code:'RESULT_REPLAY_MISMATCH'});
});
test('n8n nhận HTTP nhưng chưa claim: sau sáu lần báo lỗi và cho phép thử lượt mới', async t => {
  const {store,db}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  for(let attempt=0;attempt<6;attempt++) {
    assert.equal((await store.dispatchDue()).jobId,'j1');
    await db.query("UPDATE reading_listening67.job SET dispatch_after=now()-interval '1 second' WHERE job_id='j1'");
  }
  assert.equal(await store.dispatchDue(),null);
  assert.equal((await store.recoverExpired()).dispatchFailed,1);
  assert.equal((await store.status({jobId:'j1'})).errorCode,'DISPATCH_NOT_CLAIMED');
  assert.equal((await store.accept({documentId:doc,assignmentCode:code,requestId:'q2',jobId:'j2'})).jobId,'j2');
});
test('Callback không thể đổi tab của bài đã nhận',async t=>{
  const {store}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,tabId:'t.1',requestId:'q1',jobId:'j1'});
  const c=await store.claim({jobId:'j1',executionId:'e1'});
  await assert.rejects(store.validate({...c,tabId:'t.2',sourceRevision:'r1',templateVersion:'v1',graderVersion:'g1',answerSha256:'a'.repeat(64),done:80,total:100}),{code:'VALIDATION_IDENTITY_MISMATCH'});
});
test('Bổ sung Classroom không ghi đè lớp khác hoặc làm mất lịch sử', async t => {
  const {store,db}=await database(t);
  await store.accept({documentId:doc,assignmentCode:code,requestId:'q1',jobId:'j1'});
  const base={documentId:doc,assignmentCode:code,classroom:{courseId:'course1',courseworkId:'work1',submissionId:'sub1',classCode:'IC-demo-1',sourceEventId:'event1'}};
  await store.register(base); await store.register(base);
  await store.register({...base,classroom:{...base.classroom,courseId:'course2',classCode:'IC-demo-2',sourceEventId:'event2'}});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM reading_listening67.classroom_binding')).rows[0].n,2);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM reading_listening67.job_event')).rows[0].n,1);
});
test('Role thật chỉ ghi vùng Reading/Listening và bị PostgreSQL chặn bảng Writing',async t=>{
  const {db}=await database(t);
  await db.exec(permissions);
  await db.exec(sourceMigration);
  await db.exec(scanMigration);
  await db.exec('SET ROLE reading_listening67_api');
  try {
    const pool={query:(...args)=>db.query(...args)};
    await createReadingListening67AccessGuard(pool)();
    await db.query('SELECT * FROM reading_listening67.job LIMIT 0');
    await assert.rejects(db.query('SELECT * FROM writing_flow.sentinel'),/permission denied/);
    await assert.rejects(db.query('UPDATE writing_flow.sentinel SET id=8'),/permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
test('Đọc nguồn giữ một lease, lớp lỗi được tổng kết partial và không khóa lần sau',async t=>{
  const {store}=await database(t);const one=await store.scanStart({executionId:'scan1'});assert.ok(one.acquired);
  assert.equal((await store.scanStart({executionId:'scan2'})).acquired,false);
  await assert.rejects(store.scanCourseResult({...one,leaseToken:'11111111-1111-4111-8111-111111111111',courseId:'c1',status:'done'}),{code:'SCAN_LEASE_NOT_OWNED'});
  await store.scanCourseResult({...one,courseId:'c1',status:'done'});await store.scanCourseResult({...one,courseId:'c2',status:'failed',errorCode:'TEST_SOURCE_ERROR'});
  assert.deepEqual(await store.scanFinish(one),{status:'partial',courses:2,failed:1});
  const next=await store.scanStart({executionId:'scan3'});assert.ok(next.acquired);assert.deepEqual(await store.scanFinish(next),{status:'done',courses:0,failed:0});
});
test('Nhóm nguồn nhiều lớp được retry mà không nhân đôi hoặc tráo học viên',async t=>{
  const {store,db}=await database(t);
  const sources=[1,2,3].map(i=>({documentId:'fixture_batch_document_12345678_'+i,classroom:{courseId:'course'+i,courseworkId:'work'+i,submissionId:'sub'+i,studentId:'student'+i,classCode:'Cùng tên',sourceEventId:'batch1'}}));
  const first=await store.sourceBatch({sources});const retry=await store.sourceBatch({sources:sources.toReversed()});
  assert.equal(first.sources.length,3);assert.equal(retry.sources.length,3);assert.equal((await db.query('SELECT count(*)::int AS n FROM reading_listening67.source_document')).rows[0].n,3);
  for(const s of sources){const r=(await db.query('SELECT course_id,student_id FROM reading_listening67.source_document WHERE document_id=$1',[s.documentId])).rows[0];assert.equal(r.course_id,s.classroom.courseId);assert.equal(r.student_id,s.classroom.studentId);}
});
test('Chưa gửi Rabbit vẫn retry; gửi đã xác nhận không xếp CTA lại mỗi giờ',async t=>{
  const {store}=await database(t);
  const input={documentId:doc,classroom:{courseId:'c1',courseworkId:'w1',submissionId:'s1',sourceEventId:'e1'}};
  const first=await store.source(input),unsentRetry=await store.source(input);
  assert.equal(first.ctaNeeded,true);assert.equal(unsentRetry.ctaNeeded,true);
  assert.equal(first.dispatchToken,unsentRetry.dispatchToken);
  const s={documentId:doc,courseId:'c1',courseworkId:'w1',submissionId:'s1',dispatchToken:unsentRetry.dispatchToken};
  await assert.rejects(store.sourceCtaEnqueuedBatch({sources:[{...s,dispatchToken:'11111111-1111-4111-8111-111111111111'}]}),{code:'SOURCE_DISPATCH_IDENTITY_MISMATCH'});
  for(const k of ['documentId','courseId','courseworkId','submissionId'])await assert.rejects(store.sourceCtaEnqueuedBatch({sources:[{...s,[k]:'wrong'}]}),{code:'SOURCE_DISPATCH_IDENTITY_MISMATCH'});
  assert.equal((await store.sourceCtaEnqueuedBatch({sources:[s]})).sources[0].marked,true);
  assert.equal((await store.source(input)).ctaNeeded,false);
  assert.equal((await store.sourceCtaState({...s,executionId:'worker1'})).shouldProcess,true);
});
const ctaProof=documentId=>['speaking','reading_homework','listening_homework','reading_practice','listening_practice','legacy'].map(product=>({product,documentId,status:'verified'}));
test('Worker callback preserves exact identity, complete product proofs, replay and late publish ACK',async t=>{
  const {store,db}=await database(t);
  const input={documentId:doc,classroom:{courseId:'c1',courseworkId:'w1',submissionId:'s1',sourceEventId:'e1'}};
  const first=await store.source(input);
  const s={documentId:doc,courseId:'c1',courseworkId:'w1',submissionId:'s1',dispatchToken:first.dispatchToken,executionId:'worker1'};
  assert.equal((await store.sourceCtaState(s)).shouldProcess,true);
  assert.equal((await store.sourceCtaState({...s,executionId:'worker2'})).shouldProcess,false);
  for(const key of ['courseId','courseworkId','submissionId','documentId','executionId'])
    await assert.rejects(store.sourceCtaResult({...s,[key]:'wrong',state:'ready',proof:ctaProof(doc)}),{code:'SOURCE_DISPATCH_IDENTITY_MISMATCH'});
  await assert.rejects(store.sourceCtaResult({...s,state:'ready',proof:ctaProof(doc).slice(1)}),{code:'SOURCE_CTA_PROOF_INCOMPLETE'});
  assert.equal((await store.sourceCtaResult({documentId:doc,state:'ready'})).changed,0);
  assert.equal((await store.sourceCtaResult({...s,state:'ready',proof:ctaProof(doc)})).changed,1);
  assert.equal((await store.sourceCtaResult({...s,state:'ready',proof:ctaProof(doc)})).changed,0);
  const {executionId,...sent}=s;
  assert.equal((await store.sourceCtaEnqueuedBatch({sources:[sent]})).sources[0].marked,false);
  assert.equal((await store.source(input)).ctaNeeded,false);
  assert.equal((await store.sourceCtaState(s)).shouldProcess,false);
  assert.equal((await db.query('SELECT cta_proof FROM reading_listening67.source_document')).rows[0].cta_proof.length,6);
});
test('Transient errors back off; abandoned queue/worker leases recover; old token cannot finish new attempt',async t=>{
  const {store,db}=await database(t);
  const input={documentId:doc,classroom:{courseId:'c1',courseworkId:'w1',submissionId:'s1',sourceEventId:'e1'}};
  const first=await store.source(input);const s={documentId:doc,courseId:'c1',courseworkId:'w1',submissionId:'s1',dispatchToken:first.dispatchToken,executionId:'worker1'};
  await store.sourceCtaState(s);await store.sourceCtaResult({...s,state:'error',errorCode:'GOOGLE_TEMPORARY'});
  assert.equal((await store.source(input)).ctaNeeded,false);
  await db.query("UPDATE reading_listening67.source_document SET cta_retry_at=now()-interval '1 second'");
  const second=await store.source(input);assert.equal(second.ctaNeeded,true);assert.notEqual(second.dispatchToken,first.dispatchToken);
  await assert.rejects(store.sourceCtaResult({...s,state:'ready',proof:ctaProof(doc)}),{code:'SOURCE_DISPATCH_IDENTITY_MISMATCH'});
  await db.query("UPDATE reading_listening67.source_document SET cta_enqueued_at=now(),cta_lease_until=now()-interval '1 second'");
  const third=await store.source(input);assert.equal(third.ctaNeeded,true);assert.notEqual(third.dispatchToken,second.dispatchToken);
  await db.query("UPDATE reading_listening67.source_document SET cta_attempts=8,cta_lease_until=now()-interval '1 second'");
  assert.equal((await store.source(input)).ctaNeeded,false);
  assert.equal((await db.query('SELECT cta_error_code FROM reading_listening67.source_document')).rows[0].cta_error_code,'CTA_RETRY_EXHAUSTED');
  const updated=await store.source({...input,classroom:{...input.classroom,sourceVersion:'2026-11-06T00:00:00Z'}});
  assert.equal(updated.ctaNeeded,true);
  assert.equal((await db.query('SELECT cta_attempts FROM reading_listening67.source_document')).rows[0].cta_attempts,1);
});
test('Nguồn Classroom tới trước/sau lần bấm đầu đều nối đúng lớp, học viên và nhiều mã bài',async t=>{
  const {store,db}=await database(t);
  const classroom={courseId:'course1',courseworkId:'work1',submissionId:'sub1',studentId:'student1',classCode:'IC-demo',sourceEventId:'raw_google_1',homeworkTitle:'Bài thử'};
  await store.source({documentId:doc,classroom});await store.source({documentId:doc,classroom});
  const reading=await store.accept({documentId:doc,assignmentCode:code,requestId:'r1'});
  const unit=(await db.query('SELECT * FROM reading_listening67.document_unit')).rows[0];assert.equal(unit.source_kind,'classroom');
  const binding=(await db.query('SELECT * FROM reading_listening67.classroom_binding')).rows[0];assert.equal(binding.student_id,'student1');assert.equal(binding.coursework_id,'work1');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM reading_listening67.source_document')).rows[0].n,1);
  const other='fixture_other_document_123456789';
  await store.accept({documentId:other,assignmentCode:code,requestId:'r2'});
  await store.source({documentId:other,classroom:{...classroom,submissionId:'sub2'}});
  assert.equal((await db.query('SELECT source_kind FROM reading_listening67.document_unit WHERE document_id=$1',[other])).rows[0].source_kind,'classroom');
  assert.ok(reading.jobId);
});

test('Rollout baselines historical terminal Docs; changed homework and new copies still dispatch, student IDs are immutable',async t=>{
 const {store,db}=await database(t);
 const input={documentId:doc,classroom:{courseId:'c1',courseworkId:'w1',submissionId:'s1',studentId:'google1',sourceEventId:'e1',sourceVersion:'v1'}};
 await store.source(input);
 await db.query("UPDATE reading_listening67.source_document SET cta_pipeline_version=0,cta_state='review',cta_lease_until=NULL,cta_dispatch_token=NULL");
 assert.equal((await store.source(input)).ctaNeeded,false);
 assert.equal((await store.source({...input,classroom:{...input.classroom,sourceVersion:'v2'}})).ctaNeeded,true);
 await assert.rejects(store.source({...input,classroom:{...input.classroom,studentId:'google-other'}}),{code:'SOURCE_STUDENT_IDENTITY_CHANGED'});
 const sibling={...input,documentId:'fixture_new_copy_document_123456789',classroom:{...input.classroom,submissionId:'s2',studentId:'google2'}};
 assert.equal((await store.source(sibling)).ctaNeeded,true);
});

test('Error workflow resolves only its claimed source; duplicate and unrelated errors cannot change another Doc',async t=>{
 const {store,db}=await database(t);
 const i={documentId:doc,classroom:{courseId:'c1',courseworkId:'w1',submissionId:'s1',sourceEventId:'e1'}};
 const a=await store.source(i);await store.sourceCtaState({documentId:doc,courseId:'c1',courseworkId:'w1',submissionId:'s1',dispatchToken:a.dispatchToken,executionId:'claimed'});
 assert.equal((await store.sourceCtaExecutionFailed({executionId:'unrelated'})).changed,0);
 assert.equal((await store.sourceCtaExecutionFailed({executionId:'claimed'})).changed,1);
 assert.equal((await store.sourceCtaExecutionFailed({executionId:'claimed'})).changed,0);
 assert.equal((await db.query('SELECT cta_state,cta_error_code FROM reading_listening67.source_document')).rows[0].cta_state,'error');
 assert.equal((await store.source(i)).ctaNeeded,false);
});
