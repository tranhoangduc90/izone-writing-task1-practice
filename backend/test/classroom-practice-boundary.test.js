import test from 'node:test';
import assert from 'node:assert/strict';
import {createPracticeMappingAuthority} from '../src/reading-listening67/classroom-practice-mapping.js';
import {createClassroomMappingAuthority} from '../src/reading-listening67/classroom-mapping-authority.js';
import {PGlite} from '@electric-sql/pglite';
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

test('Mapping authority verifies active membership and exact Classroom/Google identity in PostgreSQL',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`CREATE SCHEMA mapping;
  CREATE TABLE mapping.classroom_course_mapping (classroom_course_id text,erp_course_class_id bigint,status text,erp_class_name_snapshot text);
  CREATE TABLE mapping.student_mapping_review (classroom_course_id text,erp_course_class_id bigint,erp_student_contact_id bigint,
   status text,classroom_user_id text,classroom_email_snapshot text,public_id uuid);
  CREATE TABLE mapping.student_identity_mapping (erp_student_contact_id bigint,status text,google_user_id text,google_email_snapshot text);
  CREATE TABLE mapping.erp_class_membership_snapshot (erp_course_class_id bigint,erp_student_contact_id bigint,source_state text,registration_status text);
  INSERT INTO mapping.classroom_course_mapping VALUES ('892026875384',1370,'approved','CS-TEST');
  INSERT INTO mapping.student_mapping_review VALUES
   ('892026875384',1370,901,'approved','10100000000001','Learner@example.test','11111111-1111-4111-8111-111111111111');
  INSERT INTO mapping.student_identity_mapping VALUES (901,'approved','10100000000001','learner@example.test');
  INSERT INTO mapping.erp_class_membership_snapshot VALUES (1370,901,'active','on_going');`);
 const authority=createClassroomMappingAuthority({pool:db});
 await authority.ready();
 const courseId='892026875384',googleUserId='10100000000001',email='learner@example.test';
 const input={courseId,googleUserId,email};
 const mapped={state:'mapped',classId:'1370',classCode:'CS-TEST',studentRef:'11111111-1111-4111-8111-111111111111'};
 assert.deepEqual(await authority.course(courseId),{state:'mapped',classId:'1370'});
 assert.deepEqual(await authority.learner(input),mapped);
 assert.deepEqual(await authority.learner({courseId,googleUserId}),mapped);
 assert.deepEqual(await authority.learner({...input,email:'wrong@example.test'}),{state:'review'});
 assert.deepEqual(await authority.learner({...input,googleUserId:'10100000000002'}),{state:'review'});
 await db.exec("UPDATE mapping.erp_class_membership_snapshot SET source_state='inactive'");
 assert.deepEqual(await authority.learner(input),{state:'review'});
 await db.exec("UPDATE mapping.erp_class_membership_snapshot SET source_state='active'");
 await db.exec("UPDATE mapping.student_identity_mapping SET google_email_snapshot='different@example.test'");
 assert.deepEqual(await authority.learner({courseId,googleUserId}),{state:'review'});
 await db.exec("INSERT INTO mapping.classroom_course_mapping VALUES ('892026875385',1370,'approved','CS-TEST')");
 assert.deepEqual(await authority.course(courseId),{state:'review'});
 assert.deepEqual(await authority.learner(input),{state:'review'});
 assert.deepEqual(await authority.learner({...input,courseId:'892026875386'}),{state:'unmapped'});
});
