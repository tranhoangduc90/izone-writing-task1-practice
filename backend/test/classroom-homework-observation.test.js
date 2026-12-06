import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createClassroomHomework } from '../src/reading-listening67/web-classroom-homework.js';
import { createWebObservationHub } from '../src/reading-listening67/web-observation-hub.js';
import { createReading67WebRouter } from '../src/reading-listening67/web-routes.js';
import { READING_ENTRY_HEADER } from '../src/reading-listening67/web-owner-entry.js';
import { WebGradingError } from '../src/reading-listening67/web-grader.js';

const hash = x => createHash('sha256').update(x).digest('hex');
const token = 'a'.repeat(43);
const meta = {code:'67-reading-homework-butterflies-britain-tfng',version:'test-v1'};
const target = {sourceMode:'classroom_homework',documentId:'exact-personal-doc-test-123',
  studentRef:'00000000-0000-4000-8000-000000000001',classId:'classroom-100-200',...meta};
const binding = '00000000-0000-4000-8000-000000000002';
const future = new Date(Date.now()+10*60*1000).toISOString();

async function frameReader(response) {
  const read = response.body.getReader();
  const td = new TextDecoder();
  let received = '';
  return {
    async next() {
      for (;;) {
        const stop=received.indexOf('\n\n');
        if (stop!==-1) {
          const frame=received.slice(0,stop);
          received=received.slice(stop+2);
          const event=frame.split('\n').find(s=>s.startsWith('event: '))?.slice(7);
          const data=frame.split('\n').find(s=>s.startsWith('data: '))?.slice(6);
          if (event) return {event,value:JSON.parse(data)};
        } else {
          const next=await read.read();
          assert.ok(!next.done,'Observation ended without an event');
          received+=td.decode(next.value,{stream:true});
        }
      }
    },
    close:()=>read.cancel(),
  };
}

async function fixture(t) {
  const db=new PGlite();
  for(const name of ['web','homework','identity'])
    await db.exec(await readFile(new URL('../../docs/migrations/2026-10-22-reading67-'+name+'.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../docs/migrations/2026-10-26-reading67-validation.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../ops/reading-listening67/classroom-homework.sql',import.meta.url),'utf8'));
  await db.query(`INSERT INTO reading_listening67.web_homework_binding(id,owner_id,course_id,assignment_code,content_version,target)
      VALUES($1,$2,$3,$4,$5,$6)`,[binding,target.studentRef,target.classId,meta.code,meta.version,target]);
  await db.query(`INSERT INTO reading_listening67.web_homework_job(id,binding_id,event_key,sequence,kind,payload,status)
      VALUES($1,$2,'cta',0,'cta','{}','verified')`,['00000000-0000-4000-8000-000000000003',binding]);
  await db.query('INSERT INTO reading_listening67.web_classroom_homework_session VALUES($1,$2,$3)',[hash(token),binding,future]);

  const source={state:'approved',async assertTargetAuthority() {
    if(this.state!=='approved')throw new WebGradingError('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW',409);
  }};
  const classroomHomework=createClassroomHomework({db,source,metadata:meta});
  const store={observations:createWebObservationHub({db,interval:30})};
  let legacyGuards=0;
  const identity={
    observeTeacher(){throw Error('Unexpected teacher scope');},
    observeStudent(){legacyGuards++;return {kind:'student',hash:hash(token),key:'legacy-student:'+hash(token),verify:()=>({})};},
  };
  const client=express();
  client.use(createReading67WebRouter({classroomHomework,store,identity,authenticate:async()=>null,content:meta}));
  const server=await new Promise(resolve=>{const started=client.listen(0,'127.0.0.1',()=>resolve(started));});
  t.after(async()=>{await store.observations.close();await new Promise(resolve=>server.close(resolve));await db.close();});
  const url='http://127.0.0.1:'+server.address().port;
  return {db,store,source,get legacyGuards(){return legacyGuards;},
    read:(path,documentId=target.documentId)=>fetch(url+path,{headers:{authorization:'Bearer '+token,[READING_ENTRY_HEADER]:documentId},
      signal:AbortSignal.timeout(6000)})};
}

test('A Classroom observer reads the verified personal binding and revokes a deleted session',async t=>{
  const f=await fixture(t);
  const response=await f.read('/events');
  assert.equal(response.status,200);
  const frames=await frameReader(response);
  try{
    const first=await frames.next();
    assert.equal(first.event,'state');
    assert.equal(first.value.bindingId,binding);
    assert.equal(first.value.hasDocumentTarget,true);
    assert.equal(f.legacyGuards,0);
    await f.db.query('DELETE FROM reading_listening67.web_classroom_homework_session WHERE token_hash=$1',[hash(token)]);
    f.store.observations.wake();
    const next=await frames.next();
    assert.equal(next.event,'access_revoked');
    assert.equal(next.value.code,'WEB_UNAUTHORIZED');
  }finally{await frames.close();}
});

test('A Classroom stream cannot be opened with a different Docs ID',async t=>{
  const f=await fixture(t);
  const response=await f.read('/events','another-personal-doc-test-456');
  assert.equal(response.status,401);
  assert.equal((await response.json()).error,'WEB_UNAUTHORIZED');
  assert.equal(f.legacyGuards,0);
});

test('A Classroom stream rechecks the same learner and emits no state on mapping review',async t=>{
  const f=await fixture(t);
  const response=await f.read('/events');
  const frames=await frameReader(response);
  try{
    assert.equal((await frames.next()).event,'state');
    f.source.state='review';
    f.store.observations.wake();
    const next=await frames.next();
    assert.equal(next.event,'unavailable');
    assert.equal(next.value.code,'CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW');
  }finally{await frames.close();}
});
