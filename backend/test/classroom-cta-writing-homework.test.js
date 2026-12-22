import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAutomaticClassroomCtaScan} from '../test-support/classroom-inventory-fixture.js';
import {createWritingHomeworkCtaAdapter} from '../src/reading-listening67/classroom-cta-writing-homework.js';

const courseId='100', courseWorkId='200', template='writing_homework_template_fixture';
const copy='writing_homework_personal_copy';
const lesson4='hw-writing-67-idea-mua-sam-khong-can-thiet';
const lesson9='hw-writing-67-handout-lesson-9';
const updated='2026-12-05T06:00:00Z';

function fixture(code=lesson4) {
  let published=false, hasCopy=false, marker=code, staleCopyReceipt=false, registered=false;
  const calls=[];
  const work={id:courseWorkId,courseId,state:'PUBLISHED',workType:'ASSIGNMENT',updateTime:updated,
    materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:template}}}]};
  const get=async path=>{
    if(path==='courses')return {courses:[{id:courseId,name:'DEV Writing',courseState:'ACTIVE'}]};
    if(path==='courses/100/courseWork')return {courseWork:published?[work]:[]};
    if(path==='courses/100/courseWork/200')return work;
    assert.equal(path,'courses/100/courseWork/200/studentSubmissions');
    return {studentSubmissions:[{id:'401',userId:'501',courseId,courseWorkId,assignmentSubmission:{
      attachments:[template,...(hasCopy?[copy]:[])].map(id=>({driveFile:{id,alternateLink:'https://docs.google.com/document/d/'+id+'/edit'}})),
    }}]};
  };
  const docs={read:async id=>({documentId:id,revisionId:'fixture-template',body:{content:[marker].flat().map(code=>
    ({paragraph:{elements:[{textRun:{content:code+'\n'}}]}})),
  }})};
  const submit=async event=>{
    calls.push(event);
    if(event.operation==='register_writing'){
      const created=!event.readOnly&&!registered;
      if(created)registered=true;
      return {ok:true,assignmentId:'fixture-writing-delivery',contentVersion:code===lesson9?2:1,
        className:'DEV Writing',status:registered?'registered':'eligible',created};
    }
    if(event.operation==='inspect_writing_copy'){
      assert.equal(event.templateDocumentId,template);
      assert.equal(event.event.doc_id,copy);
      return {ok:true,assignmentId:event.assignmentId,documentId:copy,status:staleCopyReceipt?'review':'eligible',
        assignmentCode:code,contentVersion:event.contentVersion,linkStatus:staleCopyReceipt?'conflict':'missing'};
    }
    assert.equal(event.operation,'register_writing_copy');
    return {ok:true,documentId:copy,status:'verified',registrations:[
      {status:'verified',assignmentCode:staleCopyReceipt?lesson9:code},
    ]};
  };
  return {get,docs,submit,calls,publish:()=>{published=true;},makeCopy:()=>{hasCopy=true;},
    setMarker:value=>{marker=value;},staleReceipt:()=>{staleCopyReceipt=true;}};
}

test('new Writing scan registers once and takes only the later personal copy through the exact assignment/version',async()=>{
  const f=fixture(), logs=[];
  const scan=createAutomaticClassroomCtaScan({...f,log:event=>logs.push(event),adapters:[
    createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,scopes:[{courseId,courseWorkId}]}),
  ]});
  assert.equal((await scan({runId:'draft'})).assignments,0);
  f.publish();
  const head=await scan({runId:'published'});
  assert.equal(head.created,1);
  assert.equal(head.verified,0);
  assert.deepEqual(f.calls[0],{operation:'register_writing',courseId,courseWorkId,assignmentCode:lesson4,
    templateDocumentId:template,sourceVersion:updated,readOnly:false});
  f.makeCopy();
  const result=await scan({runId:'personal-copy'});
  assert.equal(result.created,0);
  assert.equal(result.verified,1);
  assert.deepEqual(f.calls.at(-1),{operation:'register_writing_copy',assignmentId:'fixture-writing-delivery',
    assignmentCode:lesson4,contentVersion:1,event:{doc_id:copy,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:'401',student_id:'501',class_name:'DEV Writing'}});
  f.staleReceipt();
  const wrong=await scan({runId:'wrong-receipt'});
  assert.equal(wrong.verified,0);
  assert.equal(wrong.status,'partial');
  assert.ok(logs.some(e=>e.runId==='wrong-receipt'&&e.errorCode==='CTA_WRITING_COPY_RECEIPT_MISMATCH'));
});

test('read-only Writing can resolve Lesson 9 v2 without provisioning any Docs',async()=>{
  const f=fixture(lesson9);
  f.publish();
  f.makeCopy();
  const scan=createAutomaticClassroomCtaScan({...f,adapters:[createWritingHomeworkCtaAdapter({submit:f.submit})]});
  const result=await scan({runId:'version-2'});
  assert.equal(result.assignments,1);
  assert.equal(result.created,0);
  assert.deepEqual(f.calls.map(event=>[event.operation,event.assignmentCode,event.readOnly]),
    [['register_writing',lesson9,true],['inspect_writing_copy',lesson9,undefined]]);
  assert.deepEqual(result.writingLinks,{current:0,missing:1,conflict:0});
  f.staleReceipt();
  const conflict=await scan({runId:'conflicting-button'});
  assert.equal(conflict.status,'partial');
  assert.equal(conflict.review,1);
  assert.deepEqual(conflict.writingLinks,{current:0,missing:0,conflict:1});
});

test('keeps ambiguous Writing markers for review and only adds guided Writing by explicit configuration',async()=>{
  const f=fixture();
  f.publish();
  f.setMarker(lesson4+' '+lesson9);
  const logs=[];
  const scan=createAutomaticClassroomCtaScan({...f,log:event=>logs.push(event),adapters:[
    createWritingHomeworkCtaAdapter({submit:f.submit}),
  ]});
  assert.equal((await scan({runId:'ambiguous'})).status,'partial');
  assert.ok(logs.some(row=>row.errorCode==='WRITING_HOMEWORK_CTA_CODE_AMBIGUOUS'));
  assert.equal(f.calls.length,0);
  assert.throws(()=>createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false}));
  const defaults=createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,writeAllScopes:true});
  assert.equal(defaults.accepts(lesson9),false);
  const explicit=createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,scopes:[{courseId,courseWorkId}],assignmentCodes:[lesson9]});
  assert.equal(explicit.accepts(lesson9),true);
  assert.throws(()=>createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,writeAllScopes:true,assignmentCodes:['unknown']}));

});


test('Writing with a rollout boundary inspects old copies and registers current ones',async()=>{
  const cases=[
    {boundary:'2026-12-05T06:00:00.001Z',readOnly:true,copyOperation:'inspect_writing_copy',created:0},
    {boundary:'2026-12-05T06:00:00.000Z',readOnly:false,copyOperation:'register_writing_copy',created:1},
  ];
  for(const item of cases){
    const f=fixture();
    f.publish();
    f.makeCopy();
    const events=[];
    const adapter=createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,writeAllScopes:true,
      writeNotBefore:item.boundary});
    const scan=createAutomaticClassroomCtaScan({...f,adapters:[adapter],log:event=>events.push(event)});
    const result=await scan({runId:'writing-rollout'});
    assert.equal(result.status,'done');
    assert.equal(result.created,item.created);
    assert.deepEqual(f.calls.map(call=>call.operation),['register_writing',item.copyOperation]);
    assert.equal(f.calls[0].readOnly,item.readOnly);
    const assignment=events.find(event=>event.stage==='automatic_classroom_assignment');
    assert.equal(assignment.writeDeferred,item.readOnly?'before_rollout':undefined);
  }
});

test('two Writing cards on one copy keep each assignment and its own readback outcome',async()=>{
  const f=fixture();
  f.publish();
  f.makeCopy();
  f.setMarker([lesson4,lesson9]);
  const registrations=[];
  const adapter=createWritingHomeworkCtaAdapter({async submit(input){
    const isLesson9=input.assignmentCode===lesson9;
    const version=isLesson9?3:1;
    const assignmentId=isLesson9?'writing-L9':'writing-L4';
    registrations.push([input.operation,input.assignmentCode]);
    if(input.operation==='register_writing'){
      assert.equal(input.readOnly,true);
      return {ok:true,assignmentId,contentVersion:version,className:'DEV Writing',status:'eligible',created:false};
    }
    assert.equal(input.operation,'inspect_writing_copy');
    assert.equal(input.assignmentId,assignmentId);
    assert.equal(input.event.doc_id,copy);
    assert.equal(input.templateDocumentId,template);
    assert.equal(input.contentVersion,version);
    return {ok:true,assignmentId,documentId:copy,assignmentCode:input.assignmentCode,contentVersion:version,
      status:isLesson9?'eligible':'review',linkStatus:isLesson9?'current':'conflict'};
  }});
  const scan=createAutomaticClassroomCtaScan({...f,adapters:[adapter]});
  const result=await scan({runId:'writing-two-cards'});
  assert.equal(result.created,0);
  assert.equal(result.eligible,1);
  assert.equal(result.review,1);
  assert.deepEqual(result.writingLinks,{current:1,missing:0,conflict:1});
  assert.deepEqual(registrations,[['register_writing',lesson4],['inspect_writing_copy',lesson4],
    ['register_writing',lesson9],['inspect_writing_copy',lesson9]]);
});


test('Q51 Writing uses the configured CTA code across Classroom courses', async()=>{
  const q51='hw-writing-67-practice-skills';
  const f=fixture(q51);
  f.publish();
  f.makeCopy();
  const defaults=createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,writeAllScopes:true});
  assert.equal(defaults.accepts(q51),false);
  const explicit=createWritingHomeworkCtaAdapter({submit:f.submit,readOnly:false,writeAllScopes:true,assignmentCodes:[q51]});
  assert.equal(explicit.accepts(q51),true);
  assert.equal(explicit.accepts(q51,{courseId:'902',courseworkId:'817'}),true);
  assert.equal(explicit.accepts(lesson9,{courseId:'902',courseworkId:'817'}),false);
  const scanned=await createAutomaticClassroomCtaScan({...f,adapters:[explicit]})({runId:'q51-code-discovery'});
  assert.equal(scanned.created,1);
  assert.equal(scanned.verified,1);
  assert.equal(f.calls[0].assignmentCode,q51);
  assert.equal(f.calls.at(-1).assignmentCode,q51);
  assert.equal(f.calls.at(-1).event.doc_id,copy);
  assert.equal(f.calls.at(-1).contentVersion,1);
  f.setMarker('hw-writing-67-practice-q51');
  const legacy=await createAutomaticClassroomCtaScan({...f,adapters:[explicit]})({runId:'q51-legacy-marker'});
  assert.equal(legacy.verified,1);
  assert.equal(f.calls.at(-1).assignmentCode,q51);
  f.setMarker([q51,'hw-writing-67-practice-q51']);
  const sample=await f.docs.read(template);
  assert.throws(()=>explicit.findCodes(sample),{code:'WRITING_HOMEWORK_CTA_CODE_AMBIGUOUS'});
});

test('Subject Choices, Living Alone and Skills use the shared Writing registration in new classes and refuse ambiguous copies',async()=>{
  const subject='hw-writing-67-practice-subject-choices';
  const living='hw-writing-67-practice-living-alone', skills='hw-writing-67-practice-skills';
  const {writingHomeworkCatalog}=await import('../src/reading-listening67/classroom-cta-adapters.js');
  assert.equal(writingHomeworkCatalog[living].namespace,'writing_homework');
  assert.equal(writingHomeworkCatalog[skills].namespace,'writing_homework');
  assert.equal(writingHomeworkCatalog['hw-writing-67-fast-food'].namespace,'writing_fast_food');
  for(const code of [living,skills,subject]){
    const f=fixture(code);
    const opts={submit:f.submit,readOnly:false,writeAllScopes:true};
    assert.equal(createWritingHomeworkCtaAdapter({...opts,assignmentCodes:[lesson4]}).accepts(code),false);
    const adapter=createWritingHomeworkCtaAdapter({...opts,assignmentCodes:[living,skills,subject]});
    assert.equal(adapter.accepts(code,{courseId:'908',courseworkId:'618'}),true);
    const scan=createAutomaticClassroomCtaScan({...f,adapters:[adapter]});
    assert.equal((await scan({runId:'not-yet-assigned'})).assignments,0);
    f.publish();
    f.makeCopy();
    const result=await scan({runId:'assigned'});
    assert.equal(result.created,1);
    assert.equal(result.verified,1);
    assert.equal(f.calls[0].assignmentCode,code);
    assert.equal(f.calls.at(-1).assignmentCode,code);
    assert.equal(f.calls.at(-1).event.doc_id,copy);
    assert.equal((await scan({runId:'retry'})).created,0);
    f.setMarker([living,skills]);
    const mixed=await f.docs.read(template);
    assert.deepEqual(adapter.findCodes(mixed),[living,skills]);
    for(const marker of [[code,code],living+' '+skills]){
      f.setMarker(marker);
      const ambiguous=await f.docs.read(template);
      assert.throws(()=>adapter.findCodes(ambiguous),{code:'WRITING_HOMEWORK_CTA_CODE_AMBIGUOUS'});
    }
  }
});
