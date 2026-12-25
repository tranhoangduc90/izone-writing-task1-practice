import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';

test('Lawbreakers imports by exact mapped identity once without changing the class worksheet',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const migration of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+migration,import.meta.url),'utf8'));
  const store=createStore(db);
  const lesson15=JSON.parse(await readFile(new URL('../lesson-definitions/lesson15.json',import.meta.url),'utf8'));
  const studentRef=randomUUID(),activity='lesson15',classRef='IC2304';
  const service=createService({store,lessons:{lesson15},secret:'fixture-secret-lesson15-standalone-worksheet',
    roster:async()=>[{classRef,students:[{studentRef}]}]});
  const original=await service.open({activity,classRef,studentRef});
  const key=JSON.stringify([activity,classRef,studentRef]);
  const src=await store.readIdentity(key);
  src.responses.body1_idea1='Cách ly người nguy hiểm';
  src.steps.outline.history.push({feedback:'Góp ý đã nhận'});
  src.vocabulary={body1:{phrases:['protect the public']}};
  src.version=7;
  await db.query('UPDATE handout67.session SET payload=$1::jsonb WHERE identity_key=$2',[JSON.stringify(src),key]);
  const input={activity,studentRef,sourceClass:classRef,classRef:'classroom-123',assignmentId:'hw-classroom-writing-lesson15-123-456',contentVersion:1};
  const a=await service.openClassroomGuidedWriting(input);
  assert.notEqual(a.session.ref,original.session.ref);
  assert.deepEqual(a.session.responses,src.responses);
  assert.deepEqual(a.session.steps.outline.history,src.steps.outline.history);
  assert.deepEqual(a.session.vocabulary,src.vocabulary);
  assert.deepEqual(await store.readIdentity(key),src);
  const other=await service.openClassroomGuidedWriting({...input,studentRef:randomUUID()});
  assert.equal(other.session.responses.body1_idea1,'');
  const again=await service.openClassroomGuidedWriting(input);
  assert.equal(again.session.ref,a.session.ref);
  assert.equal(again.session.version,a.session.version);
});
