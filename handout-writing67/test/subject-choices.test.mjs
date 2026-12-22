import test from 'node:test';
import assert from 'node:assert/strict';
import {verifySubjectChats,SUBJECT_TOPIC} from '../src/subject-choices-share.mjs';

const answers=['Cột cuối so với năm đầu','Spanish đi xuống rồi lên, Business đã vượt Spanish','Đa số tăng, IT đứng đầu','Gom theo vị trí ban đầu để thấy đổi hạng','IT và Spanish, tăng nhiều và ít','Ba môn xuất phát thấp, Business vượt Spanish','2010 cho thấy Spanish giảm trước khi tăng'];
const keys=['decoding','changes','overview','grouping','body1','body2','evidence'];
const links={reading:['a'],choices:['b']};
function fixture(){
  const chats={};
  const result={};
  for(const [i,key] of ['a','b'].entries()){
    const messages=[];
    const add=(role,text)=>messages.push({id:String(messages.length),role,text});
    add('user','Writing thực chiến Task 1 · Subject Choices · Đoạn '+(i+1)+' · '+SUBJECT_TOPIC);
    add('assistant','Em nghĩ sao?');
    for(const n of i?[2,3,4,5,6]:[0,1]){
      add('user',answers[n]);
      result[keys[n]]=[{id:(i?'choices:':'reading:')+messages.at(-1).id,quote:answers[n]}];
      add('assistant','Tiếp theo?');
    }
    messages.at(-1).text=i?'THÔNG TIN CHUẨN BỊ CHO HOẠT ĐỘNG TRÊN LỚP':'Xong Đoạn 1 rồi ✅';
    chats[key]={messages};
  }
  return {chats,result,scope:{},read:async url=>chats[url],analyze:async()=>result};
}
test('both chats require actual learner evidence',async()=>{
  const f=fixture();
  assert.equal((await verifySubjectChats(links,f)).status,'accepted');
  f.result.body2=null;
  assert.equal((await verifySubjectChats(links,f)).stage,'body2');
  f.chats.a.messages.length=2;
  assert.equal((await verifySubjectChats(links,f)).stage,'reading');
});
test('duplicate or reversed links cannot stand in for two chats',async()=>{
  assert.equal((await verifySubjectChats({...links,choices:['a']},fixture())).stage,'choices');
  assert.equal((await verifySubjectChats({reading:['b'],choices:['a']},fixture())).stage,'reading');
});
test('assistant, seed, wrong chat or invented evidence are technical failures',async()=>{
  for(const id of ['choices:1','choices:0','reading:2','choices:2']){
    const f=fixture();
    f.result.body1=[{id,quote:'invented'}];
    await assert.rejects(verifySubjectChats(links,f),{code:'SUBJECT_ANALYSIS_UNAVAILABLE'});
  }
});

import {SUBJECT_ACTIVITY,createSubjectWorker,subjectLinks} from '../src/subject-choices-worker.mjs';
import {SUBJECT_POLICY} from '../src/subject-choices-share.mjs';
import {queueLesson4Share} from '../src/writing-lesson4-share.mjs';
const a='https://chatgpt.com/share/11111111-1111-4111-8111-111111111111';
const b='https://chatgpt.com/share/22222222-2222-4222-8222-222222222222';
const pair={reading:[a],choices:[b]};
test('two normalized links must differ and must be ChatGPT shares',()=>{
  assert.throws(()=>subjectLinks({...pair,choices:[a+'?x=123']}),{code:'SHARE_DUPLICATE'});
  assert.throws(()=>subjectLinks({...pair,choices:['https://example.com']}),{code:'SHARE_URL_INVALID'});
});
for(const scenario of ['valid','late','unavailable','missing']){
  test('queue, Share and AI integration: '+scenario,async()=>{
    const f=fixture();
    const session={ref:'session1',activity:SUBJECT_ACTIVITY};
    queueLesson4Share(session,{url:JSON.stringify(subjectLinks(pair)),requestId:'req',policy:SUBJECT_POLICY},1);
    const store={
      async claimLesson4Share(now,activity){
        assert.equal(activity,session.activity);
        Object.assign(session.practice,{status:'processing',leaseToken:'lock1'});
        return structuredClone(session);
      },
      async edit(ref,fn){assert.equal(ref,session.ref);return fn(session);}
    };
    const calls=[];
    const worker=createSubjectWorker({store,readShare:async url=>f.chats[url===a?'a':'b'],
      callAI:async ({operationKey,prompt})=>{
        calls.push(operationKey);
        assert.ok(prompt.includes(answers[0]));
        if(scenario==='late')session.practice={id:'new',status:'queued'};
        if(scenario==='unavailable')return {transportError:true};
        if(scenario==='missing')f.result.overview=null;
        return {outputText:JSON.stringify(f.result)};
      }});
    const id=session.practice.id;
    await worker();
    assert.deepEqual(calls,['handout-writing67:subject-choices-share:'+id]);
    assert.equal(session.practice.status,({late:'queued',valid:'accepted',unavailable:'retry',missing:'rejected'})[scenario]);
    if(scenario==='valid')assert.deepEqual(session.practice.evidence,f.result);
    else assert.equal(session.practice.evidence,undefined);
  });
}


test('both chats reject malformed or blank evidence cannot pass as a student decision',async()=>{
  for(const value of [[],{},[null],[{id:'reading:invalid',quote:' '}]]){
    const f=fixture(); f.result.decoding=value;
    await assert.rejects(verifySubjectChats(links,f),{code:'SUBJECT_ANALYSIS_UNAVAILABLE'});
  }
  for(const value of [null,105,{},['text']]){
    const malformed=fixture();malformed.result.overview[0].quote=value;
    await assert.rejects(verifySubjectChats(links,malformed),{code:'SUBJECT_ANALYSIS_UNAVAILABLE'});
  }
  const f=fixture();f.result.overview[0].quote='';
  await assert.rejects(verifySubjectChats(links,f),{code:'SUBJECT_ANALYSIS_UNAVAILABLE'});
});
test('both chats bind each check to the right answers and chat',async()=>{
  const {basis,applySubjectOutcome}=await import('../src/subject-choices-outcome.mjs');
  const s={received:{id:'1'},responses:{sheet:'A',overview:'B',body1:'C',body2:'D'},checks:{},history:[],version:8};
  for(const stage of ['overview','outline','vocabulary']){
    const p={stage,basis:basis(s,stage)};
    assert.notEqual(p.basis,basis({...s,received:null},stage));
    const retry={status:'needs_review',message:'Cập nhật link'};
    const untouched=structuredClone(s);
    assert.deepEqual(applySubjectOutcome(s,p,retry),retry);
    assert.deepEqual(s,untouched);
    const outcome={check:{passed:true,message:'OK'}};
    for(const key of ['sheet','overview','body1','body2','id']){
      const changed=structuredClone(s);
      (key==='id'?changed.received:changed.responses)[key]+='2';
      const stale=stage!=='overview'||!key.startsWith('body');
      const before=structuredClone(changed);
      assert.equal(applySubjectOutcome(changed,p,outcome).status,stale?'superseded':'accepted');
      if(stale){
        assert.deepEqual(changed,before);
        assert.match(applySubjectOutcome(changed,p,outcome).message,/kiểm tra bản mới/);
      }
    }
    assert.equal(applySubjectOutcome(s,p,outcome).status,'accepted');
    assert.deepEqual(s.checks[stage],{...outcome.check,basis:p.basis});
    assert.equal(s.history.at(-1).section,stage);
    assert.notEqual(p.basis,basis(s,stage==='outline'?'vocabulary':'outline'));
  }
});
test('queue, Share: each stale dimension independently prevents starting AI',async()=>{
  for(const field of ['activity','policy','id','leaseToken','status','removed']){
    const f=fixture();
    const session={ref:'stale',activity:SUBJECT_ACTIVITY};
    queueLesson4Share(session,{url:JSON.stringify(pair),requestId:'req',policy:SUBJECT_POLICY},1);
    Object.assign(session.practice,{status:'processing',leaseToken:'one'});
    const claimed=structuredClone(session);
    if(field==='activity')session.activity='other';
    else if(field==='removed')delete session.practice;
    else session.practice[field]='changed';
    const expected=structuredClone(session);let n=0;
    const worker=createSubjectWorker({store:{claimLesson4Share:async()=>claimed,edit:async(ref,fn)=>fn(session)},
      readShare:async url=>f.chats[url===a?'a':'b'],callAI:async()=>{n++;return {outputText:JSON.stringify(f.result)}}});
    await worker();assert.equal(n,0,field);assert.deepEqual(session,expected,field);
  }
});

import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {createStore} from '../src/store.mjs';
import {createSubjectService} from '../src/subject-choices-service.mjs';
import {createApi} from '../src/http.mjs';

test('private Homework route, PostgreSQL, two chats, edit during grading, confirmed snapshot',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const f of ['001-initial','002-activity-log'])
    await db.exec(await readFile(new URL('../db/'+f+'.sql',import.meta.url),'utf8'));
  const store=createStore(db);
  const f=fixture(),readShare=async url=>f.chats[url===a?'a':'b'];
  const subjectService=createSubjectService({store,readShare});
  const writingEntryKey='w'.repeat(48);
  const api=createApi({service:{},origins:[],writingEntryKey,subjectService});
  await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
  t.after(()=>api.close());
  const url='http://127.0.0.1:'+api.address().port+'/api/handout67/v1/integrations/homework/practice01/subject-choices';
  const binding={classRef:'IC123',studentRef:'learner1',assignmentId:'hw-k67-writing-subject-choices-'+randomUUID(),contentVersion:1};
  const post=(input,key)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({...binding,...input})});
  assert.equal((await post({action:'open'},'bad')).status,403);
  const response=await post({action:'open'},writingEntryKey);
  const opened=await response.json();
  assert.equal(response.status,200,JSON.stringify(opened));
  let s=opened.session;
  const act=async(action,data={})=>{
    const res=await subjectService({...binding,ref:s.ref,version:s.version,requestId:randomUUID(),action,...data});
    if(res.session)s=res.session;
    return res;
  };
  let grade=f.result;
  let during;
  const run=createSubjectWorker({store,readShare,callAI:async()=>{
    if(during)await during();
    return {outputText:JSON.stringify(grade)};
  }});
  await assert.rejects(act('read',{studentRef:'wrong'}),{status:403});
  await act('share',{links:pair});
  await run();await act('read');
  assert.equal(s.practice.status,'accepted');
  assert.equal(s.responses.overview,'');
  const patch={sheet:'IT và Spanish | ba môn còn lại',overview:'IT dẫn đầu; xu hướng tăng, trừ History',body1:'IT lên 620',body2:'History giảm'};
  await act('save',{responses:patch});
  await assert.rejects(act('save',{version:s.version-1,responses:{body1:'stale'}}),{status:409});
  grade={passed:true,field:'overview',message:'Đạt'};
  await act('check',{section:'overview'});
  during=()=>act('save',{responses:{overview:'Bản mới'}});
  await run();await act('read');
  assert.equal(s.practice.status,'superseded');
  assert.equal(s.checks.overview,undefined);
  assert.equal(s.responses.overview,'Bản mới');
  during=null;
  for(const section of ['overview','outline','vocabulary']){
    if(section==='outline')grade.field='body1';
    if(section==='vocabulary')grade={groups:Object.fromEntries(['overview','body1','body2'].map(k=>[k,[{vi:'tăng',en:'rise by',note:'mức tăng'}]]))};
    await act('check',{section});await run();await act('read');
    assert.equal(s.checks[section]?.passed,true,JSON.stringify(s.practice));
  }
  assert.ok(s.canWrite);
  const snap=await act('snapshot');
  assert.deepEqual(snap,await act('snapshot'));
  assert.equal(snap.outline.responses.overview,'Bản mới');
  await act('save',{responses:{body2:''}});
  assert.equal(s.canWrite,false);
  assert.ok(s.checks.overview.passed);
  assert.equal(s.checks.vocabulary,undefined);
  await assert.rejects(act('snapshot'),{status:409});
});
test('A net change and a recovery require different evidence in the outline',async()=>{
  const {checkSubject}=await import('../src/subject-choices-check.mjs');
  let calls=0;
  await checkSubject({practice:{stage:'outline',id:'test'},received:{evidence:{}},history:[],
    responses:{sheet:'IT và Spanish',overview:'IT luôn đứng đầu.',body1:'Spanish tăng nhẹ từ 210 lên 220.',body2:'Fashion và History cùng khởi điểm.'}},
    async({prompt})=>{
      calls++;
      assert.match(prompt,/không hàm ý tăng liên tục/);
      assert.match(prompt,/Chỉ yêu cầu đáy 200 khi chính em mô tả sự phục hồi/);
      return {outputText:JSON.stringify({passed:true,field:'body1',issue:'',message:'Đạt.'})};
    });
  assert.equal(calls,1);
});
