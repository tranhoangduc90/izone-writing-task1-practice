import assert from 'node:assert/strict';
import { createWritingHomeworkCatalog } from '../src/reading-listening67/classroom-cta-writing-homework.js';
import { findFastFoodHomeworkCode, findWritingHomeworkCode, writingHomeworkCatalog }
  from '../src/reading-listening67/classroom-cta-adapters.js';

const lessons = ['hw-writing-67-fast-food-analysis', 'hw-writing-67-fast-food-brainstorm'];
const introduction = 'hw-writing-67-fast-food';
const paragraph = text => ({paragraph:{elements:[text.slice(0,8), text.slice(8)+'\n'].map(content=>({textRun:{content}}))}});
const doc = (...codes) => ({tabs:[{childTabs:[{documentTab:{body:{content:[
  {table:{tableRows:[{tableCells:[{content:codes.map(paragraph)}]}]}},
]}}}]}]});
const calls = [];
const submit = async body => {
  calls.push(body);
  return body.operation === 'register_writing'
    ? {ok:true, status:'registered', assignmentId:'id-'+body.assignmentCode, contentVersion:1}
    : {ok:true, status:'verified', documentId:body.event.doc_id,
       registrations:[{assignmentCode:body.assignmentCode,status:'verified'}]};
};
const options = {readOnly:false, scopes:[], writeAllScopes:true};
const {policies:[old,current]} = createWritingHomeworkCatalog({submit, fastFood:options,
  homework:{...options,assignmentCodes:lessons}, rollout:'legacy'});
const defaultPolicy = createWritingHomeworkCatalog({submit,homework:options}).policies[0];
for (const code of lessons) {
  const template = doc('67-reading-athletes-and-stress','  '+code+' ', '67-listening-horton-castle');
  assert.equal(findFastFoodHomeworkCode(template),null);
  assert.equal(findWritingHomeworkCode(template),code);
  assert.deepEqual(current.findCodes(template),[code]);
  assert.equal(writingHomeworkCatalog[code].namespace,'writing_homework');
  assert.equal(old.accepts(code),false);
  assert.equal(defaultPolicy.accepts(code),false);
  assert.throws(()=>current.findCodes(doc(code,code)),/CODE_AMBIGUOUS/);
  assert.throws(()=>current.findCodes(doc('text '+code)),/CODE_AMBIGUOUS/);
  assert.throws(()=>old.findCode(doc('text '+code)),/CODE_AMBIGUOUS/);
  assert.equal(old.findCode(doc(code,introduction)),introduction);
  const scope = {courseId:'100',courseWorkId:'200',assignmentCode:code,
    templateDocumentId:'template',sourceVersion:'version',readOnly:false};
  const receipt = await current.registerAssignment(scope);
  const event = {doc_id:'copy',classroom_course_id:scope.courseId};
  await current.registerCopy(event,code,receipt);
  assert.deepEqual(calls.splice(0),[
    {operation:'register_writing',...scope},
    {operation:'register_writing_copy',event,assignmentCode:code,assignmentId:'id-'+code,contentVersion:1},
  ]);
}
assert.deepEqual(current.findCodes(doc(...lessons)),lessons);
assert.equal(old.findCode(doc(introduction)),introduction);
assert.equal(old.findCode(doc('other text')),null);
assert.throws(()=>old.findCode(doc(introduction,introduction)),/CODE_AMBIGUOUS/);
assert.throws(()=>old.findCode(doc(introduction+'-unknown')),/CODE_AMBIGUOUS/);
assert.throws(()=>current.findCodes(doc(lessons[0],lessons[1],lessons[1])),/CODE_AMBIGUOUS/);
