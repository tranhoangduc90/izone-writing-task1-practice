import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createApi} from '../src/http.mjs';
import {createStore} from '../src/store.mjs';
import {validateLesson} from '../src/lessons.mjs';
import {PRACTICE01_SHARE_POLICY} from '../src/writing-practice01-share.mjs';

test('Q51 accepts Vietnamese notes, blocks missing X at the right cell and transfers vocabulary',async t=>{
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
    roster:async()=>[{classRef,students:[{studentRef}]}],q51GuidedClasses:[classRef],renderJob:job=>JSON.stringify(job.snapshot)});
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

  await save({stance:'disagree',body1_topicSentence:'Toán hữu ích khi tính số tiền chính xác.',
    body1_idea1:'Compare unit prices',body1_idea2:'Check change'});
  await pass(await check(1));
  let current=await save({body2_topicSentence:'Giao tiếp cần hơn khi phối hợp với nhau.',
    body2_idea1:'Discuss budgets',body2_idea2:'Resolve responsibilities'});
  assert.equal(current.steps.body1_topic.status,'passed');

  const checking=await check(2);
  current=await save({body1_idea1:'So giá theo đơn vị'});
  assert.equal(current.steps.body1_topic.status,'revision');
  assert.equal(current.steps.body2_topic.status,'pending','editing body 1 keeps a running body 2 check');
  assert.equal((await pass(checking)).status,'completed');

  await pass(await check(1));
  current=await service.read(ref,token);
  assert.equal(current.steps.body1_topic.status,'passed');
  assert.equal(current.steps.body2_topic.status,'passed');
  const [oldPair]=await service.claim();
  assert.equal(oldPair.section,'q51_pair');
  current=await save({body2_idea1:'Trao đổi ngân sách gia đình'});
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

  const [pair]=await service.claim();
  assert.equal(pair.section,'q51_pair');
  await service.complete({...pair,result:{resultStatus:'needs_revision',feedback:'Ý 1 Thân 2 trùng với Thân 1. Em chọn đóng góp nào khác?',reasonCode:'duplicate_idea',focusField:'body2_idea1'}});
  current=await service.read(ref,token);
  assert.equal(current.completed,false);
  assert.equal(current.steps.q51_pair.history.at(-1).focusField,'body2_idea1');
  assert.equal(current.steps.body1_topic.status,'passed');
  await save({body2_idea1:'Trao đổi giờ rảnh để hẹn lịch họp'});
  await pass(await check(2));
  const [reconciled]=await service.claim();
  assert.equal(reconciled.section,'q51_pair');
  await service.complete({...reconciled,result:{resultStatus:'passed',feedback:'Hai thân có đóng góp khác nhau.'}});
  current=await service.read(ref,token);
  assert.equal(current.completed,true);
  const binding={classRef,studentRef,assignmentId,contentVersion,ideasRef:ref,ideasVersion:version};
  const opened=await post(bridge+'open-outline',binding);
  assert.equal(opened.status,201);
  const stored=await opened.json();
  assert.equal(stored.session.responses.body1_idea1,'So giá theo đơn vị');
  assert.equal(stored.session.practice01IdeaSource.version,version);
  assert.equal((await service.transferPractice01Ideas(binding)).session.ref,stored.session.ref);
  await assert.rejects(service.transferPractice01Ideas({...binding,studentRef:'other'}),{message:'PRACTICE01_IDEAS_CHANGED'});
  const outline=stored.session;
  let outlineVersion=outline.version;
  const topicMessage='Giao tiếp quan trọng hơn trong các việc cần phối hợp với người khác.';
  const fields={};
  for(const n of [1,2]) Object.assign(fields,{
    ['body'+n+'_topicSentence']:topicMessage,
    ['body'+n+'_a1']:'Hẹn giờ họp nhóm',
    ['body'+n+'_x1']:'Hỏi giờ rảnh rồi tìm khoảng trùng nhau',
    ['body'+n+'_b1']:'Cả nhóm có mặt',
    ['body'+n+'_a2']:'Hai người hiểu khác nhau về trách nhiệm',
    ['body'+n+'_x2']:'Hỏi lại và phân chia đầu việc',
    ['body'+n+'_b2']:'Bớt bỏ sót hoặc làm trùng việc',
  });
  const saveOutline=async responses=>{
    const state=await service.save(outline.ref,stored.token,{baseVersion:outlineVersion,requestId:'save-'+(++request),responses});
    outlineVersion=state.version;
    return state;
  };
  assert.equal(outline.q51GuidedFeedback,true);
  // Outline opens each chain only after the previous stage. Store test input as the
  // learner reaches that stage so the same locking contract is exercised.
  const claimOutline=async (bodyIndex,section)=>{
    const body={baseVersion:outlineVersion,section:'body'+bodyIndex+'_'+section,bodyIndex,requestId:'check-'+(++request)};
    const sent=await service.check(outline.ref,stored.token,body);
    const repeated=await service.check(outline.ref,stored.token,body);
    assert.equal(sent.jobRef,repeated.jobRef);
    const [job]=await service.claim();
    assert.equal(job.jobRef,sent.jobRef);
    assert.match(job.promptVersion,/guided-v2$/);
    return job;
  };
  for(const n of [1,2]){
    const pref='body'+n+'_';
    await saveOutline({[pref+'topicSentence']:fields[pref+'topicSentence']});
    await service.complete({...await claimOutline(n,'topic'),result:{resultStatus:'passed',feedback:'Đủ ý.',suggestion:'Có thể gợi rõ phạm vi khi viết.'}});
    const [a,x,b]=['a1','x1','b1'].map(key=>pref+key);
    if(n===1){
      await saveOutline({[a]:fields[a],[x]:'…',[b]:fields[b]});
      await assert.rejects(service.check(outline.ref,stored.token,{baseVersion:outlineVersion,section:pref+'si1',bodyIndex:n,requestId:'empty-'+(++request)}),{message:'EMPTY_RESPONSE'});
      assert.deepEqual(await service.claim(),[]);
      await saveOutline({[a]:fields[a],[x]:'Để hẹn được lịch',[b]:fields[b]});
      const check=await claimOutline(n,'si1');
      await assert.rejects(service.complete({...check,result:{resultStatus:'needs_revision',feedback:'Hỏi em làm gì.',reasonCode:'missing_link',focusField:b}}),{message:'RESULT_INVALID'});
      await assert.rejects(service.complete({...check,result:{resultStatus:'needs_revision',feedback:'Hỏi em làm gì.',reasonCode:'missing_link',focusField:[x,b]}}),{message:'RESULT_INVALID'});
      await service.receive({...check,outputText:JSON.stringify({resultStatus:'needs_revision',feedback:'Nhóm làm gì để tìm được giờ chung?',reasonCode:'missing_link',focusField:[x]})});
      const state=await service.read(outline.ref,stored.token);
      assert.equal(state.steps[pref+'si1'].history.at(-1).focusField,x);
      assert.equal(state.steps[pref+'si2'].status,'draft');
    }
    await saveOutline({[a]:fields[a],[x]:fields[x],[b]:fields[b]});
    await service.complete({...await claimOutline(n,'si1'),result:{resultStatus:'passed',feedback:'Đủ ý.'}});
    await service.openIdea2(outline.ref,stored.token,{bodyIndex:n});
    await saveOutline(Object.fromEntries(['a2','x2','b2'].map(key=>[pref+key,fields[pref+key]])));
    await service.complete({...await claimOutline(n,'si2'),result:{resultStatus:'passed',feedback:'Đủ ý.'}});
    let [vocab]=await service.claim();
    assert.equal(vocab.kind,'vocab');
    if(n===1){
      for(let retry=0;retry<3;retry++){
        await service.complete({...vocab,error:'TECHNICAL_FAILURE',errorCode:'AI_TIMEOUT'});
        if(retry<2)[vocab]=await service.claim();
      }
      const state=await service.read(outline.ref,stored.token);
      assert.equal(state.vocabulary.body1.status,'failed');
      assert.equal(state.steps.body1_si1.status,'passed');
      assert.equal(state.steps.body1_si2.status,'passed');
      const body={baseVersion:outlineVersion,section:'vocabulary',bodyIndex:n,requestId:'retry-vocab-'+(++request)};
      const first=await service.check(outline.ref,stored.token,body);
      assert.equal((await service.check(outline.ref,stored.token,body)).jobRef,first.jobRef);
      [vocab]=await service.claim();
      assert.equal(vocab.jobRef,first.jobRef);
    }
    const groups=Object.fromEntries(['A1','X1','B1','A2','X2','B2'].map(key=>[key,[
      {phrase:'coordinate schedules',meaningVi:'phối hợp lịch'},
      {phrase:'confirm availability',meaningVi:'xác nhận giờ rảnh'},
    ]]));
    await service.complete({...vocab,result:groups});
  }
  const snapshot=await service.practice01OutlineSnapshot({...binding,outlineRef:outline.ref,outlineVersion});
  assert.equal(snapshot.responses.body1_x1,fields.body1_x1);
  assert.equal(snapshot.responses.body2_topicSentence,topicMessage);
  assert.deepEqual(snapshot.vocabulary.body2.groups.X1.map(value=>value.phrase),['coordinate schedules','confirm availability']);
  if(process.env.Q51_GUIDED_FIXTURE_OUTPUT)await writeFile(process.env.Q51_GUIDED_FIXTURE_OUTPUT,JSON.stringify(snapshot));
});
