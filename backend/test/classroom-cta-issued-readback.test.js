import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPausedLearnerReader} from '../src/reading-listening67/classroom-cta-discovery.js';
import {createAutomaticClassroomCtaScan} from '../test-support/classroom-inventory-fixture.js';
import {createNativeHomeworkCtaAdapter} from '../src/reading-listening67/classroom-cta-native-homework.js';

const published='2026-11-14T07:00:00.000Z',cutoff='2026-11-15T07:00:00.000Z';
const classroom='IC999991',template='template_document_example',doc='individual_document_example';
const root='https://tranhoangduc90.github.io/izone-ai-team-pages/';
const setups=[
  ['reading_homework','67-reading-the-desolenator','/the-desolenator','reading-skills67/the-desolenator/'],
  ['listening_homework','67-listening-paper-on-public-libraries',undefined,'listening-homework/paper-on-public-libraries.html'],
];
const fail=code=>{throw Object.assign(Error(code),{code});};
function simulate([name,code,route,page],options={}){
  const calls=[],logs=[],reads=[],owners=[];
  const version='v1',skill=route?'READING':'LISTENING';
  const common=root+page+'?server=1&assignmentCode='+code+'&mode=student&documentId='+doc;
  const link=options.native?common+'&contentVersion=v1&classroomHomework=1':common+'&class='+classroom;
  const sourceVersion=options.published??published;
  const paragraph=(startIndex,content,url)=>({startIndex,paragraph:{elements:[{startIndex,textRun:{
    content,textStyle:url?{link:{url}}:{}}}]}});
  function document(id){
    const label='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP '+skill+'\n';
    const active=id===doc;
    const first=paragraph(1,label,active?link:undefined),last=paragraph(label.length+1,code+'\n');
    const data={documentId:id,revisionId:'revision',tabs:[{tabProperties:{tabId:'t1'},documentTab:{body:{content:[first,last]}}}]};
    if(active)options.edit?.(data,first,last);
    return data;
  }
  const item={id:'801',courseId:'601',workType:'ASSIGNMENT',state:'PUBLISHED',updateTime:sourceVersion,
    materials:[{driveFile:{shareMode:'STUDENT_COPY',driveFile:{id:template}}}]};
  const get=async(path,query)=>{
    if(path==='courses/601/students/301'){
      assert.deepEqual(query,{fields:'profile(emailAddress)'});
      return {profile:{emailAddress:'student@test.invalid'}};
    }
    if(path==='courses/601/courseWork/801/studentSubmissions/201')return options.submission;
    if(path==='courses')return {courses:[{id:'601',name:classroom,courseState:'ACTIVE'}]};
    if(path.endsWith('/studentSubmissions'))return {studentSubmissions:[{id:'201',courseId:'601',
      courseWorkId:'801',userId:'301',state:options.submitted?'TURNED_IN':'CREATED',
      assignmentSubmission:{attachments:[{driveFile:{id:doc,alternateLink:'https://docs.google.com/document/d/'+doc+'/edit'}}]}}]};
    if(path.endsWith('/801'))return item;
    return {courseWork:query.courseWorkStates==='DRAFT'?[]:[item]};
  };
  const reader=index=>({
    async file(id){assert.equal(id,doc);return {owners:options.owners};},
    async learnerCanRead(id,email){assert.equal(id,doc);assert.equal(email,'student@test.invalid');return options.readable;},
    async read(id){
    if(id===doc){
      reads.push(index);
      if(options.errors?.[index])fail(options.errors[index]);
    }
    return document(id);
  }});
  const request=async(path,body,query,auth)=>{
    const action=path.split('/').at(-1);
    calls.push(action);
    if(action==='entry'){
      assert.equal(body,undefined);
      assert.equal(auth.sendCredential,false);
      assert.equal(query.documentId,doc);
      return {ok:true,entry:options.native?{documentId:doc,assignmentCode:code,version,classroomHomework:true}:
        {documentId:doc,code,version,studentRef:options.ref??'learner',classId:'90001',classCode:classroom}};
    }
    assert.equal(body.check_only,true);
    assert.equal(body.classroom_course_id,'601');
    assert.equal(body.coursework_id,'801');
    if(!route)assert.equal(query.assignmentCode,code);
    if(action==='classroom-assignment')return {ok:true,status:'eligible',courseId:'601',courseWorkId:'801',
      className:classroom,code,version,created:false};
    assert.equal(body.doc_id,doc);assert.equal(body.submission_id,'201');assert.equal(body.student_id,'301');
    if(action==='classroom-copy'&&!options.native)fail('DOC_TARGET_CHANGED');
    if(action==='register-cta'){
      assert.equal(body.class_name,classroom);
      if(options.reject)fail(options.reject);
    }
    return {ok:true,status:'eligible',documentId:doc,assignmentCode:code,version};
  };
  const resolveLegacyOwner=async input=>{
    if(options.submission){
      assert.deepEqual(input,{courseId:'601',googleUserId:'301',email:'student@test.invalid'});
      if('erp' in options)return options.erp;
    }
    owners.push(input);
    return {state:options.owner??'mapped',classCode:classroom,studentRef:'learner',classId:'90001'};
  };
  const adapter=createNativeHomeworkCtaAdapter({name,request,resolveLegacyOwner,inspectConfirmation:options.confirm,
    settings:{lessons:[{code,route}],readOnly:options.readOnly??false,writeNotBefore:cutoff,writeAllScopes:true}});
  if(options.inspectOnly){
    adapter.inspectIssuedCopy=undefined;
    adapter.inspectCopy=options.inspectOnly;
  }
  const scan=createAutomaticClassroomCtaScan({get,readPaused:options.readPaused,fallbackGet:get,adapters:[adapter],docs:reader(0),fallbackDocs:reader(1),
    log:e=>logs.push(e),clock:()=>Date.parse(cutoff)+60000});
  return async()=>{
    const result=await scan({runId:'fixture'});
    return {result,reads,calls,owners,logs,copy:logs.find(e=>e.stage==='automatic_classroom_copy')};
  };
}

for(const setup of setups){
  test(setup[0]+' reads the existing class link and rechecks the original recipient, even when handed in',async()=>{
    const {result,calls,owners,copy,logs,reads}=await simulate(setup,{submitted:true})();
    assert.deepEqual(calls,['classroom-assignment','register-cta','entry']);
    assert.deepEqual(reads,[0]);assert.deepEqual(owners,[{courseId:'601',googleUserId:'301'}]);
    assert.equal(result.status,'done');assert.equal(result.eligible,1);assert.equal(result.verified,0);
    assert.equal(copy.writeDeferred,'before_rollout');assert.equal(copy.issuedLinkVerified,true);
    assert.equal(copy.status,'eligible');assert.equal(result.writingLinks,undefined);
    assert.ok(!JSON.stringify(logs).includes(doc));
  });
  test(setup[0]+' keeps the native binding check and does not turn a classroom-copy refusal into a legacy attempt',async()=>{
    const live=await simulate(setup,{native:true})();
    assert.deepEqual(live.calls,['classroom-assignment','classroom-copy','entry']);
    assert.deepEqual(live.owners,[]);assert.equal(live.copy.issuedLinkVerified,true);
    const dry=await simulate(setup,{readOnly:true,published:cutoff})();
    assert.deepEqual(dry.calls,['classroom-assignment','classroom-copy']);
    assert.deepEqual(dry.reads,[]);assert.deepEqual(dry.owners,[]);
    assert.equal(dry.copy.errorCode,'DOC_TARGET_CHANGED');assert.equal(dry.result.status,'partial');
  });
}
test('missing or changed proof, invalid position and identity conflicts require review without writes',async()=>{
  for(const [options,expected] of [
    [{edit:d=>{d.documentId='different';}},'CTA_DOC_IDENTITY_MISMATCH'],
    [{edit:d=>{delete d.revisionId;}},'CTA_DOC_IDENTITY_MISMATCH'],
    [{edit:(d,p)=>{delete p.paragraph.elements[0].textRun.textStyle.link;}},'CTA_LINK_CONFLICT'],
    [{edit:(d,p)=>{p.paragraph.elements[0].textRun.textStyle.link.url+='&class=another';}},'CTA_LINK_CONFLICT'],
    [{edit:(d,p)=>{const e=p.paragraph.elements[0];const c=e.textRun.content;e.textRun.content=c.slice(0,8);
      p.paragraph.elements.push({startIndex:9,textRun:{content:c.slice(8)}});}},'CTA_LINK_CONFLICT'],
    [{edit:(d,p,m)=>{m.paragraph.elements[0].textRun.content='other\n';}},'DOC_CODE_MISMATCH'],
    [{owner:'review'},'CTA_LEGACY_OWNER_REVIEW_REQUIRED'],
    [{ref:'other'},'CTA_ENTRY_MISMATCH'],
    [{reject:'DOCUMENT_OWNER_MISMATCH'},'DOCUMENT_OWNER_MISMATCH'],
  ]){
    const {calls,result,copy}=await simulate(setups[0],options)();
    assert.equal(copy?.errorCode,expected);assert.equal(result.status,'partial');
    assert.ok(!copy.issuedLinkVerified);assert.ok(!calls.includes('classroom-copy'));
    if(options.reject||options.owner)assert.ok(!calls.includes('entry'));
  }
});
test('read a personal document with the other teacher only on a permission response',async()=>{
  for(const id of ['DOC_HTTP_403','CTA_TEMPLATE_HTTP_404']){
    const next=await simulate(setups[0],{errors:[id]})();
    assert.deepEqual(next.reads,[0,1]);assert.equal(next.copy.issuedLinkVerified,true);
  }
  for(const id of ['DOC_HTTP_429','DOC_HTTP_500']){
    const stop=await simulate(setups[0],{errors:[id]})();
    assert.deepEqual(stop.reads,[0]);assert.equal(stop.copy.errorCode,id);
    assert.deepEqual(stop.calls,['classroom-assignment']);
  }
  const denied=await simulate(setups[0],{errors:['DOC_HTTP_403','DOC_HTTP_404']})();
  assert.deepEqual(denied.reads,[0,1]);assert.equal(denied.copy.errorCode,'DOC_HTTP_404');
});
test('a genuine pending student choice is not a failed mapping, but blocked or mismatched receipts stay blocked',async()=>{
  const url='https://tranhoangduc90.github.io/izone-ai-team-pages/classroom-confirmation/#c14932f5-d3b3-4a85-b800-8812c157d8ae';
  const edit=(d,p)=>{p.paragraph.elements[0].textRun.textStyle.link.url=url;};
  for(const state of ['awaiting_student','ready','blocked','altered','invalid']){
    const confirm=async(event,code,assignment,source)=>{
      assert.equal(source,url);assert.equal(event.doc_id,doc);
      if(state==='blocked')fail('CTA_CONFIRMATION_MAPPING_CONFLICT_REVIEW_REQUIRED');
      return {ok:true,status:'verified',documentId:doc,assignmentCode:code,
        version:state==='altered'?'new':assignment.version,confirmationState:state};
    };
    const {result,copy,calls,owners,logs}=await simulate(setups[1],{edit,confirm})();
    if(['ready','awaiting_student'].includes(state)){
      assert.equal(result.status,'done');assert.equal(copy.confirmationState,state);
      assert.equal(copy.issuedLinkVerified,true);
    }else{
      assert.equal(result.status,'partial');assert.equal(copy.errorCode,state==='altered'?'CTA_ENTRY_MISMATCH':
        state==='invalid'?'CTA_CONFIRMATION_RECEIPT_MISMATCH':'CTA_CONFIRMATION_MAPPING_CONFLICT_REVIEW_REQUIRED');assert.ok(!copy.issuedLinkVerified);
    }
    assert.deepEqual(owners,[]);assert.deepEqual(calls,['classroom-assignment']);
    assert.ok(!JSON.stringify(logs).includes(url));
  }
});

test('Historical Homework layouts have no issued link proof and cannot register a copy',async()=>{
  const natural=['listening_homework','67-listening-natural-dyes',undefined,''];
  const horton=['listening_homework','67-listening-horton-castle',undefined,''];
  const green=['reading_homework','67-reading-green-roofs','/green-roofs',''];
  const dyes='2026-10-18T06:18:20.556Z',castle='2026-10-10T11:24:32.542Z',roofs='2026-10-02T00:25:41.186Z';
  const dyeLines=[['LISTENING - DICTATION'],['LISTENING SKILL-BUILDING EXERCISE'],['TUTOR: So what natural dyes did you look at?']];
  const oldLesson=[['Reading'],['Task','https://e-learning.youpass.vn/practice/reading/7367'],
    ['Writing','https://ducizone.short.gy/writing_lesson_5_dong_y_tuong']];
  const greenLines=(id,extra='')=>[['Green roofs'],['Rooftops covered with grass and plants'],
    ['NHẤN VÀO ĐÂY ĐỂ CHẤM BÀI NGAY',root+'check-now.html?documentId='+id+'&assignmentCode=67-reading-02'+extra],['67-reading-02']];
  for(const [setup,time,lines,ok] of [
    [natural,dyes,dyeLines,true],[horton,castle,oldLesson,true],[green,roofs,greenLines(doc),true],
    [natural,dyes,dyeLines.slice(1),false],[natural,castle,dyeLines,false],
    [natural,dyes,[...dyeLines,['67-listening-another']],false],
    [natural,dyes,[...dyeLines,['NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING']],false],
    [horton,castle,oldLesson.slice(0,2),false],[horton,castle,dyeLines,false],
    [natural,dyes,[...dyeLines,['Unexpected',root+'reading-skills67/extra/']],false],
    [green,roofs,greenLines(doc).slice(1),false],
    [green,roofs,[['Green roofs'],...greenLines(doc).slice(2)],false],
    [green,roofs,greenLines('other_document'),false],[green,roofs,greenLines(doc,'&documentId='+doc),false],
    [green,roofs,[...greenLines(doc),['67-reading-02']],false],
    [green,roofs,[...greenLines(doc),['67-reading-another']],false],
  ]){
    const {result,copy,calls}=await simulate(setup,{published:time,edit(data){
      let startIndex=1;
      data.tabs[0].documentTab.body.content=lines.map(([value,url])=>{
        const content=value+'\n';
        const element={startIndex,paragraph:{elements:[{startIndex,textRun:{content,textStyle:url?{link:{url}}:{}}}]}};
        startIndex+=content.length;
        return element;
      });
    }})();
    assert.equal(result.status,ok?'done':'partial',JSON.stringify({result,copy}));
    assert.equal(result.historicalHomework??0,ok?1:0);
    assert.equal(result.eligible??0,0);
    assert.equal(result.created,0);
    assert.ok(!copy.issuedLinkVerified);
    assert.deepEqual(calls,['classroom-assignment']);
    if(ok)assert.equal(copy.reason,'CTA_HOMEWORK_HISTORICAL_LAYOUT');
    else assert.equal(copy.errorCode,'DOC_CODE_MISMATCH');
  }
});

test('Automatic Green Roofs skips a confirmed teacher before reading or registering the individual copy',async()=>{
  const setup=['reading_homework','67-reading-green-roofs','/green-roofs','reading-skills67/green-roofs/'];
  const readPaused=createPausedLearnerReader({query:async()=>({rows:[]})},[],[{course:'601',student:'301'}]);
  for(const stamp of [published,cutoff]){
    const {result,reads,calls,logs}=await simulate(setup,{published:stamp,readOnly:true,readPaused})();
    assert.equal(result.status,'done',JSON.stringify(result));
    assert.deepEqual(calls,['classroom-assignment']);
    assert.deepEqual(reads,[]);
    const row=logs.find(e=>e.stage==='automatic_classroom_assignment');
    assert.equal(row.teacherCopies,1);
    assert.equal(row.copyCount,1);
    assert.equal(row.pausedCopies,0);
    assert.equal(row.attemptedCopies,0);
  }
});

test('Archived mixed homework is scoped to the inspected copy and cannot issue Reading',async t=>{
  const code='67-reading-the-desolenator',setup=['reading_homework',code,'/the-desolenator',''];
  const time='2026-10-07T01:50:27.870Z',email='student@test.invalid',teacher='teacher@test.invalid';
  const lines=['WRITING - Phân tích đề bài','Writing Lesson 4','CHÈN ĐIỂM GIỮA TRONG SPEAKING',
    'LISTENING - DICTATION','LISTENING SKILL-BUILDING EXERCISE'];
  const original=crypto.hash;
  let expected;
  t.mock.method(crypto,'hash',(algo,key)=>algo==='sha256'&&key===expected?
    '8a769a1d657150bc7e885335ba315c25209d41bf43f7817c1b4d0938c7f76562':original(algo,key));
  async function run(opts={}){
    const state=opts.state??'RETURNED',owner=state==='TURNED_IN'?teacher:email;
    expected=JSON.stringify(['601','801',time,template,'201','301',doc,time,state,email,owner]);
    const submission={id:'201',userId:'301',courseId:'601',courseWorkId:'801',updateTime:time,state,
      assignmentSubmission:{attachments:[{driveFile:{id:doc}}]},...opts.change};
    const {result,copy,calls}=await simulate(setup,{published:time,submission,submitted:state==='TURNED_IN',
      owners:[{emailAddress:owner}],readable:true,...opts,edit(data){
        data.tabs[0].documentTab.body.content=(opts.lines??lines).map(value=>({paragraph:{elements:[{
          textRun:{content:value+'\n',textStyle:opts.href?{link:{url:opts.href}}:{}}
        }]}}));
      }})();
    assert.equal(result.created,0);
    assert.deepEqual(calls,['classroom-assignment']);
    assert.equal(result.historicalHomework??0,opts.ok?1:0,JSON.stringify(copy));
    assert.equal(result.status,opts.ok?'done':'partial');
    if(opts.ok)assert.equal(copy.reason,'CTA_HOMEWORK_HISTORICAL_LAYOUT');
    if(!opts.ok)assert.equal(copy.errorCode,opts.owner==='review'||'erp' in opts?
      'CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW':'DOC_CODE_MISMATCH');
  }
  for(const state of ['TURNED_IN','RETURNED','CREATED'])await run({state,ok:true});
  await run({state:'CREATED',owner:'review'});
  const erp={state:'mapped',classCode:classroom,studentRef:'learner',classId:'90001'};
  for(const patch of [{classCode:'other'},{studentRef:''},{classId:''}])await run({erp:{...erp,...patch}});
  await run({erp:null});
  await run({change:{assignmentSubmission:{attachments:[{link:{}}]}}});
  await run({lines:[...lines,'read','ing'],ok:true});
  await run({state:'TURNED_IN',readable:false});
  await run({state:'RETURNED',readable:false,ok:true});
  await run({owners:[{emailAddress:teacher}]});
  await run({owners:[{emailAddress:email},{emailAddress:teacher}]});
  for(const key of ['id','userId','courseId','courseWorkId','updateTime','state'])await run({change:{[key]:'other'}});
  for(const attachments of [[{driveFile:{id:'other'}}],[{driveFile:{id:doc}},{link:{}}]])
    await run({change:{assignmentSubmission:{attachments}}});
  for(const line of lines)await run({lines:lines.filter(x=>x!==line)});
  for(const line of ['67-reading-03','READING','The Desolenator','TÌNH TRẠNG NỘP BÀI READING'])
    await run({lines:[...lines,line]});
  await run({href:root+'reading-skills67/the-desolenator/'});
});

test('Ordinary inspection receives no issued-copy Drive readers',async()=>{
  let seen;
  await simulate(setups[0],{readOnly:true,inspectOnly:async(event,code,receipt,details)=>{
    seen=details;
    return {status:'eligible',assignmentCode:code,documentId:event.doc_id};
  }})();
  assert.ok(seen);
  for(const key of ['readDocument','readFile','learnerCanRead'])assert.equal(key in seen,false);
});
