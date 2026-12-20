import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createSharedGoogleBudget,expireSharedAttempts} from '../src/reading-listening67/google-shared-budget.js';

test('shared Docs shadow separates accounts, preserves priority and deduplicates grants',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api; GRANT USAGE ON SCHEMA reading_listening67 TO reading_listening67_api;');
  const sql=await readFile(new URL('../../docs/migrations/2026-12-20-google-shared-budget.sql',import.meta.url),'utf8');
  await db.exec(sql);await db.exec(sql);
  await db.exec('SET ROLE reading_listening67_api');
  const query=db.query.bind(db);
  const pool={query,async connect(){return {query,release(){}}}};
  const grant=createSharedGoogleBudget(pool,{projectLimit:4,accountLimit:3,reserve:1});
  const send=(extra={})=>grant({attemptId:randomUUID(),project:'123',account:'a'.repeat(24),
    service:'writing',source:'background',api:'docs',operation:'write',...extra});
  const attemptId=randomUUID();
  assert.equal((await send({attemptId})).decision,'allow');
  assert.equal((await send({attemptId})).replayed,true);
  await assert.rejects(send({attemptId,source:'teacher'}),/CONFLICT/);
  assert.equal((await send({service:'scanner'})).decision,'allow');
  const held=await send();
  assert.equal(held.decision,'background');
  assert.ok(held.retryAt>Date.now());
  assert.equal((await send({source:'student'})).decision,'account');
  assert.equal((await send({account:'b'.repeat(24)})).decision,'project');
  assert.equal((await send({project:'124',source:'delivery'})).decision,'allow');
  await assert.rejects(send({account:'redacted@example.test'}),/SCOPE_INVALID/);
  await expireSharedAttempts(pool);
  assert.equal((await query('SELECT count(*)::int AS n FROM reading_listening67.google_shared_attempt')).rows[0].n,6);
});
