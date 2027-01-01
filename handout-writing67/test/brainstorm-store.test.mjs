import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';

test('Handout row lock protects two tabs and restart restores only this work',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const name of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+name,import.meta.url),'utf8'));
  const lesson3=JSON.parse(await readFile(new URL('../lesson-definitions/lesson3.json',import.meta.url)));
  const connect=()=>createService({store:createStore(db),secret:'fixture'.repeat(6),lessons:{lesson3}});
  const scope={classRef:'classroom-1234',studentRef:'ad03f389-54bf-4da1-b170-d5f4d7d40e5b',
    assignmentId:'hw-classroom-fast-food-intro-1234-5678',contentVersion:1};
  const first=connect(),second=connect();
  const {session}=await first.openLesson3Writing(scope);
  const command={op:'import',requestId:'a',version:0,sourceId:'work',sourceVersion:3,
    items:[{id:'1',field:'body1_idea1',value:'one'}]};
  const results=await Promise.allSettled([first.brainstorm(scope,command),
    second.brainstorm(scope,{...command,requestId:'b',items:[{id:'2',field:'body2_idea1',value:'two'}]})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.message,'VERSION_CONFLICT');
  const result=results.find(r=>r.status==='fulfilled').value;
  const fresh=connect();
  const reopened=await fresh.openLesson3Writing(scope);
  assert.equal(reopened.session.ref,session.ref);
  assert.equal(reopened.session.version,1);
  assert.deepEqual(reopened.session.responses,result.responses);
  assert.equal('brainstorm' in reopened.session,false);
  assert.deepEqual(await fresh.brainstorm(scope,{op:'read'}),result);
  assert.deepEqual((await fresh.readLesson3WritingOutline(scope)).responses,result.responses);
  const {field}=result.imports[0];
  await fresh.save(session.ref,reopened.token,{requestId:'clear',baseVersion:1,responses:{[field]:''}});
  const after=await connect().brainstorm(scope,{op:'read'});
  assert.deepEqual(after.touched,[field]);
  assert.equal(after.responses[field],'');
  for(const patch of [{contentVersion:2},{assignmentId:'hw-classroom-fast-food-intro-1234-5656'},
    {studentRef:'bd03f389-54bf-4da1-b170-d5f4d7d40e5b'},
    {classRef:'classroom-5678',assignmentId:'hw-classroom-fast-food-intro-5678-5678'}]){
    const other={...scope,...patch};
    const opened=await fresh.openLesson3Writing(other);
    assert.notEqual(opened.session.ref,session.ref);
    const isolated=await fresh.brainstorm(other,{op:'read'});
    assert.equal(isolated.version,0);
    assert.deepEqual(isolated.imports,[]);
    assert.deepEqual(isolated.touched,[]);
  }
});
