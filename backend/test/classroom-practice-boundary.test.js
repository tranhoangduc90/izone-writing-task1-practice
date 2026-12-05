import test from 'node:test';
import assert from 'node:assert/strict';
import {createPracticeMappingAuthority} from '../src/reading-listening67/classroom-practice-mapping.js';
import {practiceBoundaryDigest} from '../src/reading-listening67/classroom-practice-boundary.js';

const tab='t.qa',selected=[{start:1,end:5}];
const run=(start,text,textStyle={})=>({startIndex:start,endIndex:start+text.length,textRun:{content:text,textStyle}});
function document(elements){
 return{documentId:'fixture',revisionId:'before',tabs:[{tabProperties:{tabId:tab},documentTab:{
  body:{content:[{startIndex:1,endIndex:8,paragraph:{elements,paragraphStyle:{keepLinesTogether:true}}}]},
 }}]};
}
test('practice boundary recognizes Google run splits, but detects learner edits and styles outside the exact button',()=>{
 const before=document([run(1,'READ\nQ\n')]);
 const after=document([run(1,'READ',{link:{url:'https://example.test/reading-practice/'},underline:false}),run(5,'\n'),run(6,'Q\n')]);
 after.revisionId='after';
 const baseline=practiceBoundaryDigest(before,tab,selected);
 assert.equal(practiceBoundaryDigest(after,tab,selected),baseline);
 const target=after.tabs[0].documentTab.body.content[0].paragraph.elements;
 target[1].textRun.textStyle.underline=true;
 assert.notEqual(practiceBoundaryDigest(after,tab,selected),baseline);
 delete target[1].textRun.textStyle.underline;
 target[2].textRun.content='A\n';
 assert.notEqual(practiceBoundaryDigest(after,tab,selected),baseline);
 target[2].textRun.content='Q\n';
 target[0].textRun.textStyle.bold=true;
 assert.notEqual(practiceBoundaryDigest(after,tab,selected),baseline);
});

test('practice ERP authority only uses a uniquely approved active class and student match',async()=>{
 const source={courseId:'892026875384',googleUserId:'10100000000001',email:'fixture@example.test'};
 let rows=[[]],queries=[];
 const authorize=createPracticeMappingAuthority({pool:{async query(_sql,params){queries.push(params);return{rows:rows.shift()};}}});
 assert.deepEqual(await authorize(source),{state:'unmapped'});
 assert.equal(queries.length,1);

 rows=[[{status:'approved',erp_course_class_id:'1370',approved_references:'2'}]];
 assert.deepEqual(await authorize(source),{state:'review'});

 const approved=[{status:'approved',erp_course_class_id:'1370',approved_references:'1'}];
 rows=[approved,[]];
 assert.deepEqual(await authorize(source),{state:'review'});
 rows=[approved,[{student_ref:'fixture-student',class_code:'IC-TEST'}]];
 assert.deepEqual(await authorize(source),{state:'mapped',classId:'1370',classCode:'IC-TEST',studentRef:'fixture-student'});
 assert.deepEqual(queries.at(-1),[source.courseId,'1370',source.googleUserId,source.email,'approved']);
 await assert.rejects(authorize(source),{code:'CTA_PRACTICE_MAPPING_UNAVAILABLE'});
});
