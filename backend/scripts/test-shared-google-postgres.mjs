import pg from 'pg';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createSharedGoogleBudget} from '../src/reading-listening67/google-shared-budget.js';
if(process.env.K67_CTA_REPLAY_DB!=='postgresql://lab@postgres:5432/lab'||process.env.GITHUB_ACTIONS!=='true')
  throw Error('DISPOSABLE_POSTGRES_REQUIRED');
const pool=new pg.Pool({connectionString:process.env.K67_CTA_REPLAY_DB,max:8});
try{
  await pool.query('CREATE SCHEMA IF NOT EXISTS reading_listening67');
  await pool.query("DO $$ BEGIN CREATE ROLE reading_listening67_api; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  await pool.query(await readFile(new URL('../../docs/migrations/2026-12-20-google-shared-budget.sql',import.meta.url),'utf8'));
  const observe=createSharedGoogleBudget(pool,{projectLimit:5,accountLimit:5,reserve:0});
  const common={project:'123',api:'docs',operation:'write',source:'background'};
  const calls=Array.from({length:12},(_,i)=>({...common,attemptId:randomUUID(),
    account:(i%2?'b':'a').repeat(24),service:i%3?'scanner':'writing'}));
  const outcomes=await Promise.all([...calls,...calls].map(observe));
  assert.equal(outcomes.filter(o=>o.replayed).length,12);
  assert.equal(outcomes.filter(o=>!o.replayed&&o.decision==='allow').length,5);
  console.log('Verified 12 physical sends, 12 repeated receipts and five projected grants');
}finally{await pool.end();}
