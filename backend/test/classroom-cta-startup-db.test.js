import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Test the exact single-file mount without evaluating its live entry point.
const source = readFileSync(new URL('../scripts/serve-k67-cta-runtime.mjs', import.meta.url), 'utf8');
const block = source.split('// Begin quota startup gate.')[1]?.split('// End quota startup gate.')[0];
assert.ok(block);
const { waitForQuotaDatabase } = await import('data:text/javascript,' +
  encodeURIComponent(block + '\nexport {waitForQuotaDatabase};'));

test('only the read-only quota probe can retry before any observer, auth, listener or worker starts', () => {
  const call = 'if (quotaStore) await waitForQuotaDatabase(quotaStore, sleep, log);';
  assert.equal(source.split(call).length, 2);
  for (const marker of ['await openObserver(', 'await verifiedDocsAuth(', 'server.listen(', 'startK67CtaLoops({']) {
    assert.ok(source.indexOf(call) < source.indexOf(marker));
  }
  assert.match(source, /secret\(config.ctaDatabaseFile\), max: 4, connectionTimeoutMillis: 4000,[\s\S]*?options: '-c tcp_keepalives_idle=60 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=3'/);
  assert.match(source, /secret\(config.mappingDatabaseFile\), max: 2, connectionTimeoutMillis: 4000 }/);
});

test('DNS, role saturation and restart wait with capped delays, then continue once', async () => {
  const codes = ['EAI_AGAIN','53300','57P03','ECONNREFUSED', ...Array(6).fill('53300')];
  let calls = 0, continued = 0;
  const events = [], delays = [];
  const store = { async ready() {
    const code = codes[calls++];
    if (code) throw Object.assign(new Error('sensitive'), {code});
  }};
  await waitForQuotaDatabase(store, async ms => {
    assert.equal(continued, 0);
    assert.equal(calls, delays.length + 1);
    delays.push(ms);
  }, entry => events.push(entry));
  continued++;
  assert.equal(calls, 11);
  assert.equal(continued, 1);
  assert.deepEqual(delays,[1000,2000,4000,8000,16000,32000,60000,60000,60000,60000]);
  assert.deepEqual(events, codes.map((errorCode,i) => ({stage:'cta_startup_wait', errorCode, delayMs:delays[i]})));
});

test('wait for the timer and readiness, never proceed during an outage', async () => {
  const timer = Promise.withResolvers(), probe = Promise.withResolvers();
  let calls = 0, starts = 0;
  const ready = () => ++calls === 1 ? Promise.reject({code:'53300'}) : probe.promise;
  const task = waitForQuotaDatabase({ready}, () => timer.promise, () => {}).then(() => starts++);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,1);
  timer.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,2);
  assert.equal(starts,0);
  probe.resolve();
  await task;
  assert.equal(starts,1);
});

test('ready immediately or propagate permanent and unknown errors without replay', async () => {
  const unexpected = () => assert.fail('unexpected retry');
  await waitForQuotaDatabase({ready: async () => {}}, unexpected, unexpected);
  for (const error of [null, undefined, {}, {code:'42501'}, {code:'28P01'}, {code:'42P01'}, {code:'53301'}, {code:''}]) {
    await assert.rejects(waitForQuotaDatabase({ready:async () => {throw error;}}, unexpected, unexpected),
      actual => actual === error);
  }
});
if (process.env.K67_CTA_REPLAY_DB) test('disposable PostgreSQL rejects a full role and accepts the same probe after release', async t => {
  const connectionString = process.env.K67_CTA_REPLAY_DB;
  assert.equal(connectionString, 'postgresql://lab@postgres:5432/lab');
  const {Pool} = await import('pg');
  const {randomBytes} = await import('node:crypto');
  const password = randomBytes(24).toString('hex');
  const admin = new Pool({connectionString, max:1});
  const options = source.match(/options: '(-c tcp_keepalives_idle=[^']+)'/)[1];
  const client = { host:'postgres', user:'cta_probe', password, database:'lab', max:1, options };
  const held = new Pool(client), probe = new Pool(client);
  t.after(async () => {
    await Promise.all([held.ended ? undefined : held.end(), probe.end()]);
    await admin.end();
  });
  await admin.query("CREATE ROLE cta_probe LOGIN CONNECTION LIMIT 1 PASSWORD '" + password + "'");
  await held.query('SELECT 1');
  const events = [];
  await waitForQuotaDatabase({ready:()=>probe.query('SELECT 1')}, async ms => {
    assert.equal(ms,1000);
    await held.end();
  }, e=>events.push(e));
  assert.deepEqual(events,[{stage:'cta_startup_wait',errorCode:'53300',delayMs:1000}]);
  const settings = await probe.query("SELECT (SELECT setting FROM pg_settings WHERE name='tcp_keepalives_idle') AS idle, (SELECT setting FROM pg_settings WHERE name='tcp_keepalives_interval') AS gap, current_setting('tcp_keepalives_count') AS probes");
  assert.deepEqual(settings.rows,[{idle:'60',gap:'10',probes:'3'}]);
});
