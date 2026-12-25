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

for(const cleared of ['never','old','new'])test(cleared+' A Classroom Fashion source imports once into the paired class and reopens the existing A–X–B draft',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const file of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+file,import.meta.url),'utf8'));
  const store=createStore(db);
  const studentRef=randomUUID();
  const classRef='IC1001', courseId='71234';
  const sourceScope={classRef:'classroom-'+courseId,targetClassRef:classRef,studentRef,
    assignmentId:'hw-classroom-writing-lesson8-'+courseId+'-85678',contentVersion:1};
  const room={classRef,classroomCourseId:courseId,students:[{studentRef}]};
  const other={classRef:'IC1002',classroomCourseId:'71235',students:[{studentRef}]};
  let snapshot={classes:[room,other]}, released=true;
  const activity=(number,options)=>({activity:'lesson'+number,topic:FASHION_TOPIC,promptVersion:'test-fashion',
    classes:[classRef,other.classRef],workflowMode:'whole-chain-v1',...options});
  const options={store,secret:'isolated-fashion-test'.repeat(3),fashionHomeworkImport:true,
    roster:async name=>name==='lesson9'&&released?[room,other]:[],
    lesson9Snapshot:()=>snapshot,
    lessons:{lesson8:activity(8,{outlineOnly:true,handoutMode:'two-bodies-v1',sharePolicy:FASHION_SHARE_POLICY}),
      lesson9:activity(9,{body:1})}};
  const service=createService(options);
  const {classRef:sourceClassRef,assignmentId,contentVersion}=sourceScope;
  const source=(await service.open({activity:'lesson8',classRef:sourceClassRef,studentRef,
    writingEntry:{assignmentId,contentVersion}},undefined,{verifiedClassroomIdeas:true})).session;
  const request={...sourceScope,sourceRef:source.ref,sourceVersion:3,requestId:randomUUID()};
  const transfer=input=>service.transferFashionIdeas(input,{inClass:true});
  assert.equal(await service.offerFashionHandout(sourceScope),false);
  await assert.rejects(service.openFashionHandout(sourceScope),{message:'SESSION_NOT_FOUND'});
  await store.edit(source.ref,draft=>{
    Object.assign(draft.responses,{body1_topicSentence:'Trends satisfy personal and social needs.',
      body1_idea1:'Personal style builds confidence.',body1_idea2:'Trends help people fit in.',
      body2_topicSentence:'Trends encourage waste.',body2_idea1:'Clothing is replaced early.'});
    draft.version=3;
    draft.practice={id:randomUUID(),status:'accepted',policy:FASHION_SHARE_POLICY,stance:'negative',queuedAt:Date.now()};
    for(const key of ['body1_topic','body2_topic']){
      draft.steps[key].status='passed';
      draft.steps[key].history=[{status:'passed',jobRef:randomUUID()}];
    }
    draft.steps.body2_topic.fashionStance='negative';
  });

  assert.equal(await service.offerFashionHandout(sourceScope),true,'a first transfer needs no existing draft');
  const disabled=createService({...options,fashionHomeworkImport:false});
  assert.equal(await disabled.offerFashionHandout(sourceScope),false);
  await assert.rejects(disabled.transferFashionIdeas(request,{inClass:true}),{message:'LESSON9_TRANSFER_UNAVAILABLE',status:404});
  const withoutRoster=createService({...options,lesson9Snapshot:undefined});
  await assert.rejects(withoutRoster.offerFashionHandout(sourceScope),{message:'ROSTER_UNAVAILABLE',status:503});
  await assert.rejects(transfer({...request,targetClassRef:'IC1999'}),{message:'STUDENT_OUT_OF_SCOPE',status:403});
  for(const malformed of [{requestId:'invalid'},{sourceVersion:-1}]){
    await assert.rejects(transfer({...request,...malformed}),{message:'LESSON9_TRANSFER_INVALID',status:422});
  }

  const direct={classRef,studentRef,courseId};
  const key='fixture-only';
  const server=createApi({service,origins:['https://pages.example.test'],internalSecret:'qa-internal',writingEntryKey:key});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const open=async headers=>fetch('http://127.0.0.1:'+server.address().port+'/api/handout67/v1/integrations/homework/lesson9/open-practice',{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(direct)});
  assert.equal((await open({})).status,403);
  const auth={Authorization:'Bearer '+key};
  assert.equal((await open({...auth,Origin:'https://pages.example.test'})).status,403);
  const inspect=headers=>fetch('http://127.0.0.1:'+server.address().port+'/api/handout67/v1/integrations/homework/lesson9/practice-scope',{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(direct)});
  assert.equal((await inspect({})).status,403);
  assert.equal((await inspect({...auth,Origin:'https://pages.example.test'})).status,403);
  assert.equal((await inspect(auth)).status,404);
  assert.equal(await store.readIdentity(JSON.stringify(['lesson9',classRef,studentRef]))??null,null);
  await assert.rejects(service.readFashionPracticeScope(direct),{message:'SESSION_NOT_FOUND',status:404});
  const existing={activity:'lesson9',studentRef,classRef,ref:'fixture'};
  for(const change of [{activity:'lesson8'},{classRef:other.classRef},{studentRef:randomUUID()},{ref:42},{ref:' '}]){
    const wrong=createService({...options,store:{...store,readIdentity:async()=>({...existing,...change})}});
    await assert.rejects(wrong.readFashionPracticeScope(direct),{message:'WRITING_ENTRY_MISMATCH',status:403});
  }
  for(const when of ['before','roster','identity']){
    let revoked=when==='before',reads=0,lookups=0;
    const evolving=createService({...options,
      lesson9Snapshot:()=>revoked?{classes:[]}:snapshot,
      roster:async()=>{lookups++;if(when==='roster')revoked=true;return [room,other];},
      store:{...store,readIdentity:async()=>{reads++;revoked=true;return existing;}}
    });
    await assert.rejects(evolving.readFashionPracticeScope(direct),{message:'STUDENT_OUT_OF_SCOPE',status:403});
    assert.equal(lookups,when==='before'?0:1);
    assert.equal(reads,when==='identity'?1:0);
  }
  const accepted=await open(auth);
  assert.equal(accepted.status,201);
  const viaApi=await accepted.json();
  const beforeScope=await store.readIdentity(JSON.stringify(['lesson9',classRef,studentRef]));
  for(let i=0;i<2;i++){
    const result=await inspect(auth);
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{ok:true,scope:{activity:'lesson9',ref:viaApi.session.ref,classRef,studentRef}});
  }
  assert.deepEqual(await store.readIdentity(JSON.stringify(['lesson9',classRef,studentRef])),beforeScope);
  await assert.rejects(withoutRoster.readFashionPracticeScope(direct),{status:503});
  await assert.rejects(service.readFashionPracticeScope({...direct,courseId:'71235'}),{status:403});
  const practice=await service.openFashionPractice(direct);
  assert.equal(practice.session.ref,viaApi.session.ref);
  const again=await service.openFashionPractice(direct);
  assert.equal(again.session.ref,practice.session.ref);
  assert.equal(again.session.version,practice.session.version);
  assert.equal(again.session.fashionIdeas,undefined);
  assert.match(practice.token,/^writing9-/);
  await assert.rejects(withoutRoster.openFashionPractice(direct),{status:503});
  for(const changes of [{classRef:other.classRef},{courseId:null},{courseId:'71235'},
      {studentRef:randomUUID()},{assignmentId},{classRef:sourceClassRef}]){
    await assert.rejects(service.openFashionPractice({...direct,...changes}),{status:403});
  }
  released=false;
  await assert.rejects(service.openFashionPractice(direct),{status:403});
  released=true;
  const target=(await service.open({activity:'lesson9',classRef,studentRef})).session;
  assert.equal(target.ref,practice.session.ref);
  await store.edit(target.ref,draft=>{
    draft.responses.idea1='Keep this existing idea.';
    draft.fashionIdeaSource={assignmentId,contentVersion:2,classRef:sourceClassRef};
  });
  assert.equal(await service.offerFashionHandout(sourceScope),false,'do not offer to replace a different import');
  await assert.rejects(transfer(request),{message:'WRITING_ENTRY_MISMATCH',status:403});
  await assert.rejects(service.openFashionHandout(sourceScope),{message:'WRITING_ENTRY_MISMATCH',status:403});
  assert.equal((await store.read(target.ref)).responses.idea1,'Keep this existing idea.');
  await store.edit(target.ref,draft=>{delete draft.fashionIdeaSource;});
  for(const input of [
    {...request,targetClassRef:other.classRef}, {...request,studentRef:randomUUID()},
    {...request,classRef:'classroom-71235'}, {...request,contentVersion:2},
  ])await assert.rejects(transfer(input),{status:403});
  await assert.rejects(transfer({...request,sourceRef:randomUUID()}),{message:'WRITING_ENTRY_MISMATCH'});
  await assert.rejects(transfer({...request,sourceVersion:2}),{message:'LESSON9_SOURCE_CHANGED'});
  released=false;
  assert.equal(await service.offerFashionHandout(sourceScope),false);
  await assert.rejects(transfer(request),{status:403});
  released=true;
  snapshot=null;
  await assert.rejects(service.offerFashionHandout(sourceScope),{status:503});
  snapshot={classes:[room,other]};
  if(cleared!=='never'){
    await store.edit(target.ref,draft=>{draft.responses.idea2='Remove me';draft.version++;});
    await store.edit(target.ref,draft=>{draft.responses.idea2='';draft.version++;});
    if(cleared==='old')await db.query("UPDATE handout67.session SET payload=payload-'clearedIdeas' WHERE ref=$1",[target.ref]);
    else await db.query("DELETE FROM handout67.activity_event WHERE session_ref=$1 AND kind='responses_saved'",[target.ref]);
  }
  assert.deepEqual((await transfer(request)).fields,cleared==='never'?['idea2']:[]);
  const first=await service.openFashionHandout(sourceScope);
  assert.deepEqual((await service.openFashionPractice(direct)).session,first.session);
  assert.equal(first.session.ref,target.ref);
  assert.equal(first.session.workflowMode,'whole-chain-v1');
  assert.equal(first.session.responses.idea1,'Keep this existing idea.');
  assert.equal(first.session.responses.idea2,cleared==='never'?'Trends help people fit in.':'');
  assert.deepEqual(first.session.fashionIdeas.classroomSource,{assignmentId:sourceScope.assignmentId,contentVersion:1});
  assert.equal((await transfer({...request,requestId:randomUUID()})).status,'unchanged');
  assert.deepEqual((await service.openFashionHandout(sourceScope)).session,first.session);
  assert.equal((await db.query("SELECT count(*)::int AS total FROM handout67.session WHERE payload->>'activity'='lesson9'")).rows[0].total,1);
  await assert.rejects(service.openFashionHandout({...sourceScope,assignmentId:sourceScope.assignmentId+'0'}),{status:403});
  snapshot={classes:[{...room,students:[]},other]};
  await assert.rejects(service.openFashionPractice(direct),{status:403});
  assert.equal(await service.offerFashionHandout(sourceScope),false);
  await assert.rejects(service.openFashionHandout(sourceScope),{status:403});
  assert.deepEqual((await store.read(target.ref)).responses,first.session.responses);
});
