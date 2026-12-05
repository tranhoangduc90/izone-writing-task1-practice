import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { createPracticeCtaInventoryAdapter } from '../src/reading-listening67/classroom-cta-native-practice.js';
import { createClassroomReleaseObservation } from '../src/reading-listening67/classroom-cta-release-observation.js';
import { createPracticeVerifier } from '../src/reading-listening67/classroom-practice-verifier.js';
import { createAutomaticClassroomCtaScan } from '../src/reading-listening67/classroom-cta-automatic.js';

const codes={
  reading_practice:'67-practice-reading_c19_t4_p2_deep_sea_mining',
  listening_practice:'67-practice-listening_c20_t3_p4_inclusive_design',
};
const courseId='892026875384',courseWorkId='894050000001',googleUserId='1100000000000000001';
const templateId='fixture-practice-template-100',docId='fixture-practice-personal-100';
const sourceVersion='2026-12-05T12:01:00Z',submissionId='fixture-submission-PRACTICE';
const coursePath='courses/'+courseId+'/courseWork', workPath=coursePath+'/'+courseWorkId;
const release='2026-12-05T12:24:32.000Z';
const person={courseId,userId:googleUserId,profile:{id:googleUserId,emailAddress:'learner@example.test'}};
const className='DEV outside K67';

function doc(id,definitions=codes) {
  let offset=1;
  const lines=text=>text.split('\n').map(value=>{
    const content=value+'\n',startIndex=offset;offset+=content.length;
    return {paragraph:{elements:[{startIndex,endIndex:offset,textRun:{content}}]}};
  });
  function table(label,code,status){
    return {table:{tableRows:[label+'\n'+code,status,'Visible fixture text'].map(text=>({tableCells:[{content:lines(text)}]}))}};
  }
  const content=[];
  if(definitions.reading_practice)content.push(table('NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING',definitions.reading_practice,'TÌNH TRẠNG NỘP BÀI READING'));
  if(definitions.listening_practice)content.push(table('NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING',definitions.listening_practice,'TÌNH TRẠNG NỘP BÀI THỰC CHIẾN'));
  return {documentId:id,revisionId:'fixture-revision',tabs:[{tabProperties:{tabId:'t.0'},documentTab:{body:{content}}}]};
}

function fixture(releaseObservations){
  const template=doc(templateId);
  delete template.revisionId;
  const state={person:{...person},work:{courseId,id:courseWorkId,state:'PUBLISHED',workType:'ASSIGNMENT',title:'Any title',
    scheduledTime:'2026-12-05T19:24:32+07:00',updateTime:sourceVersion,assigneeMode:'INDIVIDUAL_STUDENTS',
    individualStudentsOptions:{studentIds:[googleUserId]},materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:templateId}}}]},
    copy:{courseId,courseWorkId,id:submissionId,userId:googleUserId,assignmentSubmission:{
      attachments:[{driveFile:{id:docId,alternateLink:'https://docs.google.com/document/d/'+docId+'/edit'}}],
    }},hasCopy:true,fileOwner:'learner@example.test',docs:new Map([[templateId,template],[docId,doc(docId)]])};
  const get=async (path,params)=>{
    if(path==='courses')return {courses:[{id:courseId,name:className,courseState:'ACTIVE'}]};
    if(path===coursePath)return {courseWork:state.work.state===params.courseWorkStates?[state.work]:[]};
    if(path===workPath)return state.work;
    if(path===workPath+'/studentSubmissions')return {studentSubmissions:state.hasCopy?[state.copy]:[]};
    if(path===workPath+'/studentSubmissions/'+submissionId)return state.copy;
    if(path==='courses/'+courseId+'/students/'+googleUserId)return state.person;
    assert.fail('Unexpected source read');
  };
  const docs={read:async id=>state.docs.get(id)??null,
    file:async id=>({id,mimeType:'application/vnd.google-apps.document',owners:[{emailAddress:state.fileOwner}]})};
  const requests=[];
  const adapters=Object.entries(codes).map(([name,code])=>createPracticeCtaInventoryAdapter({name,docs,releaseObservations,
    request:async(path,input)=>{
      assert.equal(input.code,code);
      assert.equal(path,'/api/admin/classroom-practice/assignment');
      assert.equal(input.checkOnly,true);
      requests.push({name,input});
      return {...input,ok:true,status:'eligible',created:false,version:name+'-approved-v1',digest:'a'.repeat(64)};
    },
  }));
  const logs=[];
  return {state,get,docs,requests,adapters,logs, scan:createAutomaticClassroomCtaScan({get,docs,adapters,classroomSchedules:releaseObservations,log:event=>logs.push(event)})};
}

test('Scheduled practice inventory reads both native editions and the personal Docs from the selected teacher account',async()=>{
  const f=fixture();
  f.state.work.state='DRAFT';
  assert.equal((await f.scan({runId:'draft'})).assignments,0);
  f.state.work.state='PUBLISHED';
  const [personalFile]=f.state.copy.assignmentSubmission.attachments;
  f.state.copy.assignmentSubmission.attachments=[];
  const waiting=await f.scan({runId:'published-before-copy'});
  assert.equal(waiting.eligible,undefined);
  assert.equal(waiting.waitingForDocs,2);
  assert.equal(f.requests.length,2);
  assert.equal(f.requests.every(row=>row.input.classroomReleaseAt===release),true);
  assert.ok(f.logs.filter(row=>row.stage==='automatic_classroom_assignment'&&row.runId==='published-before-copy')
    .every(row=>row.submissions===1&&row.waitingForDocs===1&&row.attemptedCopies===0));
  f.state.copy.assignmentSubmission.attachments=[
    {driveFile:{id:templateId,alternateLink:'https://docs.google.com/document/d/'+templateId+'/edit'}},
  ];
  const sharedTemplate=await f.scan({runId:'shared-template-only'});
  assert.equal(sharedTemplate.eligible,undefined);
  assert.equal(sharedTemplate.waitingForDocs,0);
  assert.equal(sharedTemplate.attachedTemplateOnly,2);
  f.state.copy.assignmentSubmission.attachments=[personalFile];
  const actual=await f.scan({runId:'published-copy'});
  assert.equal(actual.status,'done');
  assert.equal(actual.eligible,2);
  assert.equal(actual.waitingForDocs,0);
  assert.equal(actual.attachedTemplateOnly,0);
  assert.equal(actual.verified,0);
  assert.equal(actual.created,0);
  assert.deepEqual(f.logs.filter(row=>row.stage==='automatic_classroom_copy'&&row.runId==='published-copy').map(row=>row.product),
    ['reading_practice','listening_practice']);
});

test('Practice checks the real owner and rejects two matching personal copies',async()=>{
  const f=fixture();
  f.state.fileOwner='unrelated@example.test';
  assert.equal((await f.scan({runId:'wrong-owner'})).status,'partial');
  assert.equal(f.logs.filter(row=>row.errorCode==='CTA_PRACTICE_COPY_OWNER_CHANGED').length,2);
  f.state.fileOwner=person.profile.emailAddress;
  const another='alternative-practice-copy-200';
  f.state.docs.set(another,doc(another));
  f.state.copy.assignmentSubmission.attachments.push({driveFile:{id:another,alternateLink:'https://docs.google.com/document/d/'+another+'/edit'}});
  assert.equal((await f.scan({runId:'ambiguous-copy'})).status,'partial');
  assert.ok(f.logs.some(row=>row.errorCode==='CTA_PRACTICE_COPY_AMBIGUOUS'));
});

test('Practice stops if the published release changes between the assignment and personal-copy checks',async()=>{
  const f=fixture();
  const scope={courseId,courseWorkId,assignmentCode:codes.reading_practice,templateDocumentId:templateId,
    sourceVersion,course:{classroomName:className},readClassroom:f.get};
  const reading=f.adapters[0];
  const registered=await reading.registerAssignment(scope);
  const input={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
    submission_id:submissionId,student_id:googleUserId};
  f.state.work.scheduledTime='2026-12-05T20:24:32+07:00';
  await assert.rejects(reading.inspectCopy(input,scope.assignmentCode,registered,{readClassroom:f.get}),
    {code:'CTA_PRACTICE_SOURCE_CHANGED'});
  f.state.work.scheduledTime='invalid timestamp';
  await assert.rejects(reading.registerAssignment(scope),{code:'CTA_PRACTICE_CLASSROOM_RELEASE_INVALID'});
});

test('Practice verifies both read-only Docs through the selected Classroom account',async()=>{
  const f=fixture();
  const personal=f.state.docs.get(docId);
  delete personal.revisionId;
  const calls=[];
  const accessDenied=code=>Object.assign(Error(code),{code});
  const primaryDocs={
    read:async id=>{calls.push(['primary','read',id]);throw accessDenied('CTA_TEMPLATE_HTTP_403');},
    file:async id=>{calls.push(['primary','file',id]);throw accessDenied('CTA_TEMPLATE_HTTP_403');},
  };
  const alternateDocs={
    read:async id=>{calls.push(['alternate','read',id]);return f.docs.read(id);},
    file:async id=>{calls.push(['alternate','file',id]);return f.docs.file(id);},
  };
  const readAlternate=async (path,params)=>{
    if(path==='courses/'+courseId)return {id:courseId,courseState:'ACTIVE'};
    if(path==='courses/'+courseId+'/teachers/me')return {courseId,userId:'10111111111111'};
    const row=await f.get(path,params);
    return path.endsWith('/students/'+googleUserId)
      ?{...row,profile:{...row.profile,name:{fullName:'QA learner'}}}:row;
  };
  const key='practice-fixture-key'.repeat(2);
  const entryUrl='https://example.test/practice/';
  for(const [index,[name,code]] of Object.entries(codes).entries()){
    const cta=personal.tabs[0].documentTab.body.content[index].table.tableRows[0].tableCells[0].content[0];
    cta.paragraph.elements[0].textRun.textStyle={link:{url:entryUrl}};
    const request=async path=>assert.fail('Unexpected registry call: '+path);
    const authorizeSource=async()=>({state:'unmapped'});
    const adapter=createPracticeCtaInventoryAdapter({name,docs:primaryDocs,fallbackDocs:alternateDocs,request,authorizeSource});
    const proof=await adapter.inspectCopy({doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId},code,{templateDocumentId:templateId,version:'fixture-v1'},
      {readClassroom:readAlternate,accountIndex:1});
    assert.equal(proof.revisionId,null);
    const verify=createPracticeVerifier({products:{[name]:{key,adapter}},
      readers:[async()=>{throw accessDenied('CTA_CLASSROOM_GET_404');},readAlternate]});
    const target={documentId:docId,templateDocumentId:templateId,courseId,courseWorkId,submissionId,
      googleUserId,code,tabId:'t.0',entryUrl};
    const check=()=>{
      const payload=JSON.stringify({target,account:{sub:googleUserId,email:person.profile.emailAddress}});
      const incoming=Object.assign(Readable.from([Buffer.from(payload)]),{method:'POST',headers:{authorization:'Bearer '+key}});
      return verify(incoming,(status,body)=>({status,body}),name);
    };
    assert.deepEqual(await check(),{status:200,body:{ok:true,name:'QA learner'}});
    assert.equal(calls.some(([role])=>role==='primary'),false);
    f.state.fileOwner='different@example.test';
    assert.deepEqual(await check(),{status:403,body:{ok:false,error:'CTA_PRACTICE_COPY_OWNER_CHANGED'}});
    assert.equal(calls.some(([role])=>role==='primary'),false);
    f.state.fileOwner=person.profile.emailAddress;

    const writableDocs={...alternateDocs,write:async()=>assert.fail('Write without revision')};
    const writer=createPracticeCtaInventoryAdapter({name,docs:writableDocs,request,authorizeSource,
      readOnly:false,writeAllScopes:true,pageBase:'https://example.test/'+name.replace('_','-')+'/',
      lockDocument:async(id,fn)=>{assert.equal(id,docId);return fn();}});
    await assert.rejects(writer.registerCopy({doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId},code,{templateDocumentId:templateId},
      {readClassroom:readAlternate}),{code:'DOC_WRITE_UNAVAILABLE'});
  }
});

test('Observed draft schedule survives publication and stops at changed scope or conflicting snapshots',async()=>{
  const pool=new PGlite();
  try{
    await pool.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api;');
    await pool.exec(await readFile(new URL('../../docs/migrations/2026-12-05-cta-classroom-release-observation.sql',import.meta.url),'utf8'));
    const observed=createClassroomReleaseObservation({pool});
    const f=fixture(observed);
    f.state.work.state='DRAFT';
    assert.equal((await f.scan({runId:'draft-with-release'})).assignments,0);
    assert.equal(f.requests.length,0);

    f.state.work.state='PUBLISHED';
    f.state.work.updateTime='2026-12-05T12:26:00.000Z';
    delete f.state.work.scheduledTime;
    const result=await f.scan({runId:'published-without-field'});
    assert.equal(result.eligible,2);
    assert.equal(result.created,0);
    assert.equal(f.requests.every(row=>row.input.classroomReleaseAt===release),true);

    const sameWork={courseId,courseWorkId,sourceVersion:f.state.work.updateTime,templateIds:[templateId]};
    const readAgain=createClassroomReleaseObservation({pool});
    assert.equal(await readAgain.lookup(sameWork),release);
    assert.equal(await readAgain.lookup({...sameWork,sourceVersion}),null);
    assert.equal(await readAgain.lookup({...sameWork,templateIds:[docId]}),null);
    assert.equal(await readAgain.lookup({...sameWork,courseWorkId:'894050000002'}),null);

    await assert.rejects(observed.capture({...sameWork,sourceVersion,scheduledAt:null}),
      {code:'CTA_PRACTICE_DRAFT_RELEASE_CONFLICT'});
    assert.equal(await readAgain.lookup(sameWork),null);

    await observed.capture({...sameWork,scheduledAt:null});
    await observed.capture({...sameWork,sourceVersion,scheduledAt:release});
    assert.equal(await readAgain.lookup(sameWork),null);
  }finally{
    await pool.close();
  }
});
