import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {classroomHomeworkDocs,createClassroomHomeworkSource,withClassroomHomeworkFallback} from '../src/reading-listening67/web-classroom-homework-source.js';
import {createClassroomHomework} from '../src/reading-listening67/web-classroom-homework.js';
import {createReading67Homework} from '../src/reading-listening67/web-homework.js';
import {createHomeworkSharedStatusWriter} from '../src/reading-listening67/web-homework-shared-writer.js';
import {locateReading67Homework, planReading67HomeworkWrite} from '../src/reading-listening67/web-homework-docs.js';
import {waitForReading67Cta} from '../src/reading-listening67/web-homework-cta.js';
import {WebGradingError} from '../src/reading-listening67/web-grader.js';
import {createReading67WebRouter} from '../src/reading-listening67/web-routes.js';
import {createListeningHomeworkApp, DOC_CONTRACT} from '../src/listening-homework67/app.js';
import {createReading67WebStore} from '../src/reading-listening67/web-store.js';
import {createAutomaticClassroomCtaScan} from '../test-support/classroom-inventory-fixture.js';
import {createNativeHomeworkCtaAdapter} from '../src/reading-listening67/classroom-cta-native-homework.js';
import {memoryDocs} from '../test-support/reading67-memory-docs.js';

const code = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const metadata = {code, version:'fixture-v3', homeworkLesson: 10};
const ids = {course:'123456789012', subject:'100000000000000000001', other:'100000000000000000002',
  work:'223456789012', next:'323456789012', template:'example-template-only-123', doc:'example-first-copy-123456',
  second:'example-second-copy-12345', submission:'submission-1', newSubmission:'submission-2'};
const sourceVersion = '2026-12-05T02:00:00.000Z';
const studentRef = '11111111-1111-4111-8111-111111111111';
const email = 'learner@example.test';
const staffEmail = 'staff@example.test',staffId='100000000000000000003';

function classroom(docs,mapped=false,{lesson=metadata,contract,allowReadOnlyCopy=false,submittedReopenCourseIds}={}) {
  const settings = {approved:mapped, activeLearner:mapped, authorityStudentRef:studentRef,
    state:'PUBLISHED', active:true, copy:true, shared:false, ambiguous:false, owner:email, time:sourceVersion, submissionHttpStatus:200, submissionState:'CREATED', learnerAccess:true};
  const initial = {classroom_course_id:ids.course, coursework_id:ids.work, source_version:sourceVersion};
  const first = {classroom_course_id:ids.course, coursework_id:ids.work,
    submission_id:ids.submission, doc_id:ids.doc, student_id:ids.subject};
  const second = {...first, coursework_id:ids.next, submission_id:ids.newSubmission, doc_id:ids.second};
  const responses = async url => {
    const p = new URL(url).pathname.split('/');
    const id=p.at(-1);
    if(p.includes('permissions'))return Response.json({permissions:settings.learnerAccess?[{type:'user',role:'reader',emailAddress:email}]:[]});
    if(p.includes('teachers'))return Response.json({courseId:ids.course,userId:staffId,profile:{id:staffId,emailAddress:staffEmail}});
    if (p.includes('files')) return Response.json({
      id, mimeType:'application/vnd.google-apps.document', owners:[{emailAddress:settings.owner}],
    });
    if (p.includes('studentSubmissions')) {
      if(settings.submissionHttpStatus!==200)return Response.json({}, {status:settings.submissionHttpStatus});
      const original = id===ids.submission ? first : second;
      const attachment = settings.shared ? ids.template : original.doc_id;
      return Response.json({id, courseId:ids.course, courseWorkId:original.coursework_id, userId:ids.subject,state:settings.submissionState,
        assignmentSubmission:{attachments:settings.copy ? [{driveFile:{id:attachment}}] : []}});
    }
    if(p.includes('courseWork')) {
      const materialIds = settings.ambiguous ? [ids.template,'another-native-template-123'] : [ids.template];
      return Response.json({id, courseId:ids.course, state:settings.state, workType:'ASSIGNMENT',
        updateTime:settings.time, materials:materialIds.map(id=>({driveFile:{shareMode:'STUDENT_COPY',driveFile:{id}}}))});
    }
    if(p.includes('students')) return Response.json({courseId:ids.course, userId:id,
      profile:{id, name:{fullName:'Học viên thử'}, emailAddress:email}});
    return Response.json({id:ids.course, name:'Lớp ngoài K67', courseState:settings.active?'ACTIVE':'ARCHIVED',ownerId:staffId});
  };
  const authority = {
    async course(courseId) {
      assert.equal(courseId,ids.course);
      return settings.approved ? {state:'mapped',classId:'1370'} : {state:'unmapped'};
    },
    async learner({courseId,googleUserId,email:readerEmail}) {
      assert.equal(googleUserId,ids.subject);
      assert.ok(readerEmail===email || readerEmail===null);
      const selected=await authority.course(courseId);
      if (selected.state==='unmapped') return selected;
      return settings.activeLearner ? {...selected,studentRef:settings.authorityStudentRef,classCode:'CS-TEST'} : {state:'review'};
    },
  };
  const source=createClassroomHomeworkSource({auth:{getAccessToken:async()=> 'fixture'},docs,
    locate:(doc,binding)=>locateReading67Homework(doc,binding,contract),
    metadata:lesson,authority,allowReadOnlyCopy,fetcher:responses,submittedReopenCourseIds,submittedOwnerEmails:[staffEmail]});
  return {source,settings,initial,first,second};
}

const rejected = code => ({code});

test('Classroom source pins the exact personal copy and eligibility to the live assignment', async () => {
  const docs=memoryDocs(code);
  let personalRevision=true;
  const f=classroom({...docs, async read(id,options){
    const document=await docs.read(id);
    if (id===ids.template) assert.equal(options?.publishedOnly,true);
    if (id===ids.template || !personalRevision) delete document.revisionId;
    return document;
  }});
  assert.equal((await f.source.inspectAssignment(f.initial)).templateDocumentId,ids.template);
  personalRevision=false;
  await assert.rejects(f.source.attest(f.first),rejected('DOC_IDENTITY_MISMATCH'));
  personalRevision=true;
  const {target,scope}=await f.source.attest(f.first);
  assert.equal(target.tabId,'child');
  assert.equal(scope.version,metadata.version);

  const sibling = {...metadata, code:'67-reading-green-roofs', version:'other-edition'};
  const otherDocs=memoryDocs(sibling.code);
  const combined={...docs,async read(id){
    const first=await docs.read(id), second=await otherDocs.read(id);
    const content=first.tabs[0].documentTab.body.content;
    const [card]=second.tabs[0].documentTab.body.content;
    for(const row of card.table.tableRows)for(const cell of row.tableCells)
      for(const block of cell.content)for(const run of block.paragraph.elements)run.startIndex+=6000;
    content.push(card);
    return first;
  }};
  const firstCard=classroom(combined);
  const secondCard=classroom(combined,false,{lesson:sibling});
  assert.equal((await firstCard.source.inspectAssignment(f.initial)).code,code);
  assert.equal((await secondCard.source.inspectAssignment(f.initial)).code,sibling.code);
  assert.equal((await firstCard.source.attest(f.first)).scope.version,metadata.version);
  assert.equal((await secondCard.source.attest(f.first)).scope.version,sibling.version);

  assert.equal(scope.ownerId,(await f.source.attest(f.second)).scope.ownerId);
  assert.notEqual(scope.courseId,(await f.source.attest(f.second)).scope.courseId);
  await assert.rejects(f.source.attest({...f.first,student_id:ids.other}),rejected('DOCUMENT_OWNER_MISMATCH'));
  await assert.rejects(f.source.attest({...f.first,doc_id:ids.second}),rejected('DOCUMENT_OWNER_MISMATCH'));
  await assert.rejects(f.source.verify(target,{sub:ids.subject,email:'another@example.test',email_verified:true}),
    rejected('DOCUMENT_OWNER_MISMATCH'));
  f.settings.owner='another@example.test';
  await assert.rejects(f.source.attest(f.first),rejected('DOCUMENT_OWNER_MISMATCH'));
  f.settings.owner=email;
  f.settings.copy=false;
  await assert.rejects(f.source.attest(f.first),rejected('DOCUMENT_OWNER_MISMATCH'));
  f.settings.copy=true;
  assert.equal((await f.source.attest(f.first)).target.documentId,ids.doc);
  f.settings.shared=true;
  await assert.rejects(f.source.attest({...f.first,doc_id:ids.template}),rejected('DOCUMENT_OWNER_MISMATCH'));
  f.settings.shared=false;
  f.settings.ambiguous=true;
  await assert.rejects(f.source.inspectAssignment(f.initial),rejected('DOC_CODE_MISMATCH'));
  f.settings.ambiguous=false;
  f.settings.time='2026-12-05T02:01:00.000Z';
  await assert.rejects(f.source.inspectAssignment(f.initial),rejected('DOC_TARGET_CHANGED'));
  f.settings.time=sourceVersion;
  f.settings.state='DRAFT';
  await assert.rejects(f.source.inspectAssignment(f.initial),rejected('DOC_TARGET_CHANGED'));
  f.settings.state='PUBLISHED';
  f.settings.active=false;
  await assert.rejects(f.source.inspectAssignment(f.initial),rejected('DOC_TARGET_CHANGED'));
  f.settings.active=true;
  f.settings.approved=true;
  await assert.rejects(f.source.attest(f.first),rejected('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW'));
});

const butterflies = {...metadata, code:'67-reading-homework-butterflies-britain-tfng', homeworkLesson:12,
  version:'butterflies-tfng-l12-20261027-v1'};
for (const [product, lesson, mapped] of [
  ['Reading', {...metadata,code:'67-reading-athletes-and-stress'}, true],
  ['Listening', {...metadata,code:'67-listening-origami'}, true],
  ['Butterflies', butterflies, true],
  ['Butterflies', butterflies, false],
  ['Reading', metadata, false],
  ['Reading', metadata, true],
  ['Listening', {...metadata,code:'67-listening-horton-castle'}, false],
  ['Listening', {...metadata,code:'67-listening-horton-castle'}, true],
]) {
  test(product+' native Homework preserves exact Coursework and checks the signed owner, '+lesson.code+', '+(mapped?'with ERP':'without ERP'), async t => {
    const metadata=lesson,code=lesson.code,contract=product==='Listening'?DOC_CONTRACT:undefined;
    const planWrite=(doc,binding,job)=>planReading67HomeworkWrite(doc,binding,job,contract);
    const db=new PGlite();t.after(()=>db.close());
    for(const name of ['web','homework']){
      const sql=await readFile(new URL('../../docs/migrations/2026-10-22-reading67-'+name+'.sql',import.meta.url),'utf8');
      await db.exec(sql);
    }
    await db.exec(await readFile(new URL('../ops/reading-listening67/classroom-homework.sql',import.meta.url),'utf8'));
    const docs=memoryDocs(code,contract),f=classroom(docs,mapped,{lesson,contract,submittedReopenCourseIds:['*']});
    const claims=new Map();
    const native=createClassroomHomework({db,source:f.source,metadata,verifyGoogle:async key=>{
      if(!claims.has(key))throw Error('invalid token');return claims.get(key);
    }});
    const owner={verify:native.verify,resolve:(_scope,target)=>native.verify(target)};
    const homework=createReading67Homework({db,metadata,owner,docs,classroomHomework:native,pageBase:'https://pages.example.test/homework/',planWrite});
    const acknowledge=async event=>{
      const {target,scope}=await native.bindCopy(event,homework.register);
      return waitForReading67Cta({scope,event,tabId:target.tabId,homework,metadata,docs,
        planWrite,waitMs:1500,sleep:()=>homework.once()});
    };
    const api=express();
    const key='fixture-cta-admin-012345678901234567890123456789';
    const teacherChecks=[];
    const teacherIdentity={
      async authorizeTeacher(q,_r,classId){
        teacherChecks.push(classId);
        if(q.headers['x-test-teacher']!=='allowed'||classId!=='1370')throw new WebGradingError('TEACHER_FORBIDDEN',403);
      },
      async roster(classId){
        assert.equal(classId,'1370');
        return [{studentRef:studentRef,name:'Tên học viên ERP thử'}];
      },
    };
    const teacherStore={
      async draft(scope){assert.match(scope.courseId,/^classroom-/);return {revision:1,body:{answers:{}}};},
      async history(){return [];},async archives(){return [];},async firstCompleted(){return null;},
    };
    api.use(createReading67WebRouter({content:{...metadata,title:product+' Homework'},homework,classroomHomework:native,
      identity:teacherIdentity,adminKey:key,registerClassroomCopy:acknowledge,
      authenticate:async()=>({ownerId:'legacy',courseId:'87',name:'Legacy'}),store:teacherStore,grader:{pins:{}}}));
    const client=request(api);
    const post=path=>client.post(path).set('Authorization','Bearer '+key);
    await client.post('/admin/classroom-assignment').send(f.initial).expect(401);
    await post('/admin/classroom-assignment').send({...f.initial,check_only:true}).expect(200)
      .expect(r=>assert.equal(r.body.status,'eligible'));
    const count=async table=>Number((await db.query('SELECT count(*) n FROM reading_listening67.'+table)).rows[0].n);
    assert.equal((await native.registerAssignment({...f.initial,check_only:true})).status,'eligible');
    assert.equal(await count('web_classroom_homework_assignment'),0);
    await native.bindCopy({...f.first,check_only:true},()=>assert.fail('Dry run wrote'));
    assert.equal(await count('web_homework_binding'),0);
    const results=await Promise.all([native.registerAssignment(f.initial),native.registerAssignment(f.initial)]);
    assert.deepEqual(results.map(row=>row.created).sort(),[false,true]);
    await native.registerAssignment({...f.initial,coursework_id:ids.next});
    assert.equal(await count('web_classroom_homework_assignment'),2);
    const bound=await native.bindCopy(f.first,homework.register);
    assert.equal(bound.target.authorityClassId,mapped?'1370':undefined);
    assert.equal(bound.target.authorityStudentRef,mapped?studentRef:undefined);
    assert.equal(await native.entry(ids.doc),null);
    const checkOnly=(patch={})=>native.bindCopy({...f.first,...patch,check_only:true},()=>assert.fail('Inspection wrote'));
    f.settings.owner=staffEmail;
    f.settings.submissionState='TURNED_IN';
    await assert.rejects(checkOnly(),rejected('DOCUMENT_OWNER_MISMATCH'));
    f.settings.owner=email;
    f.settings.submissionState='CREATED';
    const firstBefore=structuredClone(docs.get(ids.doc).chars);
    docs.loseNextAck();
    assert.equal(await homework.once(),true);
    assert.equal(await native.entry(ids.doc),null);
    await db.query('UPDATE reading_listening67.web_homework_job SET available_at=now()');
    assert.equal(await homework.once(),true);
    const receipt=await acknowledge(f.first);
    assert.equal(receipt.status,'verified');
    assert.equal(docs.get(ids.doc).cta.link.url,receipt.entryUrl);
    assert.equal(new URL(receipt.entryUrl).searchParams.get('classroomHomework'),'1');
    assert.equal(new URL(receipt.entryUrl).searchParams.get('contentVersion'),metadata.version);
    assert.deepEqual(docs.get(ids.doc).chars,firstBefore);
    assert.equal(docs.calls.write,1);
    assert.deepEqual(docs.get(ids.doc).ctaEnd,{});
    assert.equal((await acknowledge(f.second)).status,'verified');
    assert.equal(await homework.once(),false);
    assert.equal((await acknowledge(f.first)).status,'verified');
    assert.equal(docs.calls.write,2);
    assert.equal(await count('web_homework_binding'),2);
    assert.equal(await count('web_homework_job'),2);
    const entry=await native.entry(ids.doc);
    assert.deepEqual(entry,{documentId:ids.doc,assignmentCode:code,version:metadata.version,classroomHomework:true,
      ...(mapped?{namePicker:true}:{})});
    const picker='/student/classroom/name-picker';
    const selection={classId:'1370',studentRef};
    if(mapped) {
      const preview=(await client.post(picker).send({documentId:ids.doc}).expect(200)).body;
      const {choice}=preview;
      assert.equal(preview.token,undefined);
      assert.equal(await count('web_classroom_homework_session'),0);
      await client.post(picker).send({documentId:ids.doc,choice:{...selection,studentRef:randomUUID()}}).expect(403);
      assert.deepEqual(choice,{...selection,classCode:'CS-TEST',name:'Học viên thử'});
      await client.post(picker).send({documentId:ids.doc,choice:{...selection,classId:'1371'}}).expect(403);
      assert.equal(await count('web_classroom_homework_session'),0);
      assert.equal(await count('web_draft'),0);
      assert.equal(await count('web_attempt'),0);
      const {token}= (await client.post(picker).send({documentId:ids.doc,choice:selection}).expect(200)).body;
      await client.get('/lesson').set('Authorization','Bearer '+token).set('X-Reading-Homework-Document',ids.doc).expect(200);
      await client.get('/lesson').set('Authorization','Bearer '+token).set('X-Reading-Homework-Document',ids.second).expect(401);
      const oldLink=docs.get(ids.doc).cta.link.url;
      docs.get(ids.doc).cta.link.url='https://example.test/wrong';
      await client.post(picker).send({documentId:ids.doc}).expect(403);
      docs.get(ids.doc).cta.link.url=oldLink;
    } else {
      await client.post(picker).send({documentId:ids.doc}).expect(404);
    }
    const challenge=await client.post('/student/classroom/challenge').send({documentId:ids.doc}).expect(200);
    const proof=challenge.body;
    const simultaneous=await native.challenge(ids.doc);
    assert.notEqual(simultaneous.nonce,proof.nonce);
    claims.set('wrong',{nonce:proof.nonce,sub:ids.other,email,email_verified:true});
    await assert.rejects(native.login(ids.doc,'wrong'),rejected('GOOGLE_IDENTITY_INVALID'));
    claims.set('right-token-fixture',{nonce:proof.nonce,sub:ids.subject,email,email_verified:true});
    const login=(await client.post('/student/classroom/login')
      .send({documentId:ids.doc,credential:'right-token-fixture'}).expect(200)).body;
    assert.equal(login.identity.ownerId,bound.scope.ownerId);
    assert.equal(login.identity.name,'Học viên thử');
    assert.equal(login.identity.erpId,null);
    await assert.rejects(native.login(ids.doc,'right-token-fixture'),rejected('GOOGLE_IDENTITY_INVALID'));
    await client.get('/lesson').set('X-Reading-Homework-Document',ids.doc).expect(401);
    await client.get('/lesson').set('X-Reading-Homework-Document',ids.doc).set('Authorization','Bearer '+login.token)
      .expect(200).expect(r=>assert.equal(r.body.identity.name,'Học viên thử'));
    await client.get('/lesson').set('X-Reading-Homework-Document',ids.second).set('Authorization','Bearer '+login.token).expect(401);
    if(mapped) {
      f.settings.owner=staffEmail;
      f.settings.submissionState='TURNED_IN';
      const beforeCheck=docs.calls.write;
      const verified=await checkOnly();
      assert.deepEqual(verified.target,bound.target);
      assert.deepEqual(verified.scope,bound.scope);
      for (const patch of [{student_id:ids.other},{submission_id:ids.newSubmission},{coursework_id:ids.next}])
        await assert.rejects(checkOnly(patch),rejected('DOCUMENT_OWNER_MISMATCH'));
      f.settings.owner='teacher.other@example.invalid';
      await assert.rejects(checkOnly(),rejected('DOCUMENT_OWNER_MISMATCH'));
      f.settings.owner=staffEmail;
      f.settings.shared=true;
      await assert.rejects(checkOnly(),rejected('DOCUMENT_OWNER_MISMATCH'));
      f.settings.shared=false;
      await client.post(picker).send({documentId:ids.doc,choice:selection}).expect(200);
      const afterTurnIn=await native.challenge(ids.doc);
      claims.set('submitted-token',{nonce:afterTurnIn.nonce,sub:ids.subject,email,email_verified:true});
      const reopened=await native.login(ids.doc,'submitted-token');
      assert.equal(reopened.identity.ownerId,bound.scope.ownerId);
      const session={headers:{authorization:'Bearer '+reopened.token}};
      assert.equal((await native.authenticate(session,ids.doc,{describe:true})).name,'Học viên thử');
      assert.equal((await native.verify(bound.target)).documentId,ids.doc);
      await assert.rejects(native.bindCopy(f.first,()=>assert.fail('Submitted reopening cannot register a new copy')),
        rejected('DOCUMENT_OWNER_MISMATCH'));
      const oldLink=docs.get(ids.doc).cta.link.url;
      docs.get(ids.doc).cta.link.url='https://example.test/other';
      await assert.rejects(checkOnly(),rejected('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED'));
      await assert.rejects(native.verify(bound.target),rejected('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED'));
      docs.get(ids.doc).cta.link.url=oldLink;
      f.settings.learnerAccess=false;
      await assert.rejects(checkOnly(),rejected('CLASSROOM_HOMEWORK_SUBMITTED_LEARNER_ACCESS_MISSING'));
      await assert.rejects(native.verify(bound.target),rejected('CLASSROOM_HOMEWORK_SUBMITTED_LEARNER_ACCESS_MISSING'));
      f.settings.learnerAccess=true;
      f.settings.submissionState='RETURNED';
      await assert.rejects(checkOnly(),rejected('DOCUMENT_OWNER_MISMATCH'));
      f.settings.owner=email;
      assert.equal((await native.verify(bound.target)).documentId,ids.doc);
      assert.deepEqual((await checkOnly()).target,bound.target);
      f.settings.submissionState='TURNED_IN';
      f.settings.owner=staffEmail;
      assert.deepEqual((await checkOnly()).target,bound.target);
      assert.equal(docs.calls.write,beforeCheck);
      f.settings.owner=email;
      f.settings.submissionState='RETURNED';
    }
    const teacherPath='/teacher/work/'+bound.scope.courseId+'/'+bound.scope.ownerId;
    await client.get(teacherPath).expect(403);
    const staff=await client.get(teacherPath).set('x-test-teacher','allowed').expect(mapped?200:403);
    if(mapped){
      assert.deepEqual(teacherChecks,['1370','1370']);
      assert.equal(staff.body.identity.ownerId,bound.scope.ownerId);
      assert.equal(staff.body.identity.name,'Tên học viên ERP thử');
      assert.equal(staff.body.readonly,true);
      await client.get('/teacher/work/'+bound.scope.courseId+'/00000000-0000-4000-8000-000000000000')
        .set('x-test-teacher','allowed').expect(404);
      assert.deepEqual(teacherChecks,['1370','1370']);
      f.settings.authorityStudentRef='different-erp-student';
      await client.get(teacherPath).set('x-test-teacher','allowed').expect(409);
      f.settings.authorityStudentRef=studentRef;
    }
    const req={headers:{authorization:'Bearer '+login.token}};
    assert.equal((await native.authenticate(req,ids.doc)).courseId,bound.scope.courseId);
    assert.equal(await native.authenticate(req,ids.second),null);
    if (mapped) {
      f.settings.authorityStudentRef='different-erp-student';
      await assert.rejects(native.challenge(ids.doc),rejected('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW'));
      await assert.rejects(native.bindCopy({...f.first,check_only:true},()=>assert.fail('Dry run wrote')),rejected('DOC_TARGET_CHANGED'));
      await assert.rejects(native.authenticate(req,ids.doc,{describe:true}),rejected('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW'));
      f.settings.authorityStudentRef=studentRef;
      f.settings.activeLearner=false;
    } else {
      f.settings.approved=true;
    }
    await assert.rejects(native.authenticate(req,ids.doc),rejected('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW'));
    assert.equal(await count('web_homework_binding'),2);
    assert.equal(docs.calls.write,2);
    await native.logout(req);
    assert.equal(await native.authenticate(req,ids.doc),null);
  });
}

test('Listening audio uses the same native Classroom session and exact Docs scope', async () => {
  const recording={id:'fixture-horton-castle',url:'https://audio.example.test/horton.mp3'};
  const lesson={code:'67-listening-horton-castle',version:'fixture-v1',audioId:recording.id,
    items:[{id:'D1',core:'QA',answer:'fixture',units:[{id:'u1'}]}]};
  const token='fixture-classroom-audio-token';
  const classroomHomework={
    async authenticate(q,docId){
      if(q.headers.authorization==='Bearer '+token&&docId===ids.doc)return {ownerId:'qa',classroomHomework:true};
      return null;
    },
    async entry(docId){return [ids.doc,ids.second].includes(docId)?{documentId:docId}:null;},
  };
  const identity={authenticate:async()=>({ownerId:'legacy',courseId:'87'})};
  const {app}=createListeningHomeworkApp({db:{},lesson,identity,homeworkRuntime:{classroomHomework},
    audio:recording,origins:[],studentsOpen:true});
  const client=request(app);
  const route='/api/listening-homework67/audio';
  await client.get(route).expect(200);
  await client.get(route).set('X-Reading-Homework-Document',ids.doc).expect(401);
  await client.get(route).set('Authorization','Bearer '+token)
    .set('X-Reading-Homework-Document',ids.second).expect(401);
  await client.get(route).set('Authorization','Bearer '+token)
    .set('X-Reading-Homework-Document',ids.doc).expect(200).expect(r=>assert.equal(r.body.audio.id,recording.id));
});


for (const listening of [false,true]) {
  test((listening?'Listening':'Reading')+' Classroom uses verified fallback reads and reconciles an uncertain write on its chosen account',async t=>{
    const contract=listening?DOC_CONTRACT:undefined;
    const lesson=listening?{...metadata,code:'67-listening-horton-castle'}:metadata;
    const planWrite=(doc,binding,job)=>planReading67HomeworkWrite(doc,binding,job,contract);
    const docs=memoryDocs(lesson.code,contract);
    const db=new PGlite();t.after(()=>db.close());
    for(const name of ['web','homework'])
      await db.exec(await readFile(new URL('../../docs/migrations/2026-10-22-reading67-'+name+'.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../../docs/migrations/2026-11-20-homework-shared-docs-attempt.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../ops/reading-listening67/classroom-homework.sql',import.meta.url),'utf8'));
    const denied=Object.assign(Error(),{code:'DOC_HTTP_403'});
    const readonly={async read(id){
      const document=await docs.read(id);delete document.revisionId;return document;
    }};
    const first=classroom(readonly,false,{lesson,contract,allowReadOnlyCopy:true});
    const second=classroom(readonly,false,{lesson,contract,allowReadOnlyCopy:true});
    first.settings.submissionHttpStatus=403;
    const logs=[];
    const source=withClassroomHomeworkFallback(first.source,second.source,e=>logs.push(e));
    const classroomDocs=classroomHomeworkDocs({read:async()=>{throw denied;}},readonly);
    const claims=new Map();
    const native=createClassroomHomework({db,source,metadata:lesson,verifyGoogle:async credential=>claims.get(credential)});
    const owner={verify:native.verify,resolve:(_scope,target)=>native.verify(target)};
    let postWriteReadFailed=false, pendingReadFailure=false, primaryReads=0;
    const accounts={
      primary:{role:'primary',ensureIdentity:async()=>{},canEdit:async()=>false,
        read:async()=>{primaryReads++;throw Object.assign(new Error('DOC_HTTP_403'),{status:403,reason:'insufficientFilePermissions'});},
        write:async()=>assert.fail('Primary has no write grant')},
      fallback:{role:'fallback',ensureIdentity:async()=>{},canEdit:async()=>true,
        async read(id){
          if(pendingReadFailure){
            pendingReadFailure=false;postWriteReadFailed=true;
            throw Object.assign(new Error('DOC_TRANSPORT_UNAVAILABLE'),{code:'DOC_TRANSPORT_UNAVAILABLE'});
          }
          return docs.read(id);
        },
        async write(id,patch,count){
          count('write');
          try {await docs.write(id,patch);}
          catch(error){pendingReadFailure=true;throw Object.assign(error,{uncertain:true});}
        }},
    };
    const writer=createHomeworkSharedStatusWriter({db,product:listening?'listening-homework':'reading-homework',accounts,
      withDocumentLock:async(id,write)=>{assert.equal(id,ids.doc);return write();},log:e=>logs.push(e)});
    const homework=createReading67Homework({db,metadata:lesson,owner,
      docs:{read:async()=>assert.fail('Legacy Docs reader used'),write:async()=>assert.fail('Legacy Docs writer used')},
      classroomDocs,classroomHomework:native,selectClassroomWriter:()=>writer,planWrite,pageBase:'https://pages.example.test/homework/'});
    assert.equal((await native.registerAssignment(first.initial)).created,true);
    second.settings.owner='another@example.test';
    await assert.rejects(native.bindCopy(first.first,()=>assert.fail('Wrong owner was registered')),rejected('DOCUMENT_OWNER_MISMATCH'));
    second.settings.owner=email;
    first.settings.submissionHttpStatus=503;
    await assert.rejects(source.attest(first.first),rejected('DOC_TRANSPORT_UNAVAILABLE'));
    first.settings.submissionHttpStatus=403;
    const {scope,target}=await native.bindCopy(first.first,homework.register);
    const prewrite=structuredClone(docs.get(ids.doc).chars);
    docs.get(ids.doc).ctaEnd.underline=true;
    docs.loseNextAck();
    assert.equal(await homework.once(),true);
    assert.equal(postWriteReadFailed,true);
    const pending=(await db.query('SELECT shared_docs_attempt,status FROM reading_listening67.web_homework_job')).rows[0];
    assert.equal(pending.status,'pending');
    assert.equal(pending.shared_docs_attempt.accountRole,'fallback');
    assert.equal(pending.shared_docs_attempt.terminators[0].style.underline,true);
    assert.equal(await native.entry(ids.doc),null);
    await db.query('UPDATE reading_listening67.web_homework_job SET available_at=now()');
    assert.equal(await homework.once(),true);
    assert.equal(primaryReads,1);
    assert.equal(docs.calls.write,1);
    assert.deepEqual(docs.get(ids.doc).chars,prewrite);
    assert.deepEqual(docs.get(ids.doc).ctaEnd,{underline:true});
    const receipt=await waitForReading67Cta({scope,event:first.first,tabId:target.tabId,homework,
      metadata:lesson,docs:classroomDocs,planWrite,waitMs:0});
    assert.equal(receipt.status,'verified');
    const linked=new URL(receipt.entryUrl);
    assert.equal(linked.searchParams.get('assignmentCode'),lesson.code);
    assert.equal(linked.searchParams.get('documentId'),ids.doc);
    const challenge=await native.challenge(ids.doc);
    claims.set('google-fixture',{sub:ids.subject,email,email_verified:true,nonce:challenge.nonce});
    const login=await native.login(ids.doc,'google-fixture');
    assert.equal(login.identity.courseId,scope.courseId);
    assert.equal(await native.authenticate({headers:{authorization:'Bearer '+login.token}},ids.second),null);
    assert.ok(logs.some(row=>row.operation==='verify'&&row.courseWorkId===ids.work));
    assert.equal(await homework.once(),false);
  });
}

test('Classroom Homework read-only mode proves the source and refuses both writes before accessing it',async()=>{
  const target={courseId:'431',courseWorkId:'987',code:'67-reading-pilot',version:'v1',documentId:'fixture-document'};
  const scope={code:target.code,version:target.version,ownerId:'qa',courseId:'classroom-431'};
  const calls=[];
  const service=createClassroomHomework({readOnly:true,metadata:{},db:{
    async query(sql){
      assert.ok(sql.startsWith('SELECT '));
      calls.push('select');
      return {rows:[]};
    },
  },source:{
    async inspectAssignment(){calls.push('assignment');return target;},
    async attest(){calls.push('copy');return {target,scope};},
  }});
  const register=()=>assert.fail('read-only copy must not reserve a binding');
  for(const run of [()=>service.registerAssignment({}),()=>service.bindCopy({},register)]){
    await assert.rejects(run,e=>e.code==='CLASSROOM_HOMEWORK_REGISTRATION_DISABLED'&&e.status===503);
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await service.registerAssignment({check_only:true}),{status:'eligible',created:false,...target});
  assert.deepEqual(await service.bindCopy({check_only:true},register),{target,scope});
  assert.deepEqual(calls,['assignment','select','copy','select','select']);
});

test('Classroom Homework canary allows writes only for the exact course and Coursework',async()=>{
  const target={courseId:'431',courseWorkId:'987',code:'67-reading-pilot',version:'v1',documentId:'fixture-document'};
  const scope={code:target.code,version:target.version,ownerId:'qa',courseId:'classroom-431'};
  const calls=[];
  const source={async inspectAssignment(){calls.push('assignment');return target;},
    async attest(){calls.push('copy');return {target,scope};}};
  let inserted=false;
  const db={async query(sql){
    if(sql.startsWith('INSERT ')){inserted=true;calls.push('insert');return {rows:[{}]};}
    if(sql.startsWith('SELECT content_version'))return {rows:inserted?[{content_version:target.version}]:[]};
    return {rows:[]};
  }};
  assert.throws(()=>createClassroomHomework({writeScopes:[{courseId:431,courseWorkId:'987'}]}),
    /CLASSROOM_HOMEWORK_WRITE_SCOPES_INVALID/);
  const service=createClassroomHomework({db,source,metadata:{},writeScopes:[{courseId:'431',courseWorkId:'987'}]});
  const register=()=>calls.push('bind');
  const matched={classroom_course_id:'431',coursework_id:'987'};
  for(const event of [{...matched,classroom_course_id:'432'},{...matched,coursework_id:'988'}]){
    for(const run of [()=>service.registerAssignment(event),()=>service.bindCopy(event,register)])
      await assert.rejects(run,error=>error.code==='CLASSROOM_HOMEWORK_SCOPE_NOT_ENABLED'&&error.status===403);
  }
  assert.deepEqual(calls,[]);
  const readonly=await service.registerAssignment({...matched,coursework_id:'988',check_only:true});
  assert.equal(readonly.status,'eligible');
  const assignment=await service.registerAssignment(matched);
  assert.equal(assignment.created,true);
  await service.bindCopy(matched,register);
  assert.deepEqual(calls,['assignment','assignment','insert','copy','bind']);
});

for (const ambiguous of [false,true]) {
  test('Shared personal Docs: '+(ambiguous?'only the ambiguous Reading CTA is blocked':'all three CTAs open and reopen their own draft'), async t=>{
    const lessons=[
      {...metadata, route:'/lesson10'},
      {...metadata, code:'67-reading-homework-butterflies-britain-tfng', version:'fixture-reading-v12', route:'/lesson12'},
      {...metadata, code:'67-listening-horton-castle', version:'fixture-listening-v1', contract:DOC_CONTRACT},
    ];
    const cards=lessons.map(lesson=>memoryDocs(lesson.code,lesson.contract));
    const offsets=[0,6000,12000], revisions=new Map(), writes=[];
    const docs={
      async read(id) {
        const document=await cards[0].read(id);
        const content=[];
        for (const [index,card] of cards.entries()) {
          const snapshot=index===0?document:await card.read(id);
          const blocks=structuredClone(snapshot.tabs[0].documentTab.body.content);
          const cell=blocks[0].table.tableRows[0].tableCells[0].content;
          if (ambiguous && index===1 && id===ids.doc) {
            const extra=structuredClone(cell[0]);
            for (const run of cell[0].paragraph.elements) run.startIndex+=50;
            cell.unshift(extra);
          }
          for (const row of blocks[0].table.tableRows)
            for (const cell of row.tableCells)
              for (const block of cell.content)
                for (const run of block.paragraph.elements) run.startIndex+=offsets[index];
          for (const run of blocks[1].paragraph.elements) run.startIndex+=offsets[index];
          content.push(...blocks);
        }
        document.tabs[0].documentTab.body.content=content;
        document.revisionId='shared-'+(revisions.get(id)||1);
        return document;
      },
      async write(id,plan) {
        assert.equal(id,ids.doc);
        assert.equal(plan.revisionId,'shared-'+(revisions.get(id)||1));
        const index=offsets.findLastIndex(offset=>offset<=plan.requests[0].updateTextStyle.range.startIndex);
        const requests=structuredClone(plan.requests);
        for (const {updateTextStyle:{range}} of requests) {
          assert.equal(range.tabId,'child');
          assert.ok(range.startIndex>offsets[index] && range.endIndex<offsets[index]+100);
          range.startIndex-=offsets[index];
          range.endIndex-=offsets[index];
        }
        await cards[index].write(id,{requests,revisionId:'r'+cards[index].get(id).revision});
        revisions.set(id,(revisions.get(id)||1)+1);
        writes.push(lessons[index].code);
      },
    };

    const setupDb=async role=>{
      const db=new PGlite();
      t.after(()=>db.close());
      await db.exec('CREATE ROLE '+role+' NOLOGIN');
      for (const name of ['web','homework'])
        await db.exec(await readFile(new URL('../../docs/migrations/2026-10-22-reading67-'+name+'.sql',import.meta.url),'utf8'));
      // PGlite uses its default database. Alias the database selector so the
      // checked-in Classroom GRANT statements target the native product role.
      const migration=await readFile(new URL('../ops/reading-listening67/classroom-homework.sql',import.meta.url),'utf8');
      const productDb=role==='reading67_materials_app'?'reading67_materials_ic2304':'listening_homework67';
      await db.exec(migration.replace('CASE current_database()', "CASE '"+productDb+"'"));
      // Fixture bootstrap privileges for the preexisting Homework tables.
      await db.exec('GRANT USAGE ON SCHEMA reading_listening67 TO '+role);
      const tables=['web_draft','web_mutation','web_homework_binding','web_homework_job'];
      await db.exec("GRANT SELECT ON reading_listening67.web_attempt, reading_listening67.web_job TO "+role);
      await db.exec('GRANT SELECT, INSERT, UPDATE ON '+tables.map(name=>'reading_listening67.'+name).join(', ')+' TO '+role);
      await db.exec('SET ROLE '+role);
      const {rows:[identity]}=await db.query('SELECT current_user AS role, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname=current_user');
      assert.deepEqual(identity,{role,rolsuper:false,rolcreatedb:false,rolcreaterole:false});
      await assert.rejects(db.exec('DELETE FROM reading_listening67.web_classroom_homework_assignment'),{code:'42501'});
      t.diagnostic(JSON.stringify({productDb,...identity,assignmentDelete:'42501'}));
      return db;
    };
    const readingDb=await setupDb('reading67_materials_app');
    const listeningDb=await setupDb('listening_homework67_app');
    const key='fixture-cta-admin-012345678901234567890123456789';
    const claims=new Map();
    const clients=new Map();
    const before=cards.map(card=>structuredClone(card.get(ids.doc).chars));
    for (const lesson of lessons) {
      const db=lesson.contract?listeningDb:readingDb;
      const {source}=classroom(docs,false,{lesson,contract:lesson.contract});
      const native=createClassroomHomework({db,source,metadata:lesson,verifyGoogle:async token=>claims.get(token)});
      const owner={verify:native.verify,resolve:(_scope,target)=>native.verify(target)};
      const planWrite=(doc,binding,job)=>planReading67HomeworkWrite(doc,binding,job,lesson.contract);
      const homework=createReading67Homework({db,metadata:lesson,owner,docs,classroomHomework:native,planWrite,
        pageBase:'https://pages.example.test/homework/'+lesson.code+'/'});
      const registerClassroomCopy=async event=>{
        const {scope,target}=await native.bindCopy(event,homework.register);
        const receipt=await waitForReading67Cta({scope,event,tabId:target.tabId,homework,metadata:lesson,docs,
          planWrite,waitMs:1500,sleep:()=>homework.once()});
        return {...receipt,version:lesson.version};
      };
      const identity={authenticate:async()=>({ownerId:'fixture-legacy-owner',courseId:'87'})};
      const prefix=lesson.contract?'/api/listening-homework67':'/api/reading-skills67'+lesson.route;
      let app;
      if (lesson.contract) {
        ({app}=createListeningHomeworkApp({db,lesson:{...lesson,items:[{id:'D1',core:'QA',answer:'fixture',units:[{id:'u1'}]}]},
          identity,homeworkRuntime:{classroomHomework:native,homework,adminKey:key,registerClassroomCopy},origins:[],studentsOpen:true}));
      } else {
        const grader={pins:{},inspectWeb:()=>({completeness:{}})};
        const store=createReading67WebStore({db,grader,homework});
        app=express();
        app.use(prefix,createReading67WebRouter({store,grader,content:lesson,identity,authenticate:identity.authenticate,
          homework,classroomHomework:native,adminKey:key,registerClassroomCopy}));
      }
      clients.set(lesson.code,{client:request(app),prefix,db});
    }

    let courseworkReads=0, submissionReads=0;
    const work={id:ids.work,courseId:ids.course,state:'PUBLISHED',workType:'ASSIGNMENT',updateTime:sourceVersion,
      materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:ids.template}}}]};
    const base='courses/'+ids.course+'/courseWork';
    const get=async path=>{
      if(path==='courses')return {courses:[{id:ids.course,name:'Lớp ngoài K67',courseState:'ACTIVE'}]};
      if(path===base){courseworkReads++;return {courseWork:[work]};}
      if(path===base+'/'+ids.work)return work;
      assert.equal(path,base+'/'+ids.work+'/studentSubmissions');
      submissionReads++;
      return {studentSubmissions:[{id:ids.submission,courseId:ids.course,courseWorkId:ids.work,userId:ids.subject,
        assignmentSubmission:{attachments:[{driveFile:{id:ids.doc,alternateLink:'https://docs.google.com/document/d/'+ids.doc+'/edit'}}]}}]};
    };
    const logs=[];
    const adapter=(name,selected)=>createNativeHomeworkCtaAdapter({name,settings:{readOnly:false,
      scopes:[{courseId:ids.course,courseWorkId:ids.work}],
      lessons:selected.map(({code,route})=>({...route&&{route},code,...code===metadata.code&&{templateDocumentId:ids.template}}))},
      async request(path,body,query) {
        const destination=query?clients.get(query.assignmentCode):[...clients.values()].find(({prefix})=>path.startsWith(prefix+'/'));
        const response=await destination.client.post(path).set('Authorization','Bearer '+key).send(body);
        if(response.status!==200)throw Object.assign(Error(response.body.error),{code:response.body.error||'FIXTURE_HTTP_'+response.status});
        return response.body;
      },
    });
    const scan=createAutomaticClassroomCtaScan({get,docs,adapters:[
      adapter('reading_homework',lessons.slice(0,2)),adapter('listening_homework',lessons.slice(2)),
    ],log:row=>logs.push(row)});
    const result=await scan({runId:ambiguous?'fixture-ambiguous':'fixture-clean'});
    const evidence=logs.filter(row=>row.stage==='automatic_classroom_copy')
      .map(({assignmentCode,status,errorCode})=>({assignmentCode,status,errorCode}));
    t.diagnostic(JSON.stringify({result,evidence,writes,courseworkReads,submissionReads}));
    assert.equal(result.status,ambiguous?'partial':'done');
    assert.equal(result.verified,ambiguous?2:3);
    assert.equal(courseworkReads,1);
    assert.equal(submissionReads,1);
    const active=lessons.filter((_,index)=>!ambiguous||index!==1);
    assert.deepEqual(writes,active.map(lesson=>lesson.code));
    assert.deepEqual(cards.map(card=>card.get(ids.doc).chars),before);
    const opened=[];
    for (const [index,lesson] of lessons.entries()) {
      const {client,prefix,db}=clients.get(lesson.code);
      const getEntry=()=>client.get(prefix+'/entry').query({documentId:ids.doc});
      const count=async table=>(await db.query('SELECT count(*)::int AS n FROM reading_listening67.'+table+
        ' WHERE assignment_code=$1 AND content_version=$2',[lesson.code,lesson.version])).rows[0].n;
      assert.equal(await count('web_classroom_homework_assignment'),1);
      if (!active.includes(lesson)) {
        assert.ok(evidence.some(row=>row.assignmentCode===lesson.code&&row.errorCode==='DOC_CTA_PAIR_INVALID'));
        assert.equal(await count('web_homework_binding'),0);
        assert.equal(cards[index].get(ids.doc).cta.link,undefined);
        await getEntry().expect(404);
        continue;
      }
      const link=new URL(cards[index].get(ids.doc).cta.link.url);
      assert.equal(link.pathname,'/homework/'+lesson.code+'/');
      assert.deepEqual(Object.fromEntries(link.searchParams),{server:'1',mode:'student',classroomHomework:'1',
        documentId:ids.doc,assignmentCode:lesson.code,contentVersion:lesson.version});
      const authenticate=async(wrongOwner=false)=>{
        await getEntry().expect(200).expect(({body})=>assert.deepEqual(body.entry,{
          documentId:ids.doc,assignmentCode:lesson.code,version:lesson.version,classroomHomework:true,
        }));
        const data={documentId:link.searchParams.get('documentId')};
        const challenge=await client.post(prefix+'/student/classroom/challenge').send(data).expect(200);
        const credential=randomUUID();
        claims.set(credential,{nonce:challenge.body.nonce,sub:wrongOwner?ids.other:ids.subject,email,email_verified:true});
        return client.post(prefix+'/student/classroom/login').send({...data,credential}).expect(wrongOwner?401:200);
      };
      await authenticate(true);
      const session=(await authenticate()).body;
      const authorize=(req,token=session.token)=>req.set('Authorization','Bearer '+token).set('X-Reading-Homework-Document',ids.doc);
      const lessonView=await authorize(client.get(prefix+'/lesson')).expect(200);
      assert.equal(lessonView.body.content.code,lesson.code);
      assert.equal(lessonView.body.content.version,lesson.version);
      assert.equal(lessonView.body.identity.ownerId,session.identity.ownerId);
      assert.equal((await authorize(client.get(prefix+'/draft')).expect(200)).body.revision,0);
      const draft={answers:{},annotations:[],notes:'Nháp riêng '+lesson.code,flags:[]};
      await authorize(client.put(prefix+'/draft')).send({baseRevision:0,mutationId:randomUUID(),body:draft}).expect(200);
      opened.push({lesson,client,prefix,authorize,authenticate,draft,ownerId:session.identity.ownerId});
    }
    assert.equal(new Set(opened.map(item=>item.ownerId)).size,1);
    for (const item of opened) {
      const {lesson,client,prefix,authorize,authenticate,draft,ownerId}=item;
      const other=opened.find(candidate=>candidate!==item);
      const foreignToken=(await other.authenticate()).body.token;
      await authorize(client.get(prefix+'/draft'),foreignToken).expect(401);
      const reopened=(await authenticate()).body;
      assert.equal(reopened.identity.ownerId,ownerId);
      const restored=await authorize(client.get(prefix+'/draft'),reopened.token).expect(200);
      assert.equal(restored.body.revision,1);
      assert.deepEqual(restored.body.body,draft);
      t.diagnostic(JSON.stringify({assignmentCode:lesson.code,version:lesson.version,documentId:ids.doc,ownerId,
        wrongOwner:401,otherAssignmentSession:401,reopenedRevision:restored.body.revision,notes:restored.body.body.notes}));
    }
  });
}
