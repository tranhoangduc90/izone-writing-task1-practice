import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createApi} from '../src/http.mjs';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';
import {workflowFor} from '../src/workflow.mjs';
import {FASHION_TOPIC,FASHION_SHARE_POLICY} from '../src/writing-fashion-homework.mjs';

test('Classroom guided Writing imports an approved outline once and binds reads to the exact target work',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const migration of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+migration,import.meta.url),'utf8'));
  const store=createStore(db);
  const definitions={};
  for(const activity of ['lesson4','lesson6'])
    definitions[activity]=JSON.parse(await readFile(new URL('../lesson-definitions/'+activity+'.json',import.meta.url),'utf8'));
  definitions.lesson5={activity:'lesson5',topic:definitions.lesson4.topic,body:2};
  definitions.lesson7={activity:'lesson7',topic:definitions.lesson6.topic,body:2};
  definitions.lesson8={activity:'lesson8',topic:FASHION_TOPIC,outlineOnly:true,handoutMode:'two-bodies-v1',
    workflowMode:'whole-chain-v1',sharePolicy:FASHION_SHARE_POLICY};
  definitions.lesson9={activity:'lesson9',topic:FASHION_TOPIC,body:1,workflowMode:'whole-chain-v1'};
  const service=createService({store,lessons:definitions,lesson5HomeworkImport:true,lesson7HomeworkImport:true,
    fashionHomeworkImport:true,roster:async()=>assert.fail('Classroom Handout must use its verified Docs scope'),
    secret:'isolated-classroom-guided-fixture-key'});
  const key='writing-entry-fixture-key';
  const origin='https://pages.example.test';
  const server=createApi({service,origins:[origin],internalSecret:'other-internal-secret',writingEntryKey:key});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/api/handout67/v1';
  const post=(url,body,headers={Authorization:'Bearer '+key})=>
    fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const bridge='/integrations/homework/classroom-guided/';
  const classRef='classroom-456',studentRef=randomUUID();
  const approvedWorkFields={
    body1_topicSentence:'Body one message.',body1_idea1:'Body one first idea.',body1_idea2:'Body one second idea.',
    body2_topicSentence:'Body two message.',body2_idea1:'Body two first idea.',body2_idea2:'Body two second idea.',
  };

  for(const {prep,activity,version,body} of [
    {prep:'lesson4',activity:'lesson5',version:1,body:2},
    {prep:'lesson6',activity:'lesson7',version:1,body:2},
    {prep:'lesson8',activity:'lesson9',version:2,body:1},
  ]){
    const source={assignmentId:'hw-classroom-writing-'+prep+'-456-901',contentVersion:1};
    const target={activity,classRef,studentRef,assignmentId:'hw-classroom-writing-'+activity+'-456-902',contentVersion:version};
    const prepOpened=(await (await post('/sessions',{activity:prep,classRef,studentRef,writingEntry:source})).json()).session;
    assert.ok(prepOpened.ref);
    const firstCall=await post(bridge+'open',{...target,source});
    assert.equal(firstCall.status,201);
    const first=(await firstCall.json()).session;
    assert.equal(first.responses.idea1,'');
    assert.equal(first.responses.idea2,'');
    await store.edit(first.ref,draft=>{draft.responses.idea1='Learner draft must stay unchanged.';});
    await store.edit(prepOpened.ref,draft=>{
      Object.assign(draft.responses,approvedWorkFields,{stance:'disagree'});
      draft.practice={id:randomUUID(),queuedAt:Date.now(),status:'accepted',policy:definitions[prep].sharePolicy,stance:'negative'};
      draft.steps.body1_topic={status:'passed',direction:'agree',dimensions:['rapid','uncontrolled'],
        history:[{status:'passed',jobRef:randomUUID()}]};
      draft.steps.body2_topic={status:'passed',direction:'disagree',dimensions:['access','exchange'],
        fashionStance:'negative',history:[{status:'passed',jobRef:randomUUID()}]};
      draft.version=4;
    });
    const opened=await post(bridge+'open',{...target,source});
    assert.equal(opened.status,201);
    const {session,token}=await opened.json();
    assert.equal(session.ref,first.ref);
    assert.equal(session.responses.idea1,'Learner draft must stay unchanged.');
    assert.equal(session.responses.idea2,approvedWorkFields['body'+body+'_idea2']);
    assert.ok(token.startsWith('writing-guided-'));
    assert.equal(session.writingEntry.assignmentId,target.assignmentId);
    assert.equal(session.writingEntry.contentVersion,version);
    const repeated=(await (await post(bridge+'open',{...target,source})).json()).session;
    assert.equal(repeated.version,session.version);
    const {rows:[logged]}=await db.query("SELECT details FROM handout67.activity_event WHERE session_ref=$1 AND kind=$2",
      [session.ref,activity+'_homework_ideas_applied']);
    assert.match(logged.details.requestId,/^[a-f0-9-]{36}$/);
    assert.deepEqual(logged.details.fields,['idea2']);
    assert.equal(logged.details.sourceVersion,4);

    const personal='/sessions/'+session.ref;
    const noBridge=await fetch(base+personal,{headers:{Authorization:'Bearer '+token}});
    assert.equal(noBridge.status,403);
    const withBridge=await fetch(base+personal,{headers:{Authorization:'Bearer '+token,'X-Handout67-Writing-Entry':key}});
    assert.equal(withBridge.status,200);
    assert.equal((await post(bridge+'open',{...target,source},{Authorization:'Bearer '+key,Origin:origin})).status,403);
    assert.equal((await post(bridge+'open',{...target,source:{...source,assignmentId:source.assignmentId.replace('-456-','-789-')}})).status,403);
    assert.equal((await post(bridge+'outline',{...target,studentRef:randomUUID()})).status,404);
    assert.equal((await post(bridge+'outline',{...target,assignmentId:target.assignmentId.replace('-902','-903')})).status,404);
    const other=(await (await post(bridge+'open',{...target,assignmentId:target.assignmentId.replace('-902','-903')})).json()).session;
    assert.notEqual(other.ref,session.ref);
    assert.equal(other.responses.idea2,'');
    if(activity==='lesson9'){
      const old=(await (await post(bridge+'open',{...target,contentVersion:1})).json()).session;
      assert.notEqual(old.ref,session.ref);
    }
    await store.edit(session.ref,draft=>{
      const policy=workflowFor(draft);
      for(const [step,fields] of Object.entries(policy.fields)){
        draft.steps[step].status='passed';
        for(const field of fields)draft.responses[field]||='Approved '+field;
      }
      draft.version++;
    });
    const output=await post(bridge+'outline',target);
    assert.equal(output.status,200);
    const {outline}=await output.json();
    assert.equal(outline.approved,true);
    assert.equal(outline.ref,session.ref);
    assert.deepEqual(outline.writingEntry,session.writingEntry);
  }
  const legacy={assignmentId:'hw-k67-writing-lesson4-900',contentVersion:1,classRef:'IC900'};
  const legacyKey=JSON.stringify(['lesson4',legacy.classRef,studentRef,legacy.assignmentId,legacy.contentVersion]);
  const approved=await store.readIdentity(JSON.stringify(['lesson4',classRef,studentRef,'hw-classroom-writing-lesson4-456-901',1]));
  await store.open(legacyKey,ref=>({...approved,ref,classRef:legacy.classRef,
    writingEntry:{assignmentId:legacy.assignmentId,contentVersion:legacy.contentVersion}}));
  const mapped={activity:'lesson5',classRef,studentRef,assignmentId:'hw-classroom-writing-lesson5-456-910',contentVersion:1};
  const reply=await post(bridge+'open',{...mapped,source:legacy});
  assert.equal(reply.status,201);
  const {session}=await reply.json();
  assert.equal(session.responses.idea2,approvedWorkFields.body2_idea2);
  assert.equal(session.lesson5IdeaSource.assignmentId,legacy.assignmentId);
  assert.equal(session.writingEntry.assignmentId,mapped.assignmentId);
  assert.equal((await post(bridge+'open',{...mapped,source:{...legacy,assignmentId:'hw-classroom-writing-lesson4-456-901'}})).status,403);
  const otherOwner=await post(bridge+'open',{...mapped,studentRef:randomUUID(),source:legacy});
  assert.equal(otherOwner.status,201);
  assert.equal((await otherOwner.json()).session.responses.idea2,'');
});
