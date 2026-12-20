import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createCtaGoogleFetch, createCtaGoogleQuotaStore, ctaGoogleScopes } from '../src/reading-listening67/classroom-cta-google-quota.js';

const address = 'https://docs.googleapis.com/v1/documents/fixture';
const classroom = 'https://classroom.googleapis.com/v1/courses';
const primary = { project: '9001', account: 'account-a' };
const secondary = { project: '9001', account: 'account-b' };
const read = identity => ctaGoogleScopes({ ...identity, api: 'docs', operation: 'read' });

function fixtureQuota(clock) {
  const paused = new Map();
  return {
    async admit({ scopes }) {
      const retryAt = Math.max(...scopes.map(scope => paused.get(scope) ?? 0));
      return retryAt > clock() ? { retryAt, outcome: 'cooling_down' } : {};
    },
    async pause(key, until) {
      paused.set(key, Math.max(paused.get(key) ?? 0, until));
    },
    paused,
  };
}

const quotaReply = details => Response.json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', ...details } },
  { status: 429, headers: { 'Retry-After': '120' } });

test('real quota responses defer only the verified account when Google gives the user limit', async () => {
  let now = 0;
  let sends = 0;
  const log = [];
  const quota = fixtureQuota(() => now);
  const clock = () => now;
  const fetcher = async () => ++sends === 1
    ? quotaReply({ errors: [{ reason: 'userRateLimitExceeded' }] }) : Response.json({ ok: true });
  const client = identity => createCtaGoogleFetch({ identity, clock, fetcher, quota, log: event => log.push(event) });
  await assert.rejects(client(primary)(address), {
    code: 'DOC_HTTP_429', providerStatus: 429, retryAt: 120_000, scopedGoogleQuota: true,
  });
  // A fresh consumer consults the same durable quota state.
  await assert.rejects(client(primary)(address), { code: 'CTA_GOOGLE_QUOTA_DEFERRED', retryAt: 120_000 });
  assert.equal((await client(secondary)(address)).status, 200);
  assert.equal((await client(primary)(classroom)).status, 200);
  now = 120_000;
  assert.equal((await client(primary)(address)).status, 200);
  assert.equal(sends, 4);
  assert.deepEqual(log.map(event => event.quotaOutcome), ['google_quota', 'cooling_down', 'sent', 'sent', 'sent']);
  assert.equal(log[0].quotaAccount, primary.account);
});

test('ambiguous quota pauses the known API across both accounts, while permission 403 remains a permission error', async () => {
  const quota = fixtureQuota(() => 0);
  const client = identity => createCtaGoogleFetch({ identity, quota, clock: () => 0,
    fetcher: async url => url === address ? quotaReply({}) : new Response(null, { status: 403 }),
  });
  await assert.rejects(client(primary)(address), { providerStatus: 429 });
  await assert.rejects(client(secondary)(address), { code: 'CTA_GOOGLE_QUOTA_DEFERRED' });
  assert.equal((await client(primary)(classroom)).status, 403);
  assert.deepEqual([...quota.paused.keys()], [read(primary).apiScope]);
});

test('observation preserves both the provider response and the existing ordinary error handling', async () => {
  const response = quotaReply({});
  const log = [];
  const client = createCtaGoogleFetch({ identity: primary, enforce: false,
    fetcher: async () => response, log: event => log.push(event) });
  assert.equal(await client(address), response);
  assert.equal((await response.json()).error.code, 429);
  assert.equal(log[0].quotaOutcome, 'google_quota');
});

test('project and account windows, foreground reserve, and pending coursework persist across store instances', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api; GRANT USAGE ON SCHEMA reading_listening67 TO reading_listening67_api;');
  const sql = await readFile(new URL('../../docs/migrations/2026-12-08-classroom-cta-google-quota.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql);
  await db.exec('SET ROLE reading_listening67_api');
  const query = db.query.bind(db);
  const pool = { query, async connect() { return { query, release() {} }; } };
  const one = createCtaGoogleQuotaStore({ pool });
  const two = createCtaGoogleQuotaStore({ pool });
  const deadline = Date.now() + 59000;
  await one.pauseWriting(deadline);
  await two.pauseWriting(deadline - 5000);
  assert.equal(await two.writingUntil(),deadline);
  assert.equal(await two.writingUntil("docs_write"),0);
  await two.pauseWriting(deadline+8000,"docs_write");
  assert.equal(await one.writingUntil("docs_write"),deadline+8000);
  assert.equal(await one.writingUntil(),deadline);
  const permit = (store, identity, foreground = false) => {
    const { apiScope, projectScope, accountScope } = read(identity);
    return store.admit({ scopes: [apiScope, projectScope, accountScope], foreground, buckets: [
      { key: projectScope, limit: 3, reserved: 1 }, { key: accountScope, limit: 2, reserved: 1 },
    ] });
  };
  await one.ready();
  assert.deepEqual(await permit(one, primary), {});
  assert.equal((await permit(two, primary)).outcome, 'internal_limit');
  assert.deepEqual(await permit(two, secondary), {});
  assert.deepEqual(await permit(one, primary, true), {});
  assert.equal((await permit(two, secondary, true)).outcome, 'internal_limit');
  await one.pause(read(primary).accountScope, Date.now() + 120_000);
  await two.pause(read(primary).accountScope, Date.now() + 5000);
  assert.equal((await permit(two, primary)).outcome, 'cooling_down');
  assert.ok((await permit(two, primary)).retryAt > Date.now() + 60_000);
  await one.postpone('1001', '51001', Date.now() + 120_000);
  assert.deepEqual(await two.due(), []);
  await db.query("UPDATE reading_listening67.cta_google_quota_retry SET next_at=clock_timestamp()-interval '1 second'");
  assert.deepEqual(await two.due(), [{ courseId: '1001', courseWorkId: '51001' }]);
  await two.settle('1001', '51001');
  assert.deepEqual(await one.due(), []);
  const reg=async (identity,foreground=false)=>{
    const {apiScope,projectScope,accountScope}=ctaGoogleScopes({...identity,api:'classroom',operation:'read'});
    return two.admit({scopes:[apiScope,projectScope,accountScope],foreground,softPercent:70,buckets:[
      {key:projectScope,limit:450},{key:accountScope,limit:330}]});
  };
  async function fill(scope,n){
    await db.query(`UPDATE reading_listening67.cta_google_quota_state
      SET requests_ms=array_fill(floor(extract(epoch FROM clock_timestamp())*1000)::bigint,ARRAY[$2::int]),
          background_ms='{}' WHERE scope_key=$1`,[scope,n]);
  }
  const keys=ctaGoogleScopes({...primary,api:'classroom',operation:'read'});
  await reg(primary);
  await fill(keys.accountScope,230);
  assert.equal((await reg(primary)).outcome,undefined);
  const byUser=await reg(primary);
  assert.equal(byUser.scope,'account');
  assert.equal(byUser.outcome,'background_limit');
  assert.equal((await reg(primary,true)).outcome,undefined);
  assert.equal((await reg(secondary)).outcome,undefined);
  await fill(keys.projectScope,314);
  assert.equal((await reg(secondary)).outcome,undefined);
  const byProject=await reg(secondary);
  assert.equal(byProject.scope,'project');
  assert.equal(byProject.budgetPct,70);
  assert.equal((await reg(secondary,true)).outcome,undefined);
  await fill(keys.projectScope,450);
  assert.equal((await reg(secondary,true)).outcome,'internal_limit');

});
