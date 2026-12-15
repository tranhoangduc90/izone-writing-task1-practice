import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createApi} from '../src/http.mjs';
import {createStore} from '../src/store.mjs';
import {validateLesson} from '../src/lessons.mjs';
import {PRACTICE01_SHARE_POLICY} from '../src/writing-practice01-share.mjs';

test('Q51 isolates body results, rejects stale pair results and transfers one approved draft',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for (const name of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+name,import.meta.url),'utf8'));
  const store=createStore(db);
  const classRef='IC101';
  const studentRef='writing-practice-verifier';
  const assignmentId='hw-k67-writing-practice01-679d9e8f-0794-404d-803b-3bcf44e9eb7e';
  const contentVersion=1;
  const lessons=Object.fromEntries(await Promise.all(['practice01-ideas','practice01-outline'].map(async activity=>{
    const definition=JSON.parse(await readFile(new URL('../lesson-definitions/'+activity+'.json',import.meta.url),'utf8'));
    return [activity,validateLesson({...definition,classes:[classRef],promptVersion:activity+'-rubric-v1'},activity)];
  })));
  const service=createService({store,secret:'q51-lesson-security'.padEnd(40,'x'),lessons,
    roster:async()=>[{classRef,students:[{studentRef}]}],renderJob:job=>JSON.stringify(job.snapshot)});
  const launch={activity:'practice01-ideas',classRef,studentRef,writingEntry:{assignmentId,contentVersion}};
  await assert.rejects(service.open(launch),{message:'WRITING_ENTRY_REQUIRED'});
  const writingEntryKey='q51-handout-bridge'.padEnd(43,'x');
  const origin='https://q51.example.test';
  const server=createApi({service,origins:[origin],internalSecret:'unrelated-private-key',writingEntryKey});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const address='http://127.0.0.1:'+server.address().port+'/api/handout67/v1';
  const bridge='/integrations/homework/practice01/';
  const headers={'Authorization':'Bearer '+writingEntryKey,'Content-Type':'application/json'};
  const post=(route,body,extra=headers)=>fetch(address+route,{method:'POST',headers:extra,body:JSON.stringify(body)});
  const input={classRef,studentRef,assignmentId,contentVersion};
  assert.equal((await post(bridge+'open-ideas',input,{'Content-Type':'application/json'})).status,403);
  assert.equal((await post(bridge+'open-ideas',input,{...headers,Origin:origin})).status,403);
  assert.equal((await post(bridge+'open-ideas',{...input,studentRef:'other'})).status,403);
  assert.equal((await post('/sessions',launch)).status,403);
  const result=await post(bridge+'open-ideas',input);
  assert.equal(result.status,201);
  const {session,token}=await result.json();
  assert.ok(token.startsWith('writing-q51-'));
  const own='/sessions/'+session.ref;
  assert.equal((await fetch(address+own,{headers:{Authorization:'Bearer '+token}})).status,403);
  assert.equal((await fetch(address+own,{headers:{Authorization:'Bearer '+token,Origin:origin,'X-Handout67-Writing-Entry':writingEntryKey}})).status,403);
  assert.equal((await fetch(address+own,{headers:{Authorization:'Bearer '+token,'X-Handout67-Writing-Entry':writingEntryKey}})).status,200);
  const ref=session.ref;
  await store.edit(ref,current=>{current.practice={status:'accepted',policy:PRACTICE01_SHARE_POLICY,id:'fixture',fingerprint:'test-fingerprint',finishedAt:Date.now()-1000};});

  let version=0;
  let request=0;
  const save=async responses=>{
    const updated=await service.save(ref,token,{baseVersion:version,requestId:'save-'+(++request),responses});
    version=updated.version;
    return updated;
  };
  const check=async bodyIndex=>{
    await service.check(ref,token,{baseVersion:version,section:'body'+bodyIndex+'_topic',bodyIndex,requestId:'grade-'+(++request)});
    return (await service.claim())[0];
  };
  const pass=job=>service.complete({...job,result:{resultStatus:'passed',direction:'disagree',feedback:'Checked in Q51 QA.'}});

  await save({stance:'disagree',body1_topicSentence:'Arithmetic matters for exact amounts.',
    body1_idea1:'Compare unit prices',body1_idea2:'Check change'});
  await pass(await check(1));
  let current=await save({body2_topicSentence:'Communication makes agreements possible.',
    body2_idea1:'Discuss budgets',body2_idea2:'Resolve responsibilities'});
  assert.equal(current.steps.body1_topic.status,'passed');

  const checking=await check(2);
  current=await save({body1_idea1:'Compare grocery unit prices'});
  assert.equal(current.steps.body1_topic.status,'revision');
  assert.equal(current.steps.body2_topic.status,'pending','editing body 1 keeps a running body 2 check');
  assert.equal((await pass(checking)).status,'completed');

  await pass(await check(1));
  current=await service.read(ref,token);
  assert.equal(current.steps.body1_topic.status,'passed');
  assert.equal(current.steps.body2_topic.status,'passed');
  const [oldPair]=await service.claim();
  assert.equal(oldPair.section,'q51_pair');
  current=await save({body2_idea1:'Discuss the household budget'});
  assert.equal((await service.complete({...oldPair,result:{resultStatus:'passed',feedback:'Old pair'}})).status,'superseded');
  assert.equal(current.steps.body1_topic.status,'passed','editing body 2 keeps the latest valid body 1 check');
  assert.equal(current.steps.body2_topic.status,'revision');
  const latestBody2=await check(2);
  await service.receive({...latestBody2,outputText:JSON.stringify({
    resultStatus:'passed',direction:'disagree',feedback:'Checked in Q51 QA.',
  })});
  current=await service.read(ref,token);
  assert.equal(current.steps.q51_pair.status,'pending');
  assert.equal(current.completed,false);

  // Recreate a persisted legacy invalidation without deleting the original AI receipt.
  await store.edit(ref,state=>{
    const step=state.steps.body2_topic;
    step.status='revision';delete step.approval;delete step.direction;
  });
  const recover={ref,assignmentId,classRef,
    version,jobRef:latestBody2.jobRef};
  await assert.rejects(service.recoverPractice01PeerApproval({...recover,version:version+1}),{message:'Q51_RECOVERY_EVIDENCE_CHANGED'});
  assert.equal((await service.recoverPractice01PeerApproval(recover)).status,'eligible');
  assert.equal((await store.read(ref)).steps.body2_topic.status,'revision');
  assert.equal((await service.recoverPractice01PeerApproval({...recover,dryRun:false})).status,'recovered');
  assert.equal((await service.recoverPractice01PeerApproval({...recover,dryRun:false})).status,'already_recovered');
  assert.equal((await store.read(ref)).steps.body2_topic.direction,'disagree');
  assert.ok((await store.audit.read(ref)).events.some(row=>row.kind==='q51_peer_approval_recovered'));
  const [pair]=await service.claim();
  assert.equal(pair.section,'q51_pair');
  await service.complete({...pair,result:{resultStatus:'passed',feedback:'Different mechanisms'}});
  current=await service.read(ref,token);
  assert.equal(current.completed,true);
  const binding={classRef,studentRef,assignmentId,contentVersion,ideasRef:ref,ideasVersion:version};
  const opened=await post(bridge+'open-outline',binding);
  assert.equal(opened.status,201);
  const stored=await opened.json();
  assert.equal(stored.session.responses.body1_idea1,'Compare grocery unit prices');
  assert.equal(stored.session.practice01IdeaSource.version,version);
  assert.equal((await service.transferPractice01Ideas(binding)).session.ref,stored.session.ref);
  await assert.rejects(service.transferPractice01Ideas({...binding,studentRef:'other'}),{message:'PRACTICE01_IDEAS_CHANGED'});
  const outline=stored.session;
  const snapshotRequest={...binding,outlineRef:outline.ref,outlineVersion:outline.version};
  await assert.rejects(service.practice01OutlineSnapshot(snapshotRequest),{message:'PRACTICE01_OUTLINE_CHANGED'});
  await store.edit(outline.ref,target=>{
    for (const step of Object.values(target.steps)) step.status='passed';
    for(const key of Object.keys(target.responses))if(!target.responses[key])target.responses[key]='Approved '+key;
    for (const key of ['body1','body2']) target.vocabulary[key]={status:'ready',items:[]};
  });
  const statements=[];
  const outlineService=createService({secret:'q51-lesson-security'.padEnd(40,'x'),lessons,
    store:createStore({query:(sql,args)=>{statements.push({sql,args});return db.query(sql,args);}})});
  const snapshot=await outlineService.practice01OutlineSnapshot(snapshotRequest);
  assert.equal(statements.length,1);
  assert.equal(statements[0].args[0].length,2);
  assert.equal(snapshot.ref,outline.ref);
  assert.equal(snapshot.source.ref,ref);
  assert.equal(snapshot.responses.body1_idea1,'Compare grocery unit prices');
  const nativeSnapshot=await post(bridge+'outline-snapshot',snapshotRequest);
  assert.equal(nativeSnapshot.status,200);
  assert.deepEqual((await nativeSnapshot.json()).outline,snapshot);
  assert.match(snapshot.fingerprint,/^[0-9a-f]{64}$/);
  await assert.rejects(service.practice01OutlineSnapshot({...snapshotRequest,studentRef:'other'}),
    {message:'PRACTICE01_OUTLINE_CHANGED'});
  await save({stance:'balanced'});
  await assert.rejects(service.transferPractice01Ideas(binding),{message:'PRACTICE01_IDEAS_CHANGED'});
  await assert.rejects(service.practice01OutlineSnapshot(snapshotRequest),{message:'PRACTICE01_OUTLINE_CHANGED'});
});
