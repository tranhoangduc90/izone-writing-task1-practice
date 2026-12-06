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
