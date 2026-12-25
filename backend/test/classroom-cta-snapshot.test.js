import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inspectSnapshot} from '../src/reading-listening67/classroom-cta-snapshot.js';
const hash=a=>createHash('sha256').update(JSON.stringify(a)).digest('hex');
const c={beforeRollout:true,readOnly:true,course:'1',work:'2',version:'3',template:'4',id:'5',user:'6',document:'7',product:'reading_homework',code:'8',error:'DOC_CODE_MISMATCH'};
function fixture(state='RETURNED',owner='a'){
  const copy={courseId:'1',courseWorkId:'2',id:'5',userId:'6',assignmentSubmission:{attachments:[{driveFile:{id:'7'}}]},state,updateTime:'when'};
  const file={id:'7',trashed:false,mimeType:'application/vnd.google-apps.document',owners:[{emailAddress:owner}]};
  const student={userId:'6',profile:{id:'6',emailAddress:'A'}};
  const run={textRun:{content:'old',textStyle:{link:{url:'x'}}}};
  const cell={content:[{paragraph:{elements:[run]}}]};
  const tab={tabProperties:{tabId:'t'},documentTab:{body:{content:[{table:{tableRows:[{tableCells:[cell]}]}}]}}};
  const doc={documentId:'7',revisionId:'r',tabs:[tab]};
  const known=new Map([[hash(['1','2','3','4','5','6','7','reading_homework','8','DOC_CODE_MISMATCH']),hash(['when',state,'a',owner,['t',['old','x'],[]]])]]);
  const read={classroom:async (url,opts)=>{
    if(url==='courses/1/students/6'){assert.deepEqual(opts,{fields:'userId,profile(id,emailAddress)'});return student;}
    assert.equal(url,'courses/1/courseWork/2/studentSubmissions/5');return copy;
  },file:async id=>{assert.equal(id,'7');return file;},document:async id=>{assert.equal(id,'7');return doc;},
  canRead:async (id,email)=>{assert.deepEqual([id,email,state],['7','a','TURNED_IN']);return true;}};
  return {copy,student,file,doc,run,read,tab,check:()=>inspectSnapshot(c,read,known),known};
}
test('exact historical read only',async()=>{
 const f=fixture();
 assert.equal(await f.check(),true);
 for(const k of [...Object.keys(c),'target']){
  assert.equal(await inspectSnapshot({...c,[k]:k==='target'?{}:'different'},null,f.known),false,k);
 }
 assert.equal(await fixture('TURNED_IN','teacher').check(),true);
 assert.equal(await fixture('TURNED_IN').check(),false);
 assert.equal(await fixture('RETURNED','teacher').check(),false);
 const g=fixture('TURNED_IN','teacher');g.read.canRead=async()=>1;assert.equal(await g.check(),false);
});
test('changed evidence must keep review',async()=>{
 for(const [k,names] of Object.entries({copy:'courseId courseWorkId id userId state updateTime',file:'id trashed mimeType',student:'userId',doc:'documentId revisionId'})){
  for(const key of names.split(' ')){const f=fixture();f[k][key]='';assert.equal(await f.check(),false,key);}
 }
 for(const edit of [
  f=>f.student.profile.id='x',f=>f.student.profile.emailAddress='b',f=>f.file.owners.push({}),
  f=>delete f.copy.assignmentSubmission.attachments[0].driveFile,
  f=>delete f.run.textRun.textStyle.link,f=>delete f.run.textRun.textStyle,
  f=>f.copy.assignmentSubmission.attachments.push({}),f=>f.copy.assignmentSubmission.attachments[0].driveFile.id='other',
  f=>f.run.textRun.content='new',f=>f.run.textRun.textStyle.link.url='changed',f=>f.tab.tabProperties.tabId='new',
  f=>f.tab.childTabs=[fixture().tab],f=>f.file.trashed=true
 ]){const f=fixture();edit(f);assert.equal(await f.check(),false,String(edit));}
});
test('non-text run in a paragraph',async()=>{
  const f=fixture();
  f.tab.documentTab.body.content.push({paragraph:{elements:[{inlineObjectElement:{}}]}});
  assert.equal(await f.check(),true);
});
