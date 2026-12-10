import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createAutomaticClassroomCtaScan } from '../src/reading-listening67/classroom-cta-automatic.js';
import { createClassroomReadOnlyClient } from '../src/reading-listening67/classroom-cta-google.js';
import { createK67NativeStore } from '../src/reading-listening67/classroom-cta-native-store.js';
import { createK67CtaRuntime } from '../src/reading-listening67/classroom-cta-runtime.js';

const migration = name => readFile(new URL('../../docs/migrations/' + name + '.sql', import.meta.url), 'utf8');

test('Google Retry-After keeps Classroom idle after a scanner restart and leaves the legacy schedule available', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA reading_listening67;
    CREATE ROLE reading_listening67_api;
    GRANT USAGE ON SCHEMA reading_listening67 TO reading_listening67_api;
    CREATE TABLE reading_listening67.cta_native_slot (
      slot_at timestamptz PRIMARY KEY, run_id uuid, status text, started_at timestamptz, finished_at timestamptz
    );
    GRANT SELECT, INSERT, UPDATE ON reading_listening67.cta_native_slot TO reading_listening67_api;`);
  await db.exec(await migration('2026-12-06-classroom-cta-automatic-slot'));
  const cooldownMigration = await migration('2026-12-06-classroom-cta-automatic-cooldown');
  await db.exec(cooldownMigration);
  await db.exec(cooldownMigration);
  const failureMigration = await migration('2026-12-11-k67-cta-automatic-failure-details');
  await db.exec(failureMigration);
  await db.exec(failureMigration);
  await db.exec('SET ROLE reading_listening67_api');
  const pool = { connect: async () => ({ query: db.query.bind(db), release() {} }) };
  let now = Date.now(), requests = 0;
  const makeRuntime = () => createK67CtaRuntime({
    clock: () => now, nativeStore: createK67NativeStore({ pool }),
    async listScope() { return { portalClasses: 0, courses: [], missing: [] }; },
    async readSpeakingScopes() { return { ok: true, assignments: [] }; },
    scanAutomatic: createAutomaticClassroomCtaScan({
      clock: () => now,
      get: async () => {
        if (++requests === 1) throw Object.assign(new Error('quota'), {
          code: 'CTA_CLASSROOM_GET_429', retryAfter: '600',
        });
        return { courses: [] };
      },
      adapters: [{ name: 'fixture', findCode() {}, registerAssignment() {} }],
    }),
  });
  const initial = await makeRuntime().tickAutomatic();
  assert.equal(initial.rateLimited, true);
  assert.equal(initial.rateLimitUntil, now + 600_000);
  const restarted = makeRuntime();
  now += 240_000;
  assert.equal((await restarted.tickAutomatic()).status, 'cooling_down');
  assert.equal((await restarted.tick()).status, 'done');
  assert.equal(requests, 1);
  const { rows } = await db.query('SELECT rate_limit_until FROM reading_listening67.cta_automatic_slot');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rate_limit_until.getTime(), initial.rateLimitUntil);
  now += 360_000;
  await db.query("UPDATE reading_listening67.cta_automatic_slot SET rate_limit_until=now()-interval '1 second'");
  assert.equal((await restarted.tickAutomatic()).status, 'done');
  assert.equal((await makeRuntime().tickAutomatic()).status, 'already_run');
  assert.equal(requests, 2);
  const runtimeVersion = 'a'.repeat(40);
  const slotStore = createK67NativeStore({pool,runtimeVersion});
  const failure = {stage:'automatic_classroom_copy',code:'CTA_AUTOMATIC_DEPENDENCY_TIMEOUT',
    courseId:'100',courseWorkId:'200',product:'listening_practice',assignmentCode:'67-practice-fixture',
    sourceTag:'a'.repeat(24),reason:'CTA_DOC_READ_TIMEOUT',requestId:'01234567-89ab-cdef-abcd-0123456789ab'};
  const slot = new Date(Math.floor(now/60_000)*60_000+60_000);
  await slotStore.withAutomaticSlot(slot,async()=>({status:'partial',failureDetails:[
    {...failure,runtimeVersion:'b'.repeat(40),documentId:'private-doc',rawResponse:'private'},
  ]}));
  const read = await db.query('SELECT failure_details FROM reading_listening67.cta_automatic_slot WHERE slot_at=$1',[slot]);
  assert.deepEqual(read.rows[0].failure_details,[{...failure,step:'read_source',runtimeVersion}]);
  assert.deepEqual(await createK67NativeStore({pool}).withAutomaticSlot(slot,()=>assert.fail('slot must not replay')),
    {status:'already_run'});

});


test('native failures keep the running revision and the attempt of the claimed dispatch', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const runtimeVersion = 'a'.repeat(40);
  const dispatch = '11111111-1111-4111-8111-111111111111';
  const staleDispatch = '22222222-2222-4222-8222-222222222222';
  await db.exec(`CREATE SCHEMA reading_listening67;
    CREATE TABLE reading_listening67.cta_native_owner (course_id text, class_code text, owner text, epoch int);
    CREATE TABLE reading_listening67.source_document (
      source_id int, document_id text, course_id text, coursework_id text, submission_id text, student_id text,
      class_code text, homework_title text, source_version text, source_event_id text,
      cta_dispatch_token uuid, cta_attempts int
    );
    CREATE TABLE reading_listening67.cta_native_job (
      dispatch_token uuid, source_id int, run_id uuid, epoch int, state text, enqueued_at timestamptz,
      lease_token uuid, lease_until timestamptz, finished_at timestamptz, error_code text, failure_detail jsonb
    );
    INSERT INTO reading_listening67.cta_native_owner VALUES ('100','QA','backend',1);
    INSERT INTO reading_listening67.source_document VALUES
      (1,'doc','100','200','300','400','QA','fixture','v1','source','${dispatch}',3);
    INSERT INTO reading_listening67.cta_native_job (dispatch_token,source_id,run_id,epoch,state,enqueued_at) VALUES
      ('${dispatch}',1,'${dispatch}',1,'queued',now()-interval '1 minute'),
      ('${staleDispatch}',1,'${staleDispatch}',1,'queued',now());`);
  const store = createK67NativeStore({ pool: db, runtimeVersion });

  const first = await store.claim();
  assert.equal(first.dispatchToken, dispatch);
  assert.equal(first.attemptNo, 3);
  const reason = { state: 'error', errorCode: 'CTA_DOES_NOT_MATCH', failureDetail: { step: 'verify_binding' } };
  await store.settle(first, reason);

  const stale = await store.claim();
  assert.equal(stale.dispatchToken, staleDispatch);
  assert.equal(stale.attemptNo, undefined);
  await store.settle(stale, reason);
  const { rows } = await db.query('SELECT failure_detail FROM reading_listening67.cta_native_job ORDER BY enqueued_at');
  assert.deepEqual(rows.map(row => row.failure_detail), [
    { step: 'verify_binding', runtimeVersion, attemptNo: 3 },
    { step: 'verify_binding', runtimeVersion },
  ]);
});

test('Google Retry-After accepts an HTTP date and discards an invalid header', async () => {
  const now = Date.parse('2026-12-06T01:00:00Z');
  for (const [retryAfter, googleRetryAt] of [
    ['Sun, 06 Dec 2026 01:12:00 GMT', now + 720_000], ['garbage', undefined],
  ]) {
    const scan = createAutomaticClassroomCtaScan({
      clock: () => now,
      get: async () => { throw Object.assign(new Error('quota'), { code: 'DOWNSTREAM_OVERLOADED', status: 429, retryAfter }); },
      adapters: [{ name: 'fixture', findCode() {}, registerAssignment() {} }],
    });
    const outcome = await scan({ runId: 'fixture-cooldown' });
    assert.equal(outcome.rateLimited, true);
    assert.equal(outcome.googleRetryAt, googleRetryAt);
  }
});

test('Classroom preserves the Google Retry-After header when the first response asks for a long pause', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cta-google-fixture-'));
  const file = join(directory, 'credentials.json');
  t.after(async () => {
    await unlink(file);
    await rmdir(directory);
  });
  await writeFile(file, JSON.stringify({ client_id: 'fixture', client_secret: 'fixture', refresh_token: 'fixture' }));
  const account = 'cta-fixture@example.test';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async address => {
    calls.push(new URL(address).hostname);
    if (calls.length === 1) return Response.json({ access_token: 'fixture', expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/classroom.student-submissions.students.readonly' });
    if (calls.length === 2) return Response.json({ user: { emailAddress: account } });
    return new Response(null, { status: 429, headers: { 'Retry-After': '600' } });
  });
  const get = createClassroomReadOnlyClient({ file, account });
  await assert.rejects(get('courses', { teacherId: 'me' }), { code: 'CTA_CLASSROOM_GET_429', retryAfter: '600' });
  assert.deepEqual(calls, ['oauth2.googleapis.com', 'www.googleapis.com', 'classroom.googleapis.com']);
});
