import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';
import {LEGACY_LESSON5} from '../src/lessons.mjs';
import {LESSON4_SHARE_POLICY} from '../src/writing-lesson4-share.mjs';

test('Classroom homework transfers only to the paired Handout class and keeps existing work', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for(const file of ['001-initial.sql','002-activity-log.sql'])
    await db.exec(await readFile(new URL('../db/'+file,import.meta.url),'utf8'));
  const store=createStore(db);
  const studentRef=randomUUID();
  const room={classRef:'IC9999',classroomCourseId:'81234',students:[{studentRef,displayName:'Fixture learner'}]};
  const source={classRef:'classroom-81234',studentRef,assignmentId:'hw-classroom-writing-lesson4-81234-82456',
    contentVersion:1,targetClassRef:room.classRef};
  const service=createService({store,roster:async()=>[room],lesson5HomeworkImport:true,
    lesson5Snapshot:()=>({classes:[room]}),
    secret:'fixture-secret'.repeat(3),renderJob:()=>'Fixture prompt',
    lessons:{lesson4:{activity:'lesson4',outlineOnly:true,handoutMode:'two-bodies-v1',workflowMode:'whole-chain-v1',
      sharePolicy:LESSON4_SHARE_POLICY,promptVersion:'lesson4-rubric-v1'},
    lesson5:{...LEGACY_LESSON5,classes:[room.classRef]}}});
  const {session:original}=await service.open({activity:'lesson4',classRef:source.classRef,studentRef,
    writingEntry:{assignmentId:source.assignmentId,contentVersion:source.contentVersion}},undefined,{verifiedClassroomIdeas:true});
  assert.equal(await service.offerClassroomLesson5(source),false);
  await store.edit(original.ref,s=>{
    s.practice={id:randomUUID(),status:'accepted',policy:LESSON4_SHARE_POLICY};
    s.responses.body2_idea1='Ý thứ nhất từ Lesson 4';
    s.responses.body2_idea2='Ý thứ hai từ Lesson 4';
    for(const key of ['body1_topic','body2_topic']){
      s.steps[key].status='passed';
      s.steps[key].history.push({status:'passed',jobRef:randomUUID(),snapshot:{...s.responses}});
    }
    s.version++;
  });
  const saved=await store.read(original.ref);
  assert.equal(await service.offerClassroomLesson5(source),true);
  assert.equal(await service.offerClassroomLesson5({...source,targetClassRef:'IC9998'}),false);
  assert.equal(await service.offerClassroomLesson5({...source,studentRef:randomUUID()}),false);
  assert.equal(await service.offerClassroomLesson5({...source,assignmentId:'hw-classroom-writing-lesson4-81234-84321'}),false);
  await assert.rejects(service.openClassroomLesson5(source),/SESSION_NOT_FOUND/);
  const {session:preexisting}=await service.open({activity:'lesson5',classRef:room.classRef,studentRef},undefined,{verifiedLesson5:true});
  await store.edit(preexisting.ref,s=>{s.responses.idea1='Ý học viên đã nhập';s.version++;});
  const transfer={...source,sourceRef:original.ref,sourceVersion:saved.version,requestId:randomUUID()};
  await assert.rejects(service.transferClassroomLesson5({...transfer,sourceVersion:0}),/LESSON5_SOURCE_CHANGED/);
  await assert.rejects(service.transferClassroomLesson5({...transfer,sourceRef:randomUUID()}),/WRITING_ENTRY_MISMATCH/);
  await service.transferClassroomLesson5(transfer);
  const {session:handout,token}=await service.openClassroomLesson5(source);
  assert.ok(token.startsWith('writing-guided-'));
  assert.equal(handout.ref,preexisting.ref);
  assert.equal(handout.responses.idea1,'Ý học viên đã nhập');
  assert.equal(handout.responses.idea2,'Ý thứ hai từ Lesson 4');
  assert.equal(handout.steps.topic.status,'draft');
  const retry=await service.transferClassroomLesson5(transfer);
  assert.equal(retry.targetVersion,handout.version);
  assert.deepEqual(await store.read(original.ref),saved);
  room.students=[];
  await assert.rejects(service.openClassroomLesson5(source),/STUDENT_OUT_OF_SCOPE/);
});
