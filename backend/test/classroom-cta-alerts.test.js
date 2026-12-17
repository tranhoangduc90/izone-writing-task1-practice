import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { createCtaActivation,updateActivationAlerts } from '../src/reading-listening67/classroom-cta-activation.js';
import { createCtaActivationStore,activationKey } from '../src/reading-listening67/classroom-cta-activation-store.js';
import { createK67WritingRegistry } from '../src/reading-listening67/classroom-cta-writing.js';

test('Only successful template reads or confirmed prior Practice routes retire source alerts',()=>{
  const s={},run=rows=>updateActivationAlerts(s,rows,Date.now(),()=>{});
  const base={courseId:'1',courseWorkId:'2',assignmentCode:'template',product:'writing_homework',
    expected:null,observed:0,reason:'CTA_GOOGLE_QUOTA_DEFERRED'};
  const practice={...base,product:'reading_practice',assignmentCode:'practice'};
  run([base,practice]);
  assert.equal(s.alerts.length,2);
  run([]);assert.equal(s.alerts.length,2);
  run([{...base,reason:null},{...practice,reason:'CLASSROOM_PRACTICE_EXISTING_SOURCE'}]);
  assert.equal(s.alerts.length,0);
  run([{...practice,reason:'CLASSROOM_PRACTICE_EXISTING_SOURCE',observed:1,review:1}]);
  assert.equal(s.alerts.length,1);
});
test('Writing accepts eleven distinct entries but still rejects duplicates',async()=>{
  const rows=Array.from({length:11},(_,i)=>({courseWorkId:String(i+1),assignmentCode:'code',version:'1'}));
  const read=createK67WritingRegistry({pool:{query:async()=>({rows})}});
  const scope={courseId:'1',erpClassId:'2'};
  assert.equal((await read(scope)).length,11);
  rows.push(rows[0]);
  await assert.rejects(read(scope),/CTA_WRITING_REGISTRY_INVALID/);
});
test('Re-anchor only with fresh proof on the original binding. A review never calls the writer',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE SCHEMA reading_listening67;
    CREATE TABLE reading_listening67.cta_activation_work(course_id text,coursework_id text,product text,code text,
      source_version text,run_id uuid,expected int,copies int,reason text,next_check timestamptz,content_version text,
      last_seen timestamptz default now(),primary key(course_id,coursework_id,product,code));
    CREATE TABLE reading_listening67.cta_activation_target(course_id text,coursework_id text,product text,code text,
      run_id uuid,source_version text,pin char(64),target_hash char(64) primary key,status text,next_check timestamptz,
      position_hash char(64),reason text,attempts int default 0,verified_at timestamptz,last_seen timestamptz);`);
  const store=createCtaActivationStore({pool:db});
  const row={courseId:'123',courseWorkId:'99',sourceVersion:'version-1',assignmentCode:'abc',product:'reading_practice',runId:randomUUID()};
  const probe={...row,assignmentCode:'template'};
  await store.record(probe,{reason:'CTA_GOOGLE_QUOTA_DEFERRED'});
  const why=async()=> (await db.query("select reason from reading_listening67.cta_activation_work where code='template'")).rows[0].reason;
  await store.templateRead({...probe,sourceVersion:'bad',started:Date.now()+5000});
  assert.ok(await why());
  await store.templateRead({...probe,started:Date.now()+5000});assert.equal(await why(),null);
  const source={documentId:'doc',classroom:{submissionId:'s',studentId:'u',sourceVersion:row.sourceVersion}};
  const receipt={version:'v1'},key=activationKey(row,source);
  await store.record(row,{receipt});
  await store.sync(row,receipt,[source]);
  const old='1'.repeat(64);
  const reset=async()=>db.query("update reading_listening67.cta_activation_target set status='review',reason='CTA_POSITION_CHANGED',position_hash=$1,next_check=null",[old]);
  const read=async()=> (await db.query('select * from reading_listening67.cta_activation_target')).rows[0];
  let writes=0,version='wrong';
  const doc={documentId:'doc',revisionId:'r',body:{content:[{startIndex:400,paragraph:{elements:[{textRun:{content:'abc'}}]}}]}};
  const service=createCtaActivation({store,docs:{read:async()=>doc},lockDocument:(_,fn)=>fn()});
  const run=()=>service.execute({row,source,receipt,task:()=>{writes++;},product:{readVerifiedCopy:async()=>({
    documentId:'doc',status:'verified',assignmentCode:'abc',version})}});
  await reset();await assert.rejects(run(),/CTA_ENTRY_MISMATCH/);
  assert.equal((await read()).position_hash,old);
  assert.equal((await read()).status,'review');
  await reset();version='v1';await run();
  const saved=await read();
  assert.equal(saved.status,'verified');assert.notEqual(saved.position_hash,old);
  assert.equal(saved.target_hash,key);
  await reset();await db.query("update reading_listening67.cta_activation_target set pin=repeat('0',64)");
  await assert.rejects(run(),/DOC_TARGET_CHANGED/);
  assert.equal((await read()).status,'review');assert.equal(writes,0);
});
