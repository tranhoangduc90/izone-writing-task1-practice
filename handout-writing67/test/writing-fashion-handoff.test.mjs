import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createApi} from '../src/http.mjs';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';
import {FASHION_TOPIC,FASHION_SHARE_POLICY} from '../src/writing-fashion-homework.mjs';

for(const count of [2,1])test('Fashion bridge preserves the Handout draft and imports '+count+' effect(s) for one verified learner', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const file of ['001-initial.sql','002-activity-log.sql'])await db.exec(await readFile(new URL('../db/'+file,import.meta.url),'utf8'));
  const classRef='IC9998',studentRef='qa-owner',wrongStudent='qa-other';
  const activity=(number,extra)=>({activity:'lesson'+number,topic:FASHION_TOPIC,classes:[classRef],promptVersion:'test-fashion',workflowMode:'whole-chain-v1',...extra});
  const store=createStore(db);
  let removed, unavailable;
  const service=createService({store,secret:'isolated-fashion-test'.repeat(3),fashionHomeworkImport:true,
    roster:async activity=>{
      if(unavailable)throw Error('ROSTER_UNAVAILABLE');
      return [{classRef,students:activity===removed?[{studentRef:wrongStudent}]:[{studentRef},{studentRef:wrongStudent}]}];
    },
    lessons:{lesson8:activity(8,{outlineOnly:true,handoutMode:'two-bodies-v1',sharePolicy:FASHION_SHARE_POLICY}),lesson9:activity(9,{body:1})}});
  const writingEntryKey='fashion-bridge-test-key';
  const server=createApi({service,origins:['https://pages.example.test'],internalSecret:'qa-test',writingEntryKey});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  async function post(path,body,options={}){
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/handout67/v1`+path,{method:'POST',
      headers:{'Content-Type':'application/json',...(options.unauthenticated?{}:{Authorization:'Bearer '+writingEntryKey}),...(options.origin?{Origin:options.origin}:{})},
      body:JSON.stringify(body)});
    return {status:response.status,payload:await response.json()};
  }
  const sourceScope={classRef,studentRef,assignmentId:'hw-k67-writing-lesson8-9998',contentVersion:1};
  const bridge='/integrations/homework/lesson9/';
  const targetScope={...sourceScope,assignmentId:'hw-k67-writing-lesson9-9998'};
  const legacy=await service.open({activity:'lesson9',classRef,studentRef});
  await store.edit(legacy.session.ref,draft=>{draft.responses.idea1='An existing idea';});
  const opened=(await post('/sessions',{...sourceScope,activity:'lesson8',writingEntry:sourceScope})).payload;
  const {session:source,token}=opened;
  async function poll(etag) {
    const response=await fetch(new URL('/api/handout67/v1/sessions/'+source.ref,'http://127.0.0.1:'+server.address().port), {
      headers:{Authorization:'Bearer '+token,'X-Handout67-Writing-Entry':writingEntryKey,
        ...(etag?{'If-None-Match':etag}:{})},
    });
    return {status:response.status,etag:response.headers.get('ETag'),
      session:response.status===200?(await response.json()).session:null};
  }
  const answers={
    body1_topicSentence:'People follow trends to fit in and because advertising makes trends visible.',
    body1_idea1:'They want to fit in.',body1_idea2:'Advertising makes trends visible.',
    body2_topicSentence:'This trend creates waste and financial pressure.',
    body2_idea1:'People replace clothes too soon.',body2_idea2:count===1?'':'People spend more than they intend.',
  };
  let ready=false;
  async function updateSource(){
    await store.edit(source.ref,draft=>{
      Object.assign(draft.responses,answers);draft.version=3;
      draft.practice={id:randomUUID(),status:'accepted',policy:FASHION_SHARE_POLICY,stance:'negative',queuedAt:Date.now()};
      for(const name of ['body1_topic','body2_topic']){
        const step=draft.steps[name],status=ready?'passed':'draft';
        step.status=status;step.history=[{status,jobRef:randomUUID()}];
        if(name==='body2_topic')step.fashionStance='negative';
      }
    });
  }
  await updateSource();
  const req={...sourceScope,targetAssignmentId:targetScope.assignmentId,targetContentVersion:1,sourceRef:source.ref,sourceVersion:3,requestId:randomUUID()};
  assert.equal((await post(bridge+'transfer',req,{unauthenticated:true})).status,403);
  assert.equal((await post(bridge+'transfer',req,{origin:'https://pages.example.test'})).status,403);
  assert.equal((await post(bridge+'transfer',{...req,studentRef:wrongStudent})).status,403);
  assert.equal(await store.readIdentity(JSON.stringify(['lesson9',classRef,wrongStudent])),undefined);
  assert.equal((await post(bridge+'transfer',req)).status,409);
  ready=true;
  await updateSource();
  const fresh=(await post('/sessions',{...sourceScope,activity:'lesson8',writingEntry:sourceScope})).payload.session;
  const loaded=await poll();
  const expectedProgress=(await post('/integrations/homework/lesson8/progress',sourceScope)).payload.progress;
  assert.equal(loaded.status,200);
  assert.equal(expectedProgress.completed,true);
  assert.equal(fresh.relation,expectedProgress.relation,'opening and progress must agree');
  assert.equal(loaded.session.relation,expectedProgress.relation,'polling and progress must agree');
  assert.equal(loaded.session.completed,true);
  assert.equal(loaded.session.practice.stance,undefined);
  assert.equal((await poll(loaded.etag)).status,304);
  assert.match(loaded.etag,/session-v3:/);
  for(const old of ['v1','v2'])assert.equal((await poll(loaded.etag.replace('session-v3:','session-'+old+':'))).status,200,
    'a tab with the old view ETag must refresh even on the same stored row');
  for(const [chat,body,status,completed] of [
    ['negative','positive','fashion_stance',false],
    ['positive','negative','fashion_stance',false],
    ['positive','positive','passed',true],
    [null,'negative','fashion_stance_unknown',false],
    ['negative',null,'fashion_stance_unknown',false],
  ]){
    await store.edit(source.ref,draft=>{
      draft.practice.stance=chat;
      draft.steps.body2_topic.fashionStance=body;
    });
    const {session}=await poll();
    const {progress}=(await post('/integrations/homework/lesson8/progress',sourceScope)).payload;
    assert.equal(session.relation,status);
    assert.equal(progress.relation,status);
    assert.equal(session.completed,completed);
    assert.equal(progress.completed,completed);
    if(!completed)assert.deepEqual(session.fashionComparison,{chat,body});
  }
  await store.edit(source.ref,draft=>{draft.practice.stance='negative';});

  await store.edit(source.ref,draft=>{draft.steps.body2_topic.fashionStance='positive';});
  const mismatch=(await post('/integrations/homework/lesson8/progress',sourceScope)).payload.progress;
  assert.equal(mismatch?.relation,'fashion_stance');
  assert.equal(mismatch?.completed,false);
  assert.equal((await post(bridge+'transfer',req)).status,409);
  await store.edit(source.ref,draft=>{draft.steps.body2_topic.fashionStance='negative';});
  assert.equal((await post(bridge+'transfer',{...req,sourceVersion:2})).status,409);
  const {targetAssignmentId,targetContentVersion,...handoutRequest}=req;
  assert.equal((await post(bridge+'handout-offer',sourceScope)).payload.available,true);
  assert.equal((await post(bridge+'open-handout',sourceScope)).status,404,'opening alone does not import');
  assert.equal((await post(bridge+'transfer-handout',handoutRequest,{unauthenticated:true})).status,403);
  assert.equal((await post(bridge+'transfer-handout',{...handoutRequest,studentRef:wrongStudent})).status,403);
  const first=await post(bridge+'transfer-handout',handoutRequest),again=await post(bridge+'transfer-handout',handoutRequest);
  assert.equal(first.status,200);
  assert.deepEqual(first.payload.transfer.fields,['idea2']);
  assert.equal(again.payload.transfer.status,'unchanged');
  assert.equal(again.payload.transfer.targetVersion,first.payload.transfer.targetVersion);
  const handout=await post(bridge+'open-handout',sourceScope);
  assert.equal(handout.status,201);
  assert.equal(handout.payload.session.ref,legacy.session.ref);
  const pending={baseVersion:handout.payload.session.version,responses:{idea1:'Updated in class'},requestId:randomUUID()};
  const attempt=()=>service.save(legacy.session.ref,handout.payload.token,pending);
  const before=await store.read(legacy.session.ref);
  const protectedWrites=async expected=>{
    const args=[legacy.session.ref,handout.payload.token];
    const data={requestId:randomUUID(),baseVersion:pending.baseVersion};
    await assert.rejects(service.check(...args,{...data,section:'topic'}),expected);
    await assert.rejects(service.revise(...args,{...data,field:'idea1',value:'New version'}),expected);
    assert.deepEqual(await store.read(legacy.session.ref),before);
  };
  for(removed of ['lesson9','lesson8']){
    await assert.rejects(attempt(),{status:403,message:'LESSON9_ROSTER_REMOVED'});
    await protectedWrites({status:403,message:'LESSON9_ROSTER_REMOVED'});
    assert.deepEqual(await store.read(legacy.session.ref),before);
  }
  removed=null;unavailable=true;
  await assert.rejects(attempt(),{status:503,message:'LESSON9_ROSTER_PENDING'});
  await protectedWrites({status:503,message:'LESSON9_ROSTER_PENDING'});
  assert.deepEqual(await store.read(legacy.session.ref),before);
  unavailable=false;
  const save=await fetch('http://127.0.0.1:'+server.address().port+'/api/handout67/v1/sessions/'+legacy.session.ref+'/responses',{
    method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+handout.payload.token,'X-Handout67-Writing-Entry':writingEntryKey},
    body:JSON.stringify(pending),
  });
  assert.equal(save.status,200);
  assert.equal((await post(bridge+'open-handout',sourceScope)).payload.session.responses.idea1,'Updated in class');
  const original=(await post(bridge+'open-writing',targetScope)).payload.session;
  assert.equal(original.ref,legacy.session.ref);
  assert.equal(original.ideaPolicy.autoOpen,true);
  assert.equal(handout.payload.session.ideaPolicy,undefined);
  await store.edit(original.ref,draft=>{draft.steps.si1.status='passed';draft.steps.topic.status='passed';});
  assert.equal((await post(bridge+'open-writing',targetScope)).payload.session.idea2Open,true);
  assert.equal((await post(bridge+'open-handout',sourceScope)).payload.session.idea2Open,false);
  // Older deployed records may contain the Homework target fields.
  await store.edit(legacy.session.ref,draft=>Object.assign(draft.fashionIdeaSource,{targetAssignmentId,targetContentVersion}));
  const rebound={...targetScope,contentVersion:2};
  const reopened=(await post(bridge+'open-writing',rebound)).payload.session;
  assert.equal(reopened.ref,legacy.session.ref);
  assert.equal(reopened.responses.idea1,'Updated in class');
  assert.equal(reopened.responses.idea2,answers.body1_idea2);
  assert.equal(reopened.fashionIdeas.effects.message,answers.body2_topicSentence);
  await assert.rejects(service.read(legacy.session.ref,legacy.token),{message:'LESSON9_HOMEWORK_AUTH_REQUIRED'});
  const writing=(await post(bridge+'writing-outline',rebound)).payload.outline;
  assert.equal(writing.approved,false);
  assert.equal(writing.ref,reopened.ref);
  assert.deepEqual(writing.fashionIdeas.effects.ideas,[answers.body2_idea1,answers.body2_idea2].filter(Boolean));
  assert.equal((await db.query("select COUNT(*)::int AS count from handout67.activity_event where kind='lesson9_homework_ideas_applied'")).rows[0].count,1);
});
