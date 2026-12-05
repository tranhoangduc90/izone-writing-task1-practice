import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createApi} from '../src/http.mjs';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';

test('verified Fast Food Docs opens one private outline and reuses it without publishing the roster',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const migration of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+migration,import.meta.url),'utf8'));
  const lesson=JSON.parse(await readFile(new URL('../lesson-definitions/lesson3.json',import.meta.url),'utf8'));
  const service=createService({store:createStore(db),secret:'fixture-session-only-secret'.padEnd(40,'s'),
    lessons:{lesson3:{...lesson,classes:['IC2376']}},roster:async()=>[]});
  const key='fixture-writing-entry-secret';
  const origin='https://fixture.example';
  const server=createApi({service,origins:[origin],internalSecret:'separate-internal-secret',writingEntryKey:key});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/api/handout67/v1';
  const scope={classRef:'IC2376',studentRef:'ad03f389-54bf-4da1-b170-d5f4d7d40e5b',assignmentId:'hw-k67-fast-food-intro-1370',contentVersion:1};
  const write=(path,body,headers={Authorization:'Bearer '+key})=>
    fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const open='/integrations/homework/lesson3/open-writing',outline='/integrations/homework/lesson3/writing-outline';
  assert.equal((await write(open,scope,{})).status,403);
  assert.equal((await write(open,scope,{Authorization:'Bearer '+key,Origin:origin})).status,403);
  assert.equal((await write(open,{...scope,assignmentId:'hw-k67-fast-food-intro-1356'})).status,403);
  assert.equal((await write('/sessions',{activity:'lesson3',classRef:scope.classRef,studentRef:scope.studentRef},{})).status,403);
  assert.equal((await write(outline,scope)).status,404);
  const opened=await write(open,scope);
  assert.equal(opened.status,201);
  const {session,token}=await opened.json();
  assert.equal(session.studentRef,scope.studentRef);
  assert.equal(session.classRef,scope.classRef);
  assert.equal(session.activity,'lesson3');
  assert.equal(session.outlineOnly,true);
  assert.equal((await (await write(open,scope)).json()).session.ref,session.ref);
  assert.equal((await fetch(base+'/sessions/'+session.ref,{headers:{Authorization:'Bearer '+token}})).status,200);
  const loaded=await write(outline,scope);
  assert.equal(loaded.status,200);
  assert.equal((await loaded.json()).outline.approved,false);
  const automatic={...scope,classRef:'classroom-1234',assignmentId:'hw-classroom-fast-food-intro-1234-5678'};
  assert.equal((await write(open,{...automatic,classRef:'classroom-2345'})).status,403);
  assert.equal((await write(open,automatic,{})).status,403);
  const openedAuto=await write(open,automatic);
  assert.equal(openedAuto.status,201);
  const autoSession=(await openedAuto.json()).session;
  assert.deepEqual(autoSession.writingEntry,{assignmentId:automatic.assignmentId,contentVersion:1});
  assert.notEqual(autoSession.ref,session.ref);
  assert.equal((await (await write(open,automatic)).json()).session.ref,autoSession.ref);
  const anotherWork={...automatic,assignmentId:'hw-classroom-fast-food-intro-1234-9876'};
  const otherVersion={...automatic,contentVersion:2};
  assert.equal((await write(outline,anotherWork)).status,404);
  for(const different of [anotherWork,otherVersion]){
    const separatelyOpened=await write(open,different);
    assert.equal(separatelyOpened.status,201);
    assert.notEqual((await separatelyOpened.json()).session.ref,autoSession.ref);
  }
  const autoOutline=(await (await write(outline,automatic)).json()).outline;
  assert.equal(autoOutline.ref,autoSession.ref);
  assert.equal(autoOutline.approved,false);
  assert.deepEqual((await (await fetch(base+'/roster?activity=lesson3')).json()).classes,[]);
});
