import assert from 'node:assert/strict';
import {test} from 'node:test';
import crypto from 'node:crypto';
import {createNativeHomeworkCtaAdapter} from '../src/reading-listening67/classroom-cta-native-homework.js';

test('Archived reading requires the original issue, learner, attachment, layout and self link',async t=>{
  const code='67-reading-athletes-and-stress',time='2026-10-09T03:11:24.752Z';
  const original=crypto.hash;
  const fixture=JSON.stringify(['101','202','Demo','template',time]);
  // No real Classroom identifiers in fixtures. Substitute just the pinned snapshot.
  t.mock.method(crypto,'hash',(algorithm,input)=>algorithm==='sha256'&&input===fixture?
    'ecda7b70b9e1969bf7b2dbcfbadc06c28338c371d936583954dc4ca74da16e6a':original(algorithm,input));
  const event={classroom_course_id:'101',coursework_id:'202',student_id:'303',submission_id:'404',
    doc_id:'one_document',class_name:'Demo'};
  const receipt={courseId:'101',courseWorkId:'202',code,created:false};
  const file={driveFile:{id:event.doc_id}};
  const copy={id:'404',userId:'303',state:'RETURNED',courseId:'101',courseWorkId:'202',
    assignmentSubmission:{attachments:[file]}};
  const owner={state:'mapped',classCode:'Demo',classId:'7',studentRef:'8'};
  let calls=0,missingOwner=false;
  const adapter=createNativeHomeworkCtaAdapter({name:'reading_homework',request:()=>{calls++;throw Error('write');},
    settings:{writeNotBefore:'2026-11-15T00:00:00Z',lessons:[{code,route:'/athletes-and-stress'}]},
    resolveLegacyOwner:async args=>{
      assert.deepEqual(args,{courseId:'101',googleUserId:'303'});
      return missingOwner?undefined:owner;
    }});
  const href='https://tranhoangduc90.github.io/izone-ai-team-pages/check-now.html?documentId=one_document&assignmentCode=67-reading-03';
  const lines=[['Athletes and stress'],['It isn’t easy being a professional athlete. More text.'],
    ['NHẤN VÀO ĐÂY ĐỂ CHẤM BÀI NGAY',href],['67-reading-03']];
  const details={beforeRollout:true,sourceVersion:time,templateDocumentId:'template',
    readClassroom:async path=>{assert.equal(path,'courses/101/courseWork/202/studentSubmissions/404');return copy;},
    readDocument:async()=>{
      let startIndex=1;
      const content=lines.map(([value,url])=>{
        const textRun={content:value+'\n',textStyle:url?{link:{url}}:{}};
        const p={startIndex,paragraph:{elements:[{startIndex,textRun}]}};
        startIndex+=textRun.content.length;
        return p;
      });
      return {documentId:event.doc_id,revisionId:'rev',tabs:[{tabProperties:{tabId:'t1'},documentTab:{body:{content}}}]};
    }};
  const inspect=()=>adapter.inspectIssuedCopy(event,code,receipt,details);
  const bad=()=>assert.rejects(inspect(),{code:'DOC_CODE_MISMATCH'});
  for(const state of ['RETURNED','CREATED']){
    copy.state=state;
    assert.deepEqual(await inspect(),{documentId:event.doc_id,status:'historical',assignmentCode:code});
  }
  for(const [object,changes] of [
    [copy,{id:'wrong',courseId:'wrong',courseWorkId:'wrong',userId:'wrong',state:'TURNED_IN'}],
    [owner,{state:'review',classCode:'other',classId:'',studentRef:''}],
    [event,{class_name:'other',student_id:'',submission_id:''}],
    [details,{templateDocumentId:'other',sourceVersion:'2026-10-09T03:11:24.753Z',beforeRollout:false}],
    [receipt,{created:true}], [lines[0],{0:'Other'}],[lines[1],{0:'It isn’t easy'}],
    [lines[2],{1:href+'&x=1'}],[lines[3],{0:'67-reading-02'}],
    [copy.assignmentSubmission,{attachments:[file,file]}],[file.driveFile,{id:'other'}],
  ])for(const [key,v] of Object.entries(changes)){const prev=object[key];object[key]=v;await bad();object[key]=prev;}
  missingOwner=true;await bad();missingOwner=false;
  const read=details.readClassroom,resolve=async()=>undefined;
  details.readClassroom=resolve;
  await bad();
  details.readClassroom=read;
  for(const [obj,key] of [[copy,'assignmentSubmission'],[copy.assignmentSubmission,'attachments'],[file,'driveFile']]){
    const prev=obj[key];delete obj[key];await bad();obj[key]=prev;
  }
  for(const line of [['67-reading-03'],['67-listening-other'],['NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING']]){
    lines.push(line);await bad();lines.pop();
  }
  for(const url of [href.replace('one_document','wrong'),href.replace('03','04'),href.replace('https','http')]){
    lines[2][1]=url;await bad();
  }
  assert.equal(calls,0);
});
