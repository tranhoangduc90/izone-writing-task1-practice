import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createK67WritingSourceLane} from '../src/reading-listening67/classroom-cta-writing.js';

async function fixture(t,code){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`CREATE SCHEMA reading_listening67;
  CREATE TABLE reading_listening67.cta_native_owner(course_id text,class_code text,epoch int,owner text);
  CREATE TABLE reading_listening67.cta_native_writing_source(source_key text PRIMARY KEY,course_id text,class_code text,
   epoch int,event jsonb,state text DEFAULT 'pending',attempts int DEFAULT 0,eligible_at timestamptz DEFAULT now(),
   lease_token text,lease_until timestamptz,error_code text);
  INSERT INTO reading_listening67.cta_native_owner VALUES('100','FIXTURE',1,'backend');`);
 const event={doc_id:'fixture_document_no_real_student',classroom_course_id:'100',coursework_id:'200',submission_id:'300',student_id:'400',class_name:'FIXTURE'};
 await db.query(`INSERT INTO reading_listening67.cta_native_writing_source(source_key,course_id,class_code,epoch,event,attempts)
  VALUES('source-one','100','FIXTURE',1,$1,7)`,[JSON.stringify(event)]);
 let calls=0,now=Date.now(),fail=true;const logs=[];
 const make=()=>createK67WritingSourceLane({pool:db,readRegistry:async()=>[],ownsScope:async()=>true,
  clock:()=>now,log:x=>logs.push(x),submit:async()=>{calls++;if(fail)throw Object.assign(Error(code),{code,retryAfter:'600'});
   return {ok:true,status:'verified',documentId:event.doc_id};}});
 return {db,make,logs,get calls(){return calls;},advance:()=>{now+=601000;fail=false;},row:async()=>
  (await db.query("SELECT *,extract(epoch from (eligible_at-now())) AS wait_seconds FROM reading_listening67.cta_native_writing_source WHERE source_key='source-one'")).rows[0]};
}

for(const code of ['GOOGLE_RATE_LIMITED','CTA_INTAKE_RATE_LIMITED','GOOGLE_HTTP_429','CTA_PENDING'])
test('Writing defers '+code+' without spending the last attempt',async t=>{
 const f=await fixture(t,code),lane=f.make();
 assert.equal((await lane.workOnce()).status,'pending');
 const row=await f.row();assert.equal(row.attempts,7);assert.equal(row.error_code,code);
 assert.ok(row.wait_seconds>=598);
 assert.equal(f.logs[0].deferred,true);
 assert.equal(f.logs[0].attemptNo,7);
 await f.db.query("UPDATE reading_listening67.cta_native_writing_source SET eligible_at=now()-interval '1 second'");
 f.advance();assert.equal((await lane.workOnce()).status,'verified');assert.equal(f.calls,2);
 assert.equal((await f.row()).attempts,8);
 assert.equal((await lane.workOnce()).status,'cooling_down');
});

test('quota cooldown is shared by Writing lane instances and preserves other jobs',async t=>{
 const f=await fixture(t,'GOOGLE_RATE_LIMITED');
 await f.make().workOnce();
 await f.db.exec(`INSERT INTO reading_listening67.cta_native_writing_source(source_key,course_id,class_code,epoch,event)
  SELECT 'source-two',course_id,class_code,epoch,event FROM reading_listening67.cta_native_writing_source WHERE source_key='source-one'`);
 assert.equal((await f.make().workOnce()).status,'idle');assert.equal(f.calls,1);
 assert.equal((await f.db.query("SELECT attempts FROM reading_listening67.cta_native_writing_source WHERE source_key='source-two'")).rows[0].attempts,0);
});

for(const code of ['CTA_OWNER_CHANGED','CLASSROOM_TARGET_CHANGED','CTA_WRITING_OUTCOME_UNKNOWN'])
test('Writing keeps '+code+' at review when the attempt budget is exhausted',async t=>{
 const f=await fixture(t,code);
 assert.equal((await f.make().workOnce()).status,'review');
 assert.equal((await f.row()).attempts,8);assert.equal(Boolean(f.logs[0].deferred),false);
 assert.equal((await f.make().workOnce()).status,'idle');assert.equal(f.calls,1);
});
