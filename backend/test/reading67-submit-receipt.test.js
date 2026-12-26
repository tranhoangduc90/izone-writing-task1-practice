import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import express from 'express';
import request from 'supertest';
import {PGlite} from '@electric-sql/pglite';
import {createReading67WebStore} from '../src/reading-listening67/web-store.js';
import {createReading67WebRouter} from '../src/reading-listening67/web-routes.js';

test('Reading receipt lookup only reads one scoped command, including a reused snapshot',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE SCHEMA reading_listening67;
    CREATE TABLE reading_listening67.web_request(owner_id text,course_id text,assignment_code text,content_version integer,request_id uuid,request_hash text,attempt_id uuid);
    CREATE TABLE reading_listening67.web_attempt(owner_id text,course_id text,assignment_code text,content_version integer,id uuid,run_no integer,draft_revision integer,grader_hash text);`);
  const store=createReading67WebStore({db,grader:{}});
  const scope={ownerId:'A',courseId:'C',code:'lesson',version:1};
  const app=express();
  app.use(createReading67WebRouter({store,content:{code:scope.code,version:1},grader:{},authenticate:q=>q.headers['x-fixture-owner']==='A'?scope:null}));
  const query={requestId:randomUUID(),revision:8,runNo:2};
  const get=params=>request(app).get('/submit-receipt').set('x-fixture-owner','A').query(params);
  assert.equal((await get(query).expect(200)).body.receipt,null);
  const attemptId=randomUUID();
  const hash=createHash('sha256').update(JSON.stringify({grader:'pin',revision:8})).digest('hex');
  await db.query("INSERT INTO reading_listening67.web_request VALUES('A','C','lesson',1,$1,$2,$3)",[query.requestId,hash,attemptId]);
  await db.query("INSERT INTO reading_listening67.web_attempt VALUES('B','C','lesson',1,$1,2,5,'pin')",[attemptId]);
  assert.equal(await store.readSubmitReceipt(scope,query),null);
  await db.exec("UPDATE reading_listening67.web_attempt SET owner_id='A'; BEGIN READ ONLY;");
  try{
    const result=await get(query).expect(200);
    assert.match(result.headers['cache-control'],/no-store/);
    assert.deepEqual(result.body,{ok:true,receipt:{...query,attemptId,draftRevision:5}});
    for(const other of [{ownerId:'B'},{courseId:'D'},{code:'another'},{version:2}])
      assert.equal(await store.readSubmitReceipt({...scope,...other},query),null);
    for(const other of [{requestId:randomUUID()},{revision:7},{runNo:1}])
      assert.equal((await get({...query,...other}).expect(200)).body.receipt,null);
    for(const other of [{requestId:'x'},{runNo:0},{revision:'8.5'},{ownerId:'A'}])
      await get({...query,...other}).expect(400);
    await request(app).get('/submit-receipt').query(query).expect(401);
  }finally{await db.exec('ROLLBACK');}
});
