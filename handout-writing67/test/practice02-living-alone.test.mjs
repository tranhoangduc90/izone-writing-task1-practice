import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';
import {validateLesson} from '../src/lessons.mjs';
import {livingSheet,LIVING_TOPIC,LIVING_IDEAS,LIVING_OUTLINE,LIVING_POLICY} from '../src/writing-practice02-share.mjs';
import {renderQ51Guided} from '../src/writing-practice01-guided-check.mjs';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const json=async path=>JSON.parse(await read(path));
test('Living Alone uses both questions in the whole guided test matrix and supports a mixed-language sheet',async()=>{
 const rows=await json('./fixtures/practice02-living-alone-guided.json');
 assert.equal(rows.length,12);
 assert.equal(new Set(rows.map(s=>s.id)).size,12);
 for(const {type,n,data} of rows){
  const ideaIndex=data.content?.ideaIndex??0;
  const job={snapshot:{q51GuidedFeedback:true,activity:type==='chain'?LIVING_OUTLINE:LIVING_IDEAS},kind:'grade',bodyIndex:n,ideaIndex,
   section:type==='pair'?'q51_pair':'body'+n+'_'+(type==='chain'?'si'+ideaIndex:'topic')};
  const prompt=renderQ51Guided(job,{topic:LIVING_TOPIC,...data});
  assert.ok(prompt.includes(LIVING_TOPIC));
  assert.doesNotMatch(prompt,/Mathematical skills|communication skills in everyday life/i);
 }
 const sheet='**PHIẾU Ý TƯỞNG CHO BÀI VIẾT** Quan điểm chung: positive THÂN BÀI 1: THÔNG ĐIỆP CHUNG: Lý do Ý 1: Chủ động giờ giấc Ý 2: Earn enough to rent alone THÂN BÀI 2: THÔNG ĐIỆP CHUNG: Hiệu quả Ý 1: Tự lo tiền Ý 2: Tự giải quyết vấn đề';
 assert.equal(livingSheet(sheet.replaceAll(':','\\:'),'positive').body1_idea2,'Earn enough to rent alone');
 assert.equal(livingSheet(sheet,'agree'),null);
 assert.equal(livingSheet(sheet.split('THÂN BÀI 2')[0],'positive'),null);
});
test('Living Alone checks independent bodies and invalidates exactly the drafts and vocabulary that use an edited chain',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 for(const sql of ['001-initial.sql','002-activity-log.sql'])await db.exec(await read('../db/'+sql));
 const store=createStore(db);
 const binding={classRef:'IC123',studentRef:'living-test',assignmentId:'hw-k67-writing-practice02-'+randomUUID(),contentVersion:1};
 const lessons={};
 for(const activity of [LIVING_IDEAS,LIVING_OUTLINE]){
  const d=await json('../lesson-definitions/'+activity+'.json');
  assert.equal(d.topic,LIVING_TOPIC);
  lessons[activity]=validateLesson({...d,classes:[binding.classRef],promptVersion:activity+'-rubric-v1'},activity);
 }
 const service=createService({store,lessons,secret:'fixture-only'.padEnd(40,'x'),q51GuidedClasses:['*'],
  roster:async()=>[{classRef:binding.classRef,students:[{studentRef:binding.studentRef}]}],renderJob:j=>JSON.stringify(j.snapshot)});
 const {session,token}=await service.openPractice01Ideas(binding);
 const ref=session.ref;
 await store.edit(ref,s=>{s.practice={status:'accepted',policy:LIVING_POLICY,id:'qa',fingerprint:'verified-seed',finishedAt:Date.now()-1};});
 const submit=async(r,k,n,section)=>{
  const current=await service.read(r,k);
  const input={bodyIndex:n,section:'body'+n+'_'+section,baseVersion:current.version,requestId:randomUUID()};
  const first=await service.check(r,k,input);assert.equal((await service.check(r,k,input)).jobRef,first.jobRef);
  const [job]=await service.claim();assert.equal(job.jobRef,first.jobRef);
  return job;
 };
 const pass=(job,more={})=>service.complete({...job,result:{resultStatus:'passed',feedback:'Đủ ý, có thể viết tiếp.',...more}});
 const save=(r,k,baseVersion,responses)=>service.save(r,k,{baseVersion,responses,requestId:randomUUID()});
 let current=await save(ref,token,session.version,{stance:'positive',body1_topicSentence:'Muốn tự chủ và đủ điều kiện',
  body1_idea1:'Chủ động giờ giấc',body1_idea2:'Lương đủ thuê nhà riêng',body2_topicSentence:'Được lợi về kỹ năng sống',
  body2_idea1:'Biết lập ngân sách',body2_idea2:'Biết tự giải quyết sự cố'});
 await pass(await submit(ref,token,2,'topic'),{direction:'positive'});
 await pass(await submit(ref,token,1,'topic'),{direction:'reasons'});
 const [old]=await service.claim();assert.equal(old.section,'q51_pair');
 current=await save(ref,token,current.version,{stance:'negative'});
 assert.equal(current.steps.body1_topic.status,'passed');
 assert.notEqual(current.steps.body2_topic.status,'passed');
 assert.equal((await pass(old)).status,'superseded');
 current=await save(ref,token,current.version,{stance:'positive'});
 await pass(await submit(ref,token,2,'topic'),{direction:'positive'});
 const [pair]=await service.claim();assert.equal(pair.section,'q51_pair');await pass(pair);
 current=await service.read(ref,token);assert.equal(current.completed,true);
 const link={...binding,ideasRef:ref,ideasVersion:current.version};
 const {session:o,token:key}=await service.transferPractice01Ideas(link);
 const readOutline=()=>service.read(o.ref,key);
 const set=async fields=>save(o.ref,key,(await readOutline()).version,fields);
 const grade=async(n,step)=>pass(await submit(o.ref,key,n,step));
 for(const n of [2,1]){
  const p='body'+n+'_';
  await set({[p+'topicSentence']:current.responses[p+'topicSentence']});
  await grade(n,'topic');
  for(const i of [1,2]){
   if(i===2)await service.openIdea2(o.ref,key,{bodyIndex:n});
   await set({[p+'a'+i]:'Có tình huống riêng '+n+i,[p+'x'+i]:'Giải thích bằng lời của em '+n+i,[p+'b'+i]:'Kết quả thực tế '+n+i});
   await grade(n,'si'+i);
  }
  const [v]=await service.claim();assert.equal(v.kind,'vocab');
  const groups=Object.fromEntries(['A1','X1','B1','A2','X2','B2'].map(k=>[k,[{phrase:'cover the rent',meaningVi:'đủ tiền thuê nhà'},{phrase:'work irregular shifts',meaningVi:'làm ca không cố định'}]]));
  await service.complete({...v,result:groups});
 }
 const before=await readOutline();
 const snapshot={...link,outlineRef:o.ref,outlineVersion:before.version};
 assert.equal((await service.practice01OutlineSnapshot(snapshot)).ref,o.ref);
 const revise=async field=>service.revise(o.ref,key,{field,value:'Thay đổi cầu nối để giải thích rõ hơn',baseVersion:(await readOutline()).version,
  bodyIndex:2,requestId:randomUUID()});
 const after=await revise('body2_x2');
 assert.equal(after.steps.body2_si2.status,'draft');
 assert.equal(after.steps.body2_si1.status,'passed');
 assert.equal(after.steps.body2_topic.status,'passed');
 assert.deepEqual(after.vocabulary.body1,before.vocabulary.body1);
 assert.equal(after.vocabulary.body2,undefined);
 await assert.rejects(service.practice01OutlineSnapshot(snapshot),{message:'PRACTICE01_OUTLINE_CHANGED'});
 await grade(2,'si2');
 const [rebuild]=await service.claim();assert.equal(rebuild.kind,'vocab');assert.equal(rebuild.bodyIndex,2);
 const stale=await revise('body2_x1');
 assert.equal(stale.steps.body2_si1.status,'draft');
 assert.equal(stale.steps.body2_si2.status,'draft');
 assert.equal(stale.steps.body1_si2.status,'passed');
 assert.equal((await service.complete({...rebuild,result:before.vocabulary.body2.groups})).status,'superseded');
});
