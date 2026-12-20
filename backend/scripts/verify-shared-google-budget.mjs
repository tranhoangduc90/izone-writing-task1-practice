// Pass the exact path to the paired, checked out Writing gateway module.
// Only generated, ephemeral credentials and a local socket are used.
import {randomUUID} from 'node:crypto';
import {writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {startBudgetObserver} from '../src/reading-listening67/google-shared-budget.js';
import {createCtaGoogleFetch} from '../src/reading-listening67/classroom-cta-google-quota.js';

const {writingShadow}=await import(pathToFileURL(resolve(process.argv[2])).href);
const db=new PGlite();
const dir=await mkdtemp('/tmp/budget-');
const token=randomUUID(),socketPath=dir+'/local.sock';
let server;
try{
  await db.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api;');
  await db.exec(await readFile(new URL('../../docs/migrations/2026-12-20-google-shared-budget.sql',import.meta.url),'utf8'));
  const query=db.query.bind(db);
  const pool={query,async connect(){return {query,release(){}}}};
  await writeFile(dir+'/key',token,{mode:0o600});
  const events=[];
  server=await startBudgetObserver({pool,socketPath,token,log:r=>events.push(r)});
  let errors=0,calls=0;
  const report=writingShadow({HW_SHARED_DOCS_SOCKET:socketPath,HW_SHARED_DOCS_KEY_FILE:dir+'/key'},()=>errors++);
  const identity={project:'123',account:'b'.repeat(24)};
  report(identity);
  for(let n=0;n<100&&!events.length;n++)await wait(20);
  assert.equal(events[0]?.service,'writing');
  const send=createCtaGoogleFetch({identity,observeWrite:server.observe,enforce:false,
    fetcher:async()=>{calls++;return Response.json({ok:true})}});
  await send('https://docs.googleapis.com/v1/documents/fixture');
  await send('https://docs.googleapis.com/v1/documents/fixture:batchUpdate',{method:'POST'});
  for(let n=0;n<100&&events.length<2;n++)await wait(20);
  assert.equal(calls,2);
  assert.equal(errors,0);
  assert.equal(events.length,2);
  assert.equal(events[1].service,'scanner');
  assert.equal((await query('SELECT DISTINCT account_key FROM reading_listening67.google_shared_attempt')).rows.length,1);
  await server.close();server=null;
  report(identity);
  for(let n=0;n<100&&!errors;n++)await wait(20);
  assert.equal(errors,1);
  console.log(JSON.stringify({events,unavailable:errors}));
}finally{
  await server?.close();
  await db.close();
  await rm(dir,{recursive:true,force:true});
}
