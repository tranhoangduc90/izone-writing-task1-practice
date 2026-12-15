import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeacher} from '../src/teacher.mjs';
import {createApi} from '../src/http.mjs';
import {fail} from '../src/service.mjs';
import {LESSON6_SHARE_POLICY} from '../src/writing-lesson6.mjs';

test('Lecture directe Lesson 4: authenticated, class and session scoped, read-only',async t=>{
  const ref='b1ec47ec-bda8-444c-9216-97fa60529814',other='a74807c9-9e56-451b-9fe1-fbc1cd603542';
  const fields={body1_topicSentence:'Bản đã sửa',body1_idea1:'Ý A',body2_topicSentence:'Thông điệp B'};
  const session={ref,activity:'lesson4',classRef:'IC2363',studentRef:'test-a',outlineOnly:true,
    writingEntry:{assignmentId:'hw-k67-writing-lesson4-1356',contentVersion:1},practice:{status:'accepted'},
    responses:fields,steps:{
      body1_topic:{status:'revision',history:[{status:'passed',jobRef:'one',snapshot:{...fields,body1_topicSentence:'Bản trước'},feedback:'Phản hồi cũ'}]},
      body2_topic:{status:'passed',history:[{status:'passed',jobRef:'two',snapshot:fields,feedback:'Phản hồi hiện hành'}]}
    }};
  const account={email:'teacher@example.test',subject:'test-sub',classes:[],lessonClasses:{lesson4:['IC2363']}};
  const teacher=createTeacher({store:{read:async id=>id===ref?session:id===other?{...session,activity:'lesson5',ref:other}:null},
    roster:async()=>[{classRef:'IC2363',students:[{studentRef:'test-a',displayName:'Học viên A'}]}],
    registry:()=>({teachers:[account]}),secret:'x'.repeat(32),lessons:{lesson4:{classes:['IC2363']}}});
  const server=createApi({teacher,origins:[],internalSecret:'internal',verifySharedTeacher:async req=>{
    if(req.headers.cookie!=='fixture=teacher')fail('TEACHER_UNAUTHORIZED',401);
    return {email:account.email,emailVerified:true,sub:account.subject};
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root='http://127.0.0.1:'+server.address().port+'/api/handout67/v1/teacher/lesson4-outline/';
  const headers={Cookie:'fixture=teacher'};
  assert.equal((await fetch(root+ref)).status,401);
  assert.equal((await fetch(root+other,{headers})).status,404);
  assert.equal((await fetch(root+'invalid',{headers})).status,404);
  assert.equal((await fetch(root+ref,{headers,method:'POST'})).status,404);
  const response=await fetch(root+ref,{headers});
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual((await response.json()).outline,{ref,classRef:'IC2363',displayName:'Học viên A',passed:1,bodies:[
    {body:1,passed:false,status:'revision',fields:{topicSentence:'Bản đã sửa',idea1:'Ý A',idea2:''},feedback:'',feedbackFromEarlierVersion:true},
    {body:2,passed:true,status:'passed',fields:{topicSentence:'Thông điệp B',idea1:'',idea2:''},feedback:'Phản hồi hiện hành',feedbackFromEarlierVersion:false}
  ]});
  account.lessonClasses={lesson4:['IC9999']};
  assert.equal((await fetch(root+ref,{headers})).status,403);
});

test('Lesson 6 teacher view follows live completion and requires the right lesson, shared login and roster grant',async t=>{
  const ref='08471de0-3958-4282-a767-7327d6f7982f', wrongLesson='b1ec47ec-bda8-444c-9216-97fa60529814';
  const responses={stance:'agree',body1_topicSentence:'Lợi ích',body1_idea1:'Cảnh báo',body2_topicSentence:'Mối nguy',body2_idea1:'Tin sai'};
  const step=(direction,dimensions)=>({status:'passed',direction,dimensions,
    history:[{status:'passed',jobRef:'fixture-check',snapshot:{...responses},feedback:'Đã Check'}]});
  const session={ref,activity:'lesson6',classRef:'IC9006',studentRef:'test-a',outlineOnly:true,handoutMode:'two-bodies-v1',jobs:[],
    writingEntry:{assignmentId:'hw-k67-writing-lesson6-9006',contentVersion:1},practice:{status:'accepted',policy:LESSON6_SHARE_POLICY},
    responses,steps:{body1_topic:step('disagree',['access','rapid']),body2_topic:step('agree',['exchange','uncontrolled'])}};
  const account={email:'teacher@example.test',subject:'test-sub',classes:[],lessonClasses:{lesson6:['IC9006']}};
  const room={classRef:'IC9006',students:[{studentRef:'test-a',displayName:'Học viên mẫu'}]};
  const teacher=createTeacher({store:{read:async id=>id===ref?session:id===wrongLesson?{...session,activity:'lesson4'}:null},
    roster:async()=>[room],registry:()=>({teachers:[account]}),secret:'x'.repeat(32),
    lessons:{lesson6:{classes:['IC9006'],sharePolicy:LESSON6_SHARE_POLICY}}});
  const server=createApi({teacher,origins:[],internalSecret:'internal',verifySharedTeacher:async req=>{
    if(req.headers.cookie!=='fixture=teacher')fail('TEACHER_UNAUTHORIZED',401);
    return {email:account.email,emailVerified:true,sub:account.subject};
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root='http://127.0.0.1:'+server.address().port+'/api/handout67/v1/teacher/';
  const options={headers:{Cookie:'fixture=teacher'}};
  const read=id=>fetch(root+'lesson6-outline/'+id,options);
  const outline=async()=>{const response=await read(ref);assert.equal(response.status,200);return (await response.json()).outline;};
  assert.equal((await fetch(root+'lesson6-outline/'+ref)).status,401);
  assert.equal((await read(wrongLesson)).status,404);
  assert.equal((await fetch(root+'lesson4-outline/'+ref,options)).status,404);
  assert.equal((await fetch(root+'lesson6-outline/'+ref,{...options,method:'POST'})).status,404);
  let shown=await outline();
  assert.deepEqual([shown.ref,shown.activity,shown.classRef,shown.displayName,shown.stance,shown.passed,shown.completed,shown.relation],
    [ref,'lesson6','IC9006','Học viên mẫu','agree',2,true,'passed']);
  assert.equal(shown.bodies[1].feedback,'Đã Check');
  const detailResponse=await fetch(root+'sessions/'+ref,options);
  assert.equal(detailResponse.status,200);
  const detail=(await detailResponse.json()).session;
  assert.equal(detail.relation,shown.relation);
  assert.equal(detail.completed,shown.completed);
  assert.equal(detail.practice,undefined);
  session.steps.body2_topic.dimensions=['exchange'];
  // An old plan that failed overall coverage is not grandfathered. The
  // teacher must see why its second body now also needs a second idea.
  shown=await outline();
  assert.deepEqual([shown.passed,shown.completed,shown.bodies[1].status],[1,false,'revision']);
  session.responses.body2_idea2='Chia sẻ thông tin cá nhân trái phép';
  session.steps.body2_topic=step('agree',['exchange']);
  shown=await outline();
  assert.deepEqual([shown.passed,shown.completed,shown.relation,shown.missingDimensions],[2,false,'coverage',['uncontrolled']]);
  session.responses.body2_idea1='Đã sửa';
  session.steps.body2_topic.status='revision';
  shown=await outline();
  assert.equal(shown.passed,1);
  assert.equal(shown.bodies[1].fields.idea1,'Đã sửa');
  assert.equal(shown.bodies[1].feedback,'');
  assert.equal(shown.bodies[1].feedbackFromEarlierVersion,true);
  session.practice.policy='old-policy';
  assert.equal((await read(ref)).status,404);
  session.practice.policy=LESSON6_SHARE_POLICY;
  account.lessonClasses={lesson6:['IC9007']};
  assert.equal((await read(ref)).status,403);
  account.lessonClasses={lesson6:['IC9006']};
  room.students=[];
  assert.equal((await read(ref)).status,403);
});

test('Shopping Ideas teacher reads an approved Classroom alias only within the matching K67 roster',async ()=>{
  const session={ref:'fixture-ref',activity:'lesson4',outlineOnly:true,classRef:'classroom-12345',studentRef:'student-a',
    writingEntry:{assignmentId:'hw-classroom-writing-lesson4-12345-54321',contentVersion:1},
    practice:{status:'accepted'},responses:{},steps:{
      body1_topic:{status:'passed',history:[{status:'passed',jobRef:'check-one'}]},
      body2_topic:{status:'passed',history:[{status:'passed',jobRef:'check-two'}]},
    }};
  const room={classRef:'IC2376',classroomCourseId:'12345',students:[{studentRef:'student-a',displayName:'Học viên A'}]};
  const account={email:'teacher@example.test',subject:'verified',classes:[],lessonClasses:{lesson4:['IC2376']}};
  const teacher=createTeacher({store:{read:async()=>session},registry:()=>({teachers:[account]}),
    classroomLesson4Roster:()=>[room],secret:'x'.repeat(32)});
  const actor=teacher.fromVerifiedIdentity({email:account.email,sub:account.subject,emailVerified:true});
  const read=()=>teacher.homeworkOutline(actor,session.ref,'lesson4');
  const result=await read();
  assert.deepEqual([result.classRef,result.displayName,result.passed],['IC2376','Học viên A',2]);
  await assert.rejects(teacher.homeworkOutline({...actor,lessonClasses:{lesson4:['IC2363']}},session.ref,'lesson4'),
    {message:'TEACHER_FORBIDDEN'});
  room.classroomCourseId='54321';
  await assert.rejects(read(),{message:'TEACHER_FORBIDDEN'});
  room.classroomCourseId='12345';
  session.writingEntry.assignmentId='hw-classroom-writing-lesson4-23456-54321';
  await assert.rejects(read(),{message:'TEACHER_FORBIDDEN'});
  session.writingEntry.assignmentId='hw-classroom-writing-lesson4-12345-54321';
  room.students=[];
  await assert.rejects(read(),{message:'TEACHER_FORBIDDEN'});
});

test('Lesson 6 resolves a verified Classroom alias and keeps class and student authorization',async ()=>{
  const ref='12345678-1234-4123-8123-123456789abc';
  const session={ref,activity:'lesson6',classRef:'classroom-12345',studentRef:'student-a',
    outlineOnly:true,handoutMode:'two-bodies-v1',jobs:[],
    writingEntry:{assignmentId:'hw-classroom-writing-lesson6-12345-54321',contentVersion:1},
    practice:{status:'accepted',policy:LESSON6_SHARE_POLICY},
    responses:{stance:'agree',body1_topicSentence:'Ý một',body2_topicSentence:'Ý hai'},
    steps:{body1_topic:{status:'passed',direction:'disagree',dimensions:['access','rapid'],
      history:[{status:'passed',jobRef:'one'}]},
    body2_topic:{status:'passed',direction:'agree',dimensions:['exchange','uncontrolled'],
      history:[{status:'passed',jobRef:'two'}]}}};
  const room={classRef:'IC2314',classroomCourseId:'12345',students:[{studentRef:'student-a',displayName:'Học viên A'}]};
  const account={email:'teacher@example.test',subject:'subject-a',classes:[],lessonClasses:{lesson6:['IC2314']}};
  const teacher=createTeacher({store:{read:async()=>session},registry:()=>({teachers:[account]}),
    classroomLesson6Roster:()=>[room],secret:'x'.repeat(32),lessons:{lesson6:{sharePolicy:LESSON6_SHARE_POLICY}}});
  const actor=teacher.fromVerifiedIdentity({email:account.email,sub:account.subject,emailVerified:true});
  const read=()=>teacher.homeworkOutline(actor,ref,'lesson6');
  const current=await read();
  assert.deepEqual([current.classRef,current.displayName,current.passed,current.completed],['IC2314','Học viên A',2,true]);
  await assert.rejects(teacher.homeworkOutline({...actor,lessonClasses:{lesson6:['IC2340']}},ref,'lesson6'),
    {message:'TEACHER_FORBIDDEN'});
  session.writingEntry.assignmentId='hw-classroom-writing-lesson6-23456-54321';
  await assert.rejects(read(),{message:'SESSION_NOT_FOUND'});
  session.writingEntry.assignmentId='hw-classroom-writing-lesson6-12345-54321';
  room.classroomCourseId='54321';
  await assert.rejects(read(),{message:'TEACHER_FORBIDDEN'});
  room.classroomCourseId='12345';
  room.students=[];
  await assert.rejects(read(),{message:'TEACHER_FORBIDDEN'});
});

test('Fashion link checks the enrolled learner and separates a matching viewpoint from a mismatch',async ()=>{
  const {FASHION_SHARE_POLICY}=await import('../src/writing-fashion-homework.mjs');
  const session={ref:'12345678-1234-4123-8123-123456789abc',activity:'lesson8',classRef:'classroom-12345',studentRef:'student-a',
    outlineOnly:true,handoutMode:'two-bodies-v1',jobs:[],
    writingEntry:{assignmentId:'hw-classroom-writing-lesson8-12345-54321',contentVersion:1},
    practice:{status:'accepted',policy:FASHION_SHARE_POLICY,stance:'positive'},
    responses:{body1_idea1:'Ý A',body2_topicSentence:'Tác động tích cực'},
    steps:{body1_topic:{status:'passed',history:[{status:'passed',jobRef:'one'}]},
      body2_topic:{status:'passed',fashionStance:'positive',history:[{status:'passed',jobRef:'two'}]}}};
  const room={classRef:'IC2340',classroomCourseId:'12345',students:[{studentRef:'student-a',displayName:'Học viên A'}]};
  const account={email:'teacher@example.test',subject:'subject-a',classes:[],lessonClasses:{lesson8:['IC2340']}};
  const teacher=createTeacher({store:{read:async()=>session},registry:()=>({teachers:[account]}),
    classroomLesson8Roster:()=>[room],secret:'x'.repeat(32),lessons:{lesson8:{sharePolicy:FASHION_SHARE_POLICY}}});
  const actor=teacher.fromVerifiedIdentity({email:account.email,sub:account.subject,emailVerified:true});
  const current=()=>teacher.homeworkOutline(actor,session.ref,'lesson8');
  const shown=await current();
  assert.deepEqual([shown.activity,shown.classRef,shown.passed,shown.completed,shown.stance],['lesson8','IC2340',2,true,'positive']);
  session.steps.body2_topic.fashionStance='negative';
  const mismatch=await current();
  assert.deepEqual([mismatch.passed,mismatch.completed,mismatch.relation],[2,false,'fashion_stance']);
  await assert.rejects(teacher.homeworkOutline({...actor,lessonClasses:{lesson8:['IC2363']}},session.ref,'lesson8'),
    {message:'TEACHER_FORBIDDEN'});
  session.practice.status='rejected';
  await assert.rejects(current(),{message:'SESSION_NOT_FOUND'});
});
