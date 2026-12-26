import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { createPracticeCtaInventoryAdapter } from '../src/reading-listening67/classroom-cta-native-practice.js';
import { createClassroomReleaseObservation } from '../src/reading-listening67/classroom-cta-release-observation.js';
import { createGoogleDocsAccount, docsAccountEmails } from '../src/google-docs-write/google.js';
import { createPracticeWriter } from '../src/reading-listening67/classroom-practice-writer.js';
import { locateReading67Homework } from '../src/reading-listening67/web-homework-docs.js';
import { practiceBoundaryDigest } from '../src/reading-listening67/classroom-practice-boundary.js';
import { createPracticeVerifier } from '../src/reading-listening67/classroom-practice-verifier.js';
import { createAutomaticClassroomCtaScan } from '../test-support/classroom-inventory-fixture.js';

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

function fixture(releaseObservations,clock){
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
  return {state,get,docs,requests,adapters,logs, scan:createAutomaticClassroomCtaScan({get,docs,adapters,classroomSchedules:releaseObservations,clock,log:event=>logs.push(event)})};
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

test('Existing practice link is inspected without reserving a new copy',async()=>{
  for(const [position,[name,code]] of Object.entries(codes).entries()){
    const f=fixture();
    const doc=f.state.docs.get(docId);
    const item=doc.tabs[0].documentTab.body.content[position].table.tableRows[0].tableCells[0].content[0];
    const existing='https://example.test/classroom-confirmation/#00000000-0000-4000-8000-000000000001';
    const bindingId='00000000-0000-4000-8000-000000000002';
    const pageBase='https://example.test/'+name.replace('_','-')+'/';
    const entryUrl=pageBase+'?lesson='+code+'#classroom='+bindingId;
    const calls=[];
    let reserved=0;
    const putLink=url=>{item.paragraph.elements[0].textRun.textStyle={
      link:{url},foregroundColor:{color:{rgbColor:{red:1,green:1,blue:1}}},underline:false,
    };};
    const adapter=createPracticeCtaInventoryAdapter({
      name,readOnly:false,writeAllScopes:true,pageBase,lockDocument:async(_id,action)=>action(),
      authorizeSource:async()=>({state:'unmapped'}),
      docs:{...f.docs,write:async()=>assert.fail('Existing CTA must not be written')},
      async request(path,input){
        assert.equal(path,'/api/admin/classroom-practice/copy');
        calls.push(input);
        if(!input.checkOnly)reserved++;
        if(input.checkOnly&&input.observedUrl!==entryUrl)
          throw Object.assign(Error('No verified copy matches this link'),{code:'CLASSROOM_PRACTICE_COPY_UNRESERVED'});
        return {...input,ok:true,status:input.checkOnly?'verified':'reserved',created:!input.checkOnly,bindingId,entryUrl};
      },
    });
    const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId};
    const register=()=>adapter.registerCopy(event,code,{templateDocumentId:templateId,version:'v1'},{readClassroom:f.get});
    const confirmation=existing.replace('https://example.test/','https://tranhoangduc90.github.io/izone-ai-team-pages/');
    putLink(confirmation);
    let checks=0;
    const personal=createPracticeCtaInventoryAdapter({name,readOnly:false,writeAllScopes:true,pageBase,
      lockDocument:async(_,fn)=>fn(),authorizeSource:async()=>({state:'unmapped'}),
      docs:{...f.docs,write:async()=>assert.fail('No write')},request:async()=>assert.fail('No reservation'),
      async inspectConfirmation(evt,marker,assignment,url){
        assert.equal(evt,event);assert.equal(marker,code);assert.equal(url,confirmation);
        checks++;return {status:'verified',documentId:docId,assignmentCode:code,version:assignment.version,
          confirmationState:'awaiting_student',readbackOnly:true};
      }});
    for(const route of ['readVerifiedCopy','registerCopy']){
      const proof=await personal[route](event,code,{templateDocumentId:templateId,version:'v1'},{readClassroom:f.get});
      assert.equal(proof.confirmationState,'awaiting_student');
    }
    assert.equal(checks,2);
    putLink(existing);
    await assert.rejects(register);
    assert.equal(reserved,0,'A foreign link must not create a reservation');
    assert.equal(calls.at(-1).checkOnly,true);
    assert.equal(calls.at(-1).observedUrl,existing);
    const verify=()=>adapter.readVerifiedCopy(event,code,{templateDocumentId:templateId,version:'v1'},{readClassroom:f.get});
    await assert.rejects(verify);
    putLink(entryUrl);
    assert.equal((await verify()).status,'verified');
    assert.equal(calls.at(-1).checkOnly,true);
    assert.equal((await register()).status,'verified');
    assert.equal(reserved,0);
    assert.equal(calls.at(-1).observedUrl,entryUrl);
  }
});

test('Practice holds a second CTA during lost Google ACK and reads back through the selected writer after restart',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api;'+
    'GRANT USAGE ON SCHEMA reading_listening67 TO reading_listening67_api;');
  const migration=await readFile(new URL('../../docs/migrations/2026-12-06-cta-classroom-practice-attempt.sql',import.meta.url),'utf8');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec('SET ROLE reading_listening67_api;');
  const f=fixture();
  const document=f.state.docs.get(docId);
  const buttonRanges=Object.entries(codes).flatMap(([product,code])=>locateReading67Homework(document,
    {document_id:docId,tab_id:'t.0',code},product==='listening_practice'?
      {cta:'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING',status:'TÌNH TRẠNG NỘP BÀI THỰC CHIẾN'}:{}).cta.fragments);
  const outsideBefore=practiceBoundaryDigest(document,'t.0',buttonRanges);
  const calls=[],writes=[];
  let readsFail=false,lostAck=true,locked=false,failCleanup=false,changeOwnerOnWriterRead=false;
  const pool={async query(sql,params){
    if(failCleanup&&sql.startsWith('DELETE')){
      failCleanup=false;
      throw Object.assign(Error('Connection reset after the product receipt committed'),{code:'FIXTURE_DB_DISCONNECTED'});
    }
    return db.query(sql,params);
  }};
  const accounts=Object.fromEntries(['primary','fallback'].map(role=>[role,createGoogleDocsAccount({
    role,getToken:async()=>role,publishedOnly:true,fetcher:async(url,options)=>{
      assert.equal(options.headers.authorization,'Bearer '+role);
      calls.push([role,options.method,url]);
      if(url.includes('/drive/v3/about'))return Response.json({user:{emailAddress:docsAccountEmails[role]}});
      if(role==='primary')return Response.json({error:{status:'NOT_FOUND'}},{status:404});
      assert.equal(url.startsWith('https://docs.googleapis.com/v1/documents/'+docId),true);
      if(options.method==='GET'){
        assert.match(url,/includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS$/);
        if(readsFail)return Response.json({error:{status:'UNAVAILABLE'}},{status:503});
        if(changeOwnerOnWriterRead){
          changeOwnerOnWriterRead=false;
          f.state.fileOwner='another-fixture-owner@example.test';
        }
        return Response.json(document);
      }
      assert.match(url,/:batchUpdate$/);
      const body=JSON.parse(options.body);
      assert.equal(body.writeControl.requiredRevisionId,document.revisionId);
      const active=(await db.query('SELECT product,attempt FROM reading_listening67.cta_classroom_practice_attempt')).rows;
      assert.equal(active.length,1);
      assert.equal(active[0].attempt.accountRole,role);
      assert.equal(active[0].attempt.revisionId,document.revisionId);
      assert.equal(locked,true);
      writes.push(active[0].product);
      for(const {updateTextStyle:change} of body.requests){
        assert.equal(change.range.tabId,'t.0');
        const {startIndex:start,endIndex:end}=change.range;
        const nodes=document.tabs[0].documentTab.body.content.flatMap(node=>
          node.table.tableRows.flatMap(row=>row.tableCells).flatMap(cell=>cell.content));
        const paragraph=nodes.find(node=>node.paragraph.elements.some(run=>run.startIndex<=start&&run.endIndex>=end)).paragraph;
        paragraph.elements=paragraph.elements.flatMap(run=>{
          if(run.startIndex>start||run.endIndex<end)return [run];
          const bounds=[...new Set([run.startIndex,start,end,run.endIndex])];
          return bounds.slice(1).map((to,i)=>{
            const from=bounds[i],style={...run.textRun.textStyle};
            if(from===start&&to===end){
              for(const field of change.fields.split(',')){
                if(Object.hasOwn(change.textStyle,field))style[field]=change.textStyle[field];
                else delete style[field];
              }
            }
            return {startIndex:from,endIndex:to,textRun:{content:run.textRun.content.slice(from-run.startIndex,to-run.startIndex),
              ...(Object.keys(style).length?{textStyle:style}:{})}};
          });
        });
      }
      document.revisionId='google-revision-'+writes.length;
      if(lostAck){
        lostAck=false;
        readsFail=true;
        throw Error('Google committed the CTA before the response was lost');
      }
      return Response.json({documentId:docId});
    },
  })]));
  const registries=new Map(),base='https://example.test/';
  const adapters=writer=>Object.entries(codes).map(([name,code],i)=>{
    const bindingId='00000000-0000-0000-0000-00000000000'+(i+1);
    const pageBase=base+name.replace('_','-')+'/';
    const entryUrl=pageBase+'?lesson='+code+'#classroom='+bindingId;
    const request=async(path,input)=>{
      assert.equal(path,'/api/admin/classroom-practice/copy');
      assert.equal(locked,true);
      for(const [field,value] of Object.entries({code,documentId:docId,tabId:'t.0',courseId,courseWorkId,submissionId,
        googleUserId,templateDocumentId:templateId}))assert.equal(input[field],value);
      const entry=registries.get(name)??{status:'reserved'};
      if(input.boundary){
        assert.ok(!entry.boundary||entry.boundary===input.boundary);
        if(input.observedUrl){
          assert.equal(entry.boundary,input.boundary);
          assert.equal(input.observedUrl,entryUrl);
          entry.status='verified';
        }
        entry.boundary=input.boundary;
        entry.revision=input.revision;
      }
      registries.set(name,entry);
      return {...input,...entry,ok:true,created:false,bindingId,entryUrl};
    };
    return createPracticeCtaInventoryAdapter({name,request,docs:f.docs,sharedWriter:writer,readOnly:false,writeAllScopes:true,
      pageBase,authorizeSource:async()=>({state:'unmapped'}),async lockDocument(id,action){
        assert.equal(id,docId);
        assert.equal(locked,false);
        locked=true;
        try{return await action();}finally{locked=false;}
      }});
  });
  const source={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
    submission_id:submissionId,student_id:googleUserId};
  const register=(adapter,version='v1')=>adapter.registerCopy(source,codes[adapter.name],{templateDocumentId:templateId,version},
    {readClassroom:f.get});
  const [reading,listening]=adapters(createPracticeWriter({pool,accounts}));
  assert.equal((await register(reading)).status,'pending');
  assert.deepEqual(writes,['reading_practice']);
  assert.equal(registries.get('reading_practice').status,'reserved');
  const [stored]=(await db.query('SELECT product,binding_id,attempt FROM reading_listening67.cta_classroom_practice_attempt')).rows;
  assert.equal(stored.attempt.accountRole,'fallback');
  assert.equal(stored.attempt.revisionId,'fixture-revision');
  assert.equal((await register(listening)).status,'pending');
  assert.equal(registries.has('listening_practice'),false);

  readsFail=false;
  const [newReading,newListening]=adapters(createPracticeWriter({pool,accounts}));
  const beforeReadback=calls.length;
  await assert.rejects(register(newReading,'unexpected-edition'),{code:'CTA_PRACTICE_WRITE_ATTEMPT_TARGET_CHANGED'});
  assert.equal(calls.length,beforeReadback);
  assert.equal((await register(newReading)).status,'verified');
  assert.deepEqual(calls.slice(beforeReadback).map(([role,method])=>[role,method]),[['fallback','GET']]);
  assert.deepEqual(writes,['reading_practice']);
  assert.equal(registries.get('reading_practice').revision,'google-revision-1');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM reading_listening67.cta_classroom_practice_attempt')).rows[0].count,0);
  changeOwnerOnWriterRead=true;
  await assert.rejects(register(newListening),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
  assert.deepEqual(writes,['reading_practice']);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM reading_listening67.cta_classroom_practice_attempt')).rows[0].count,0);
  f.state.fileOwner=person.profile.emailAddress;

  failCleanup=true;
  await assert.rejects(register(newListening),{code:'FIXTURE_DB_DISCONNECTED'});
  assert.equal(registries.get('listening_practice').status,'verified');
  assert.deepEqual(writes,['reading_practice','listening_practice']);
  assert.equal((await register(newReading)).status,'pending');
  const [restartedReading,restartedListening]=adapters(createPracticeWriter({pool,accounts}));
  const afterReceipt=calls.length;
  assert.equal((await register(restartedListening)).status,'verified');
  assert.deepEqual(calls.slice(afterReceipt).map(([role,method])=>[role,method]),[['fallback','GET']]);
  assert.equal((await register(restartedReading)).status,'verified');
  assert.equal((await register(restartedListening)).status,'verified');
  assert.deepEqual(writes,['reading_practice','listening_practice']);
  assert.equal(practiceBoundaryDigest(document,'t.0',buttonRanges),outsideBefore);
});

test('Draft schedule storage is limited to supported practice CTA templates',async()=>{
  const pool=new PGlite();
  try{
    await pool.exec('CREATE SCHEMA reading_listening67; CREATE ROLE reading_listening67_api;');
    await pool.exec(await readFile(new URL('../../docs/migrations/2026-12-05-cta-classroom-release-observation.sql',import.meta.url),'utf8'));
    const observed=createClassroomReleaseObservation({pool});
    let now=0;
    const f=fixture(observed,()=>now);
    const table='reading_listening67.cta_classroom_release_observation';
    const count=async()=>Number((await pool.query('SELECT count(*) FROM '+table)).rows[0].count);
    f.state.work.state='DRAFT';
    const template=f.state.docs.get(templateId);
    f.state.docs.set(templateId,doc(templateId,{}));
    await f.scan({runId:'unrelated-draft'});
    assert.equal(await count(),0,'Unrelated schedules must not enter the CTA store');

    f.state.docs.set(templateId,template);
    now+=60_001;
    assert.equal((await f.scan({runId:'supported-draft'})).status,'done');
    assert.equal(await count(),1);

    f.state.work.updateTime='2026-12-05T12:25:00.000Z';
    delete f.state.work.scheduledTime;
    await f.scan({runId:'schedule-removed'});
    const source={courseId,courseWorkId,sourceVersion:'2026-12-05T12:26:00.000Z',templateIds:[templateId]};
    assert.equal(await observed.lookup(source),null);

    f.state.work.updateTime='2026-12-05T12:26:00.000Z';
    f.state.work.scheduledTime='2026-12-05T19:30:00+07:00';
    await f.scan({runId:'rescheduled'});
    assert.equal(await observed.lookup({...source,sourceVersion:'2026-12-05T12:31:00.000Z'}),'2026-12-05T12:30:00.000Z');

    now+=60_001;
    f.state.work.updateTime='2026-12-05T12:27:00.000Z';
    f.state.docs.set(templateId,doc(templateId,{}));
    await f.scan({runId:'out-of-scope-again'});
    assert.equal(await observed.lookup({...source,sourceVersion:'2026-12-05T12:31:00.000Z'}),null);
  }finally{
    await pool.close();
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


test('Reading and Listening practice keep pre-rollout Coursework on the check-only native path', async () => {
  const f=fixture(), calls=[], events=[];
  const adapters=Object.entries(codes).map(([name,code])=>createPracticeCtaInventoryAdapter({
    name,docs:f.docs,readOnly:false,writeAllScopes:true,writeNotBefore:'2026-12-05T12:01:00.001Z',
    pageBase:'https://pages.example.test/'+name.replace('_','-')+'/',
    lockDocument:()=>assert.fail('Historical work cannot take a document write lock'),
    authorizeSource:()=>({state:'unmapped'}),
    sharedWriter:()=>assert.fail('Historical work cannot write to Google Docs'),
    request:async(path,input)=>{
      calls.push({name,path,input});
      assert.equal(path,'/api/admin/classroom-practice/assignment');
      assert.equal(input.code,code);
      assert.equal(input.checkOnly,true);
      return {...input,ok:true,status:'eligible',created:false,version:name+'-approved-v1',digest:'a'.repeat(64)};
    },
  }));
  const scan=createAutomaticClassroomCtaScan({get:f.get,docs:f.docs,adapters,log:event=>events.push(event)});
  const result=await scan({runId:'pre-rollout-practice'});
  assert.equal(result.status,'done',JSON.stringify(calls));
  assert.equal(result.eligible,2);
  assert.equal(result.created,0);
  assert.deepEqual(calls.map(row=>row.input.classroomReleaseAt),[release,release]);
  assert.equal(events.filter(row=>row.readOnly&&row.writeDeferred==='before_rollout').length,2);
});

test('practice scope selects the exact card among two Reading and one Listening card',async()=>{
  const f=fixture();
  const first=codes.reading_practice;
  const other='67-practice-reading_qa_second';
  function appendCard(id){
    const both=doc(id);
    const second=doc(id,{reading_practice:other}).tabs[0].documentTab.body.content[0];
    for(const row of second.table.tableRows)for(const cell of row.tableCells)
      for(const paragraph of cell.content)for(const run of paragraph.paragraph.elements){
        run.startIndex+=1000;
        run.endIndex+=1000;
      }
    both.tabs[0].documentTab.body.content.push(second);
    return both;
  }
  f.state.docs.set(templateId,appendCard(templateId));
  f.state.docs.set(docId,appendCard(docId));
  const registrations=[];
  const reading=createPracticeCtaInventoryAdapter({name:'reading_practice',docs:f.docs,
    async request(path,input){
      assert.equal(path,'/api/admin/classroom-practice/assignment');
      assert.ok([first,other].includes(input.code));
      assert.equal(input.courseWorkId,courseWorkId);
      assert.equal(input.classroomReleaseAt,release);
      registrations.push(input.code);
      return {...input,ok:true,status:'eligible',created:false,version:input.code+'-version',digest:'a'.repeat(64)};
    }});
  const scan=createAutomaticClassroomCtaScan({get:f.get,docs:f.docs,adapters:[reading,f.adapters[1]]});
  const proof=await scan({runId:'practice-two-reading-one-listening'});
  assert.deepEqual(registrations,[first,other]);
  assert.equal(proof.status,'done');
  assert.equal(proof.eligible,3);
  assert.equal(proof.created,0);
});

test('a sibling of an unconfirmed same-product practice write cannot reserve a second destination',async()=>{
  const other='67-practice-reading_qa_second';
  const f=fixture();
  f.state.docs.set(docId,doc(docId,{reading_practice:other}));
  const template=doc(templateId,{reading_practice:other});
  f.state.docs.set(templateId,template);
  const adapter=createPracticeCtaInventoryAdapter({name:'reading_practice',docs:f.docs,readOnly:false,writeAllScopes:true,
    pageBase:'https://example.test/reading-practice/',authorizeSource:async()=>({state:'unmapped'}),
    lockDocument:(_id,fn)=>fn(),sharedWriter:{
      current:async id=>{
        assert.equal(id,docId);
        return {product:'reading_practice',binding_id:'00000000-0000-4000-8000-000000000001',attempt:{sourceHash:'a'.repeat(64)}};
      },
      write:async()=>assert.fail('Sibling must wait for readback'),
    },
    request:async()=>assert.fail('Sibling must not reserve a binding'),
  });
  const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
    submission_id:submissionId,student_id:googleUserId};
  assert.deepEqual(await adapter.registerCopy(event,other,{templateDocumentId:templateId,version:other+'-version'}, {readClassroom:f.get,accountIndex:0}),
    {documentId:docId,status:'pending'});
});

test('Native Reading and Listening keep a verified learner link after Classroom replaces its material', async () => {
  for(const [name,code] of Object.entries(codes)){
    const f=fixture(), replacement='fixture-current-practice-template';
    f.state.work.materials=[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:replacement}}}];
    f.state.docs.set(replacement,doc(replacement));
    f.state.person.profile={...person.profile,name:{fullName:'QA learner'}};
    const url='https://example.test/practice/?lesson='+code+'#classroom=fixture';
    const document=f.state.docs.get(docId);
    const table=document.tabs[0].documentTab.body.content[name==='reading_practice'?0:1].table;
    table.tableRows[0].tableCells[0].content[0].paragraph.elements[0].textRun.textStyle={link:{url}};
    const reader=async (path,params)=>{
      if(path==='courses/'+courseId)return {id:courseId,courseState:'ACTIVE'};
      if(path==='courses/'+courseId+'/teachers/me')return {courseId,userId:'500'};
      return f.get(path,params);
    };
    const adapter=createPracticeCtaInventoryAdapter({name,docs:f.docs,request:()=>assert.fail('No assignment mutation'),
      authorizeSource:async()=>({state:'unmapped'})});
    const original={courseId,courseWorkId,code,documentId:docId,submissionId,googleUserId,
      tabId:'t.0',templateDocumentId:templateId,entryUrl:url};
    const account={sub:googleUserId,email:person.profile.emailAddress};
    assert.deepEqual(await adapter.verifyCopy(original,reader,account),{name:'QA learner'});
    await assert.rejects(adapter.verifyCopy(original,reader),{code:'CTA_PRACTICE_SOURCE_CHANGED'});
    assert.deepEqual(await adapter.verifyCopy({...original,templateDocumentId:replacement},reader),{name:'QA learner'});
    f.state.fileOwner='other@example.test';
    await assert.rejects(adapter.verifyCopy(original,reader,account),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
  }
});

test('automatic Practice copy records a named timeout and still verifies the other code', async () => {
  const f=fixture();
  const logs=[];
  const scan=createAutomaticClassroomCtaScan({get:f.get,docs:f.docs,log:event=>logs.push(event),
    adapters:f.adapters.map(adapter=>adapter.name==='listening_practice'?
      {...adapter,inspectCopy:async()=>{throw new DOMException('provider dump must stay private','TimeoutError');}}:adapter),
  });
  const result=await scan({runId:'copy-timeout'});
  assert.equal(result.status,'partial');
  assert.equal(result.eligible,1);
  const event=logs.find(entry=>entry.stage==='automatic_classroom_copy'&&entry.product==='listening_practice');
  assert.equal(event.errorCode,'CTA_AUTOMATIC_DEPENDENCY_TIMEOUT');
  assert.deepEqual(result.failureDetails,[{stage:'automatic_classroom_copy',code:event.errorCode,
    courseId,courseWorkId,product:'listening_practice',assignmentCode:codes.listening_practice,sourceTag:event.sourceTag,step:'inspect_copy'}]);

  assert.ok(!JSON.stringify(logs).includes('provider dump'));
});

test('automatic CTA records a template 404 before registration without leaking the source file', async () => {
  const f=fixture();
  const scan=createAutomaticClassroomCtaScan({get:f.get,docs:{...f.docs,
    read:async () => { throw Object.assign(new Error('private provider response'), {code:'CTA_TEMPLATE_HTTP_404'}); },
  },adapters:f.adapters});
  const result=await scan({runId:'template-read-404'});
  assert.equal(result.status,'partial');
  assert.equal(f.requests.length,0);
  assert.deepEqual(result.failureDetails,Object.keys(codes).map(product=>({
    stage:'automatic_classroom_assignment',code:'CTA_TEMPLATE_HTTP_404',courseId,courseWorkId,product,step:'read_template',
  })));
});

test('a verified practice link reopens after Classroom transfers ownership on turn-in',async()=>{
  const f=fixture();
  const ownerId='10111111111111', ownerEmail='teacher@example.test';
  const version='fixture-v1', tabId='t.0', bindingId='00000000-0000-4000-8000-000000000010';
  const coursePath='courses/'+courseId;
  const document=f.state.docs.get(docId);
  const readers=async(path,params)=>{
    if(path===coursePath)return {id:courseId,courseState:'ACTIVE',ownerId};
    if(path===coursePath+'/teachers/me')return {courseId,userId:ownerId};
    if(path===coursePath+'/teachers/'+ownerId)return {courseId,userId:ownerId,profile:{id:ownerId,emailAddress:ownerEmail}};
    const row=await f.get(path,params);
    return path.endsWith('/students/'+googleUserId)
      ?{...row,profile:{...row.profile,name:{fullName:'QA learner'}}}:row;
  };
  let readable=true;
  const docs={...f.docs,learnerCanRead:async(id,email)=>id===docId&&email===person.profile.emailAddress&&readable};
  const account={sub:googleUserId,email:person.profile.emailAddress};
  f.state.copy.state='TURNED_IN';
  f.state.fileOwner=ownerEmail;
  for(const [index,[name,code]] of Object.entries(codes).entries()){
    const entryUrl='https://example.test/'+name.replace('_','-')+'/?lesson='+code+'#classroom='+bindingId;
    const cta=document.tabs[0].documentTab.body.content[index].table.tableRows[0].tableCells[0].content[0];
    cta.paragraph.elements[0].textRun.textStyle={link:{url:entryUrl}};
    const target={courseId,courseWorkId,code,version,templateDocumentId:templateId,googleUserId,submissionId,documentId:docId,tabId};
    let verified=true;
    const request=async(path,payload)=>{
      assert.equal(path,'/api/admin/classroom-practice/copy');
      assert.deepEqual(payload,{...target,checkOnly:true,observedUrl:entryUrl});
      return {...target,ok:true,status:verified?'verified':'reserved',created:false,bindingId,entryUrl};
    };
    const options={name,docs,request,allowSubmittedReopen:true,
      submittedOwnerEmails:[ownerEmail],authorizeSource:async()=>({state:'mapped'})};
    const adapter=createPracticeCtaInventoryAdapter({...options,submittedReopenCourseIds:[courseId]});
    const outOfScope=createPracticeCtaInventoryAdapter({...options,submittedReopenCourseIds:['12345']});
    const issued={...target,verifiedEntry:true};
    // A submitted copy may reopen only against its own committed Classroom receipt.
    {
      const sibling='unverified_sibling_000000000000001';
      const original=f.state.copy.assignmentSubmission.attachments;
      const extra={driveFile:{id:sibling}};
      const reads=[];
      let receipt={};
      const mixed=createPracticeCtaInventoryAdapter({...options,submittedReopenCourseIds:[courseId],
        authorizeSource:async()=>({state:'mapped',classCode:'QA',classId:'91',studentRef:'ref'}),
        docs:{...docs,file:async id=>id===sibling?{...await docs.file(id),owners:[]}:docs.file(id),
          read:async id=>{reads.push(id);return docs.read(id);}},
        request:async(...args)=>({...await request(...args),boundary:'b'.repeat(64),revision:'r1',...receipt})});
      try{
        for(const order of [[...original,extra],[extra,...original]]){
          f.state.copy.assignmentSubmission.attachments=order;
          receipt={};
          assert.deepEqual(await mixed.verifyCopy({...issued,entryUrl},readers,account),{name:'QA learner'});
          for(receipt of [{entryMode:'homework'},{entryMode:'shared'},{status:'reserved'},
            {bindingId:'00000000-0000-4000-8000-000000000011'},{boundary:''},{revision:''}]){
            await assert.rejects(mixed.verifyCopy({...issued,entryUrl},readers,account),
              {code:'CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED'});
          }
          assert.equal(reads.includes(sibling),false);
          reads.length=0;
          await assert.rejects(mixed.verifyCopy(target,readers,account),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
          assert.equal(reads.includes(docId),false);
        }
      }finally{f.state.copy.assignmentSubmission.attachments=original;}
    }
    const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,student_id:googleUserId,submission_id:submissionId};
    const recheck=(product=adapter,get=readers)=>product.readVerifiedCopy(event,code,{templateDocumentId:templateId,version},{readClassroom:get});
    assert.equal((await recheck()).status,'verified');
    await assert.rejects(recheck(outOfScope),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    await assert.rejects(recheck(adapter,async(path,q)=>path===coursePath?{id:courseId,courseState:'ARCHIVED',ownerId}:readers(path,q)),
      {code:'CTA_PRACTICE_SUBMITTED_OWNER_UNVERIFIED'});
    await assert.rejects(recheck(adapter,async(path,q)=>path===coursePath+'/teachers/'+ownerId?
      {courseId,userId:ownerId,profile:{id:ownerId,emailAddress:'unrelated@example.test'}}:readers(path,q)),
      {code:'CTA_PRACTICE_SUBMITTED_OWNER_UNVERIFIED'});
    const prior=createPracticeCtaInventoryAdapter({...options,
      authorizeSource:async()=>({state:'mapped',classCode:'QA',classId:'91',studentRef:'ref'}),
      request:async(path,payload,query,settings)=>{
        if(path==='/api/entry-context'){
          assert.equal(settings.sendCredential,false);
          return {entryMode:'shared',bindingId,assignmentCode:code,version,documentId:docId,classCode:'QA',
            classId:'91',selectedStudentRef:'ref',students:[{id:'ref'}]};
        }
        return {...await request(path,payload),entryMode:'shared'};
      }});
    assert.equal((await recheck(prior)).status,'verified');
    await assert.rejects(outOfScope.verifyCopy(issued,readers),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    await assert.rejects(adapter.verifyCopy(target,readers),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    assert.deepEqual(await adapter.verifyCopy({...issued,entryUrl},readers,account),{name:'QA learner'});
    assert.deepEqual(await adapter.verifyCopy(issued,readers),{name:'QA learner'});
    verified=false;
    await assert.rejects(recheck(),{code:'CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED'});
    await assert.rejects(adapter.verifyCopy(issued,readers),{code:'CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED'});
    verified=true;
    readable=false;
    await assert.rejects(recheck(prior),{code:'CTA_PRACTICE_SUBMITTED_LEARNER_ACCESS_MISSING'});
    await assert.rejects(adapter.verifyCopy(issued,readers),{code:'CTA_PRACTICE_SUBMITTED_LEARNER_ACCESS_MISSING'});
    readable=true;
    await assert.rejects(adapter.verifyCopy({...issued,entryUrl},readers,{...account,email:'other@example.test'}),
      {code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    await assert.rejects(adapter.inspectCopy({doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId},code,{version,templateDocumentId:templateId},
      {readClassroom:readers}),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    f.state.copy.state='RETURNED';
    await assert.rejects(adapter.verifyCopy(issued,readers),{code:'CTA_PRACTICE_COPY_OWNER_CHANGED'});
    f.state.copy.state='TURNED_IN';
  }
});

test('Shared and legacy practice receipts must agree with current owner and learner entrance',async()=>{
  for(const [position,[name,code]] of Object.entries(codes).entries()){
    const f=fixture(),pageBase='https://example.test/'+name.replace('_','-')+'/';
    const doc=f.state.docs.get(docId);
    const item=doc.tabs[0].documentTab.body.content[position].table.tableRows[0].tableCells[0].content[0];
    const bindingId='00000000-0000-4000-8000-000000000002';
    const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId};
    let owner={state:'mapped',classId:'99009',studentRef:'fixture-owner',classCode:'fixture'};
    let mode,link,badRef=false,reads=0;
    const adapter=createPracticeCtaInventoryAdapter({
      name,readOnly:false,writeAllScopes:true,pageBase,lockDocument:async(_id,action)=>action(),
      authorizeSource:async()=>owner,docs:{...f.docs,write:async()=>assert.fail('no write')},
      async request(path,input,params,options){
        if(path==='/api/entry-context'){
          assert.equal(input,undefined);assert.equal(options.sendCredential,false);
          assert.deepEqual(params,{documentId:docId,code});reads++;
          return {entryMode:mode,bindingId,assignmentCode:code,documentId:docId,version:'v1',
            classId:owner.classId,classCode:owner.classCode,selectedStudentRef:badRef?'another':owner.studentRef,
            students:[{id:owner.studentRef}]};
        }
        assert.equal(path,'/api/admin/classroom-practice/copy');
        assert.equal(input.checkOnly,true);assert.equal(input.observedUrl,link);
        return {...input,ok:true,status:'verified',created:false,entryUrl:link,bindingId,entryMode:mode};
      }
    });
    const call=action=>adapter[action](event,code,{templateDocumentId:templateId,version:'v1'},{readClassroom:f.get});
    for(mode of ['shared','homework']){
      link=mode==='shared'?pageBase+'?lesson='+code+'&mode=student&class=fixture&documentId='+docId:
        pageBase+'?assignmentCode='+code+'&documentId='+docId+'#login?entry='+'x'.repeat(43);
      item.paragraph.elements[0].textRun.textStyle={link:{url:link}};
      for(const action of ['registerCopy','readVerifiedCopy']){
        assert.equal((await call(action)).status,'verified');
        badRef=true;
        await assert.rejects(call(action),{code:'CTA_PRACTICE_OWNER_MISMATCH'});
        badRef=false;
        owner.state='unmapped';
        await assert.rejects(call(action),{code:'CTA_PRACTICE_ERP_REVIEW_REQUIRED'});
        owner.state='mapped';
      }
    }
    assert.equal(reads,8);
  }
});

test('Pre-rollout snapshots require positive historical evidence and never authorize practice writes',async()=>{
  const reading='67-practice-reading_c21_t1_full_test', listening='67-practice-listening_c19_t4_p4_tree_planting';
  const old10=['READING','7297','7311'],old9=['LISTENING SKILL-BUILDING EXERCISE','LISTENING'];
  for(const [name,code,lines,expected] of [
    ['reading_practice',reading,old10,true],['listening_practice',listening,old10,true],
    ['listening_practice',codes.listening_practice,old9,true],
    ['reading_practice',reading,old10.slice(0,2),false],
    ['reading_practice',reading,[...old10,codes.reading_practice],false],
    ['listening_practice',codes.listening_practice,[],false],
    ['listening_practice',codes.listening_practice,old9.slice(0,1),false],
    ['listening_practice',codes.listening_practice,[...old9,'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING'],false]
  ]){
    const f=fixture(),events=[];
    f.state.docs.set(templateId,doc(templateId,{[name]:code}));
    const copy=doc(docId,{});
    copy.tabs[0].documentTab.body.content=lines.map(value=>({paragraph:{elements:[{textRun:{
      content:value+'\n',textStyle:/^7/.test(value)?{link:{url:'https://youpass.vn/practice/reading/'+value}}:{}
    }}]}}));
    f.state.docs.set(docId,copy);
    const adapter=createPracticeCtaInventoryAdapter({name,docs:f.docs,readOnly:false,writeAllScopes:true,
      writeNotBefore:'2026-12-05T12:01:00.001Z',pageBase:'https://pages.example.test/'+name.replace('_','-')+'/',
      lockDocument:()=>assert.fail('write lock'),sharedWriter:()=>assert.fail('unexpected write'),
      authorizeSource:()=>({state:'unmapped'}),request:async(path,input)=>{
        assert.equal(input.checkOnly,true);
        return {...input,ok:true,status:'eligible',created:false,version:'approved-v1',digest:'a'.repeat(64)};
      }});
    const scan=createAutomaticClassroomCtaScan({get:f.get,docs:f.docs,adapters:[adapter],log:e=>events.push(e)});
    const r=await scan({runId:'legacy-inventory'});
    assert.equal(r.status,expected?'done':'partial',JSON.stringify(r));
    assert.equal(r.historicalPractice??0,expected?1:0);
    assert.equal(r.created,0);
    assert.equal(r.eligible??0,0);
    assert.ok(events.some(e=>expected?e.reason==='CTA_PRACTICE_HISTORICAL_LAYOUT':e.errorCode==='CTA_PRACTICE_CODE_MISMATCH'));
    if(expected){
      const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,submission_id:submissionId,student_id:googleUserId};
      const receipt={observedSourceVersion:sourceVersion,classroomReleaseAt:release,templateDocumentId:templateId};
      await assert.rejects(adapter.inspectCopy(event,code,receipt,{readClassroom:f.get}),{code:'CTA_PRACTICE_CODE_MISMATCH'});
      await assert.rejects(adapter.readVerifiedCopy(event,code,receipt,{readClassroom:f.get}),{code:'CTA_PRACTICE_CODE_MISMATCH'});
      f.state.fileOwner='different@example.test';
      await assert.rejects(adapter.inspectCopy(event,code,receipt,{readClassroom:f.get,beforeRollout:true}),/OWNER/);
    }
  }
});

test('Historical submitted Listening snapshot requires teacher custody, learner access and the old layout',async()=>{
  const f=fixture(),ownerId='10111111111111',ownerEmail='teacher@example.test';
  const code=codes.listening_practice, course='courses/'+courseId;
  const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,submission_id:submissionId,student_id:googleUserId};
  const receipt={observedSourceVersion:sourceVersion,classroomReleaseAt:release,templateDocumentId:templateId};
  const old=doc(docId,{});
  const content=old.tabs[0].documentTab.body.content=['LISTENING','LISTENING SKILL-BUILDING EXERCISE'].map(value=>
    ({paragraph:{elements:[{textRun:{content:value+'\n'}}]}}));
  f.state.docs.set(docId,old);
  f.state.copy.state='TURNED_IN';
  f.state.fileOwner=ownerEmail;
  let readable=true,teacher=ownerEmail,active=true,authority='mapped';
  const get=async(path,q)=>{
    if(path===course)return {id:courseId,courseState:active?'ACTIVE':'ARCHIVED',ownerId};
    if(path===course+'/teachers/me')return {courseId,userId:ownerId};
    if(path===course+'/teachers/'+ownerId)return {courseId,userId:ownerId,profile:{id:ownerId,emailAddress:teacher}};
    return f.get(path,q);
  };
  const docs={...f.docs,learnerCanRead:async(id,email)=>id===docId&&email===person.profile.emailAddress&&readable};
  const options={name:'listening_practice',docs,allowSubmittedReopen:true,submittedOwnerEmails:[ownerEmail],
    writeNotBefore:'2026-12-05T12:01:00.001Z',authorizeSource:async()=>({state:authority}),
    request:async(path,input)=>{
      assert.equal(path,'/api/admin/classroom-practice/assignment');
      assert.equal(input.checkOnly,true);
      return {...input,ok:true,status:'eligible',created:false,version:'approved-v1',digest:'a'.repeat(64)};
    }};
  const adapter=createPracticeCtaInventoryAdapter(options);
  const inspect=(a=adapter,beforeRollout=true)=>a.inspectCopy(event,code,receipt,{readClassroom:get,beforeRollout});
  const blocked=async(overrides={})=>assert.rejects(inspect(createPracticeCtaInventoryAdapter({...options,...overrides})),/OWNER/);
  assert.deepEqual(await inspect(),{documentId:docId,status:'historical',assignmentCode:code});
  await assert.rejects(inspect(adapter,false),/OWNER/);
  await blocked({allowSubmittedReopen:false});
  await blocked({submittedReopenCourseIds:['123']});
  await blocked({writeNotBefore:'2026-12-05T12:01:00.000Z'});
  await blocked({writeNotBefore:'2026-12-05T12:00:59.999Z'});
  await blocked({submittedOwnerEmails:[]});
  f.state.copy.state='RETURNED';await blocked();f.state.copy.state='TURNED_IN';
  f.state.fileOwner='outside@example.test';await blocked();f.state.fileOwner=ownerEmail;
  teacher='outside@example.test';await blocked();teacher=ownerEmail;
  active=false;await blocked();active=true;
  readable=false;await assert.rejects(inspect(),/LEARNER_ACCESS/);readable=true;
  authority='unmapped';await assert.rejects(inspect(),/ERP_REVIEW/);authority='mapped';
  await assert.rejects(inspect(createPracticeCtaInventoryAdapter({...options,authorizeSource:undefined})),/ERP_REVIEW/);
  const files=f.state.copy.assignmentSubmission.attachments;
  files.push({driveFile:{id:'fixture-practice-another-100'}});await blocked();files.pop();
  f.state.docs.set(docId,{...old,documentId:'wrong-document-0000000000'});
  await assert.rejects(inspect(),/OWNER/);
  f.state.docs.set(docId,null);
  await assert.rejects(inspect(),/OWNER/);
  f.state.docs.set(docId,doc(docId,{}));
  await assert.rejects(inspect(),/OWNER/);
  const otherCode='67-practice-listening_c19_t4_p4_tree_planting';
  f.state.docs.set(templateId,doc(templateId,{listening_practice:otherCode}));
  f.state.docs.set(docId,old);
  // Tree Planting has its own recognized historic layout but no transfer exception.
  const otherDoc=doc(docId,{});
  otherDoc.tabs[0].documentTab.body.content=['READING','7297','7311'].map(value=>({paragraph:{elements:[{textRun:{
    content:value+'\n',textStyle:/^7/.test(value)?{link:{url:'https://youpass.vn/practice/reading/'+value}}:{}
  }}]}}));
  f.state.docs.set(docId,otherDoc);
  await assert.rejects(adapter.inspectCopy(event,otherCode,receipt,{readClassroom:get,beforeRollout:true}),/OWNER/);
  f.state.docs.set(templateId,doc(templateId));
  content.push({paragraph:{elements:[{textRun:{content:code}}]}});await assert.rejects(inspect());content.pop();
  f.state.docs.set(docId,doc(docId));await assert.rejects(inspect(),/OWNER/);
  f.state.docs.set(docId,old);
  await assert.rejects(adapter.readVerifiedCopy(event,code,receipt,{readClassroom:get}),/CODE_MISMATCH/);
  const events=[];
  const scan=createAutomaticClassroomCtaScan({get,docs,adapters:[adapter],log:e=>events.push(e)});
  const out=await scan({runId:'historical-submitted'});
  assert.equal(out.historicalPractice,1);
  assert.equal(out.created,0);
  assert.equal(out.eligible??0,0);
  assert.ok(events.some(e=>e.reason==='CTA_PRACTICE_HISTORICAL_LAYOUT'));
});


test('Archived Listening copies are pinned and only classified during submitted inventory',async t=>{
  const ownerId='10111111111111',ownerEmail='teacher@example.test',course='courses/'+courseId;
  const event={doc_id:docId,classroom_course_id:courseId,coursework_id:courseWorkId,submission_id:submissionId,student_id:googleUserId};
  const receipt={observedSourceVersion:sourceVersion,classroomReleaseAt:release,templateDocumentId:templateId};
  const url='https://youpass.vn/practice/listening/7434?passage=37';
  const headings=['LISTENING - DICTATION','LISTENING SKILL-BUILDING EXERCISE'];
  const first='67-practice-listening_c21_t1_full_test',second='67-practice-listening_c21_t2_full_test';
  const original=crypto.hash;
  let expected;
  t.mock.method(crypto,'hash',(algo,key)=>algo==='sha256'&&key===expected?
    '05b04941e64b583244a19e57561ce679f282938d06818e3232cea2d34e7ec20c':original(algo,key));
  for(const code of [first,second]){
    const f=fixture(),old=doc(docId,{});
    f.state.docs.set(templateId,doc(templateId,{listening_practice:code}));
    f.state.docs.set(docId,old);
    f.state.copy.state='TURNED_IN';f.state.fileOwner=ownerEmail;
    let readable=true,teacher=ownerEmail,authority='mapped',writes=0;
    const get=async(path,q)=>{
      if(path===course)return {id:courseId,courseState:'ACTIVE',ownerId};
      if(path===course+'/teachers/me')return {courseId,userId:ownerId};
      if(path===course+'/teachers/'+ownerId)return {courseId,userId:ownerId,profile:{id:ownerId,emailAddress:teacher}};
      return f.get(path,q);
    };
    const adapter=createPracticeCtaInventoryAdapter({name:'listening_practice',allowSubmittedReopen:true,
      docs:{...f.docs,learnerCanRead:async()=>readable},submittedOwnerEmails:[ownerEmail],
      writeNotBefore:'2026-12-05T12:01:00.001Z',authorizeSource:async()=>({state:authority}),
      request:async()=>{writes++;throw Error('unexpected request');}});
    const inspect=(beforeRollout=true)=>adapter.inspectCopy(event,code,receipt,{readClassroom:get,beforeRollout});
    const reject=()=>assert.rejects(inspect(),/OWNER/);
    const set=(lines,link=url)=>{old.tabs[0].documentTab.body.content=lines.map(content=>({paragraph:{elements:[
      {textRun:{content:content+'\n',textStyle:content===url?{link:{url:link}}:{}}}
    ]}}));};
    const valid=code===first?['Listening',url]:headings;
    set(valid);
    f.state.copy.updateTime=sourceVersion;
    const tuple=[code,courseId,courseWorkId,sourceVersion,templateId,submissionId,googleUserId,docId,sourceVersion];
    expected=JSON.stringify(tuple);
    assert.deepEqual(await inspect(),{documentId:docId,status:'historical',assignmentCode:code});
    await assert.rejects(inspect(false),/OWNER/);
    for(let i=0;i<tuple.length;i++){
      expected=JSON.stringify(tuple.map((x,j)=>i===j?'unexpected':x));await reject();
    }
    expected=JSON.stringify(tuple);
    const files=f.state.copy.assignmentSubmission.attachments;
    files.push({link:{url}});await reject();files.pop();
    for(const lines of [valid.slice(1),valid.slice(0,1),code===first?headings:['Listening',url],
      [...valid,'67-practice-listening_unknown']]){set(lines);await reject();}
    if(code===first){set(valid,url+'0');await reject();}
    set(valid);readable=false;await assert.rejects(inspect(),/ACCESS/);readable=true;
    teacher='other@example.test';await assert.rejects(inspect(),/UNVERIFIED/);teacher=ownerEmail;
    authority='unmapped';await assert.rejects(inspect(),/ERP_REVIEW/);authority='mapped';
    f.state.copy.state='RETURNED';await reject();f.state.copy.state='TURNED_IN';
    f.state.fileOwner=person.profile.emailAddress;
    await assert.rejects(inspect(),/CODE_MISMATCH/);
    assert.equal(writes,0);
  }
});
