import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createLearnerSupportReader} from '../src/reading-listening67/learner-support-reader.js';

const schema = `
 CREATE SCHEMA assessment;
 CREATE TABLE assessment.term_test_attempt (
   id bigserial PRIMARY KEY,test_slug text,erp_course_class_id bigint,erp_student_contact_id bigint,
   combined_result jsonb,reading_result jsonb,listening_result jsonb,reading_submitted_at timestamptz,
   listening_submitted_at timestamptz,superseded_at timestamptz
 );
 CREATE TABLE assessment.mini_test_result (
   id bigserial PRIMARY KEY,test_slug text,erp_course_class_id bigint,erp_student_contact_id bigint,
   result jsonb,source_submitted_at timestamptz,source_submission_key text
 );
`;
const ddl=await readFile(new URL('../../docs/migrations/2026-12-09-k67-learning-support.sql',import.meta.url),'utf8');
const scope={test:'mini-test-lesson-5',classId:'1293',contactId:'63'};
const result=(reading,listening)=>JSON.stringify({reading:{band:reading},listening:{band:listening}});
const cbt=(db,subject,reading,listening,complete=true)=>db.query(`
 INSERT INTO assessment.term_test_attempt(test_slug,erp_course_class_id,erp_student_contact_id,
 combined_result,reading_submitted_at,listening_submitted_at)
 VALUES($1,$2,$3,$4::jsonb,now(),CASE WHEN $5 THEN now() END) RETURNING id
`,[subject.test,subject.classId,subject.contactId,result(reading,listening),complete]);
const paper=(db,subject,reading,listening,receipt='paper-receipt')=>db.query(`
 INSERT INTO assessment.mini_test_result(test_slug,erp_course_class_id,erp_student_contact_id,
 result,source_submitted_at,source_submission_key)
 VALUES($1,$2,$3,$4::jsonb,now(),$5) RETURNING id
`,[subject.test,subject.classId,subject.contactId,result(reading,listening),receipt]);

test('Mini Test updates only this learner and class after both scores are graded',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(schema);
  const seeded=await cbt(db,{...scope,contactId:'68'},5.5,6);
  await db.exec(ddl);
  await db.exec(ddl);
  const read=createLearnerSupportReader(db);
  const decision=async subject=>(await read(subject)).decision;
  assert.equal(await decision(scope),'pending');
  const inserted=await cbt(db,scope,5.5,6,false);
  const id=inserted.rows[0].id;
  assert.equal(await decision(scope),'pending');
  await db.query('UPDATE assessment.term_test_attempt SET listening_submitted_at=now() WHERE id=$1',[id]);
  assert.equal(await decision(scope),'needs_support');
  assert.equal(await decision({...scope,classId:'1294'}),'pending');
  await cbt(db,{...scope,classId:'1294'},5.5,6.5);
  assert.equal(await decision({...scope,classId:'1294'}),'standard');
  assert.equal(await decision(scope),'needs_support');
  await cbt(db,{...scope,test:'term-test-1'},3,3);
  assert.equal(await decision({...scope,test:'term-test-1'}),'pending');
  const duplicate=await paper(db,scope,5.5,6);
  assert.equal(await decision(scope),'needs_support');
  await db.query('UPDATE assessment.mini_test_result SET result=$2::jsonb WHERE id=$1',[duplicate.rows[0].id,result(6.5,8)]);
  assert.equal(await decision(scope),'conflict');
  await db.query('UPDATE assessment.term_test_attempt SET superseded_at=now() WHERE id=$1',[id]);
  assert.equal(await decision(scope),'standard');
  await db.query('UPDATE assessment.mini_test_result SET erp_course_class_id=1300 WHERE id=$1',[duplicate.rows[0].id]);
  assert.equal(await decision(scope),'pending');
  assert.equal(await decision({...scope,classId:'1300'}),'standard');
  await paper(db,{...scope,contactId:'64'},0,9);
  assert.equal(await decision({...scope,contactId:'64'}),'needs_support');
  await paper(db,{...scope,contactId:'65'},9.5,0);
  assert.equal(await decision({...scope,contactId:'65'}),'pending');
  await paper(db,{...scope,contactId:'66'},5,5,null);
  assert.equal(await decision({...scope,contactId:'66'}),'pending');
  const prior={...scope,contactId:'68'};
  assert.equal(await decision(prior),'pending');
  await db.query('SELECT assessment_support.refresh_k67_classification($1,$2)',[prior.classId,prior.contactId]);
  assert.equal(await decision(prior),'needs_support');
  await db.query('DELETE FROM assessment.term_test_attempt WHERE id=$1',[seeded.rows[0].id]);
  assert.equal(await decision(prior),'pending');
  const cols=(await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema='assessment_support' AND table_name='learner_classification'")).rows;
  assert.ok(cols.every(({column_name})=>!['reading','listening','average'].includes(column_name)));
  await db.exec(`
    CREATE ROLE learner_support_fixture_reader NOLOGIN;
    GRANT USAGE ON SCHEMA assessment_support TO learner_support_fixture_reader;
    GRANT SELECT ON assessment_support.learner_classification TO learner_support_fixture_reader;
    SET ROLE learner_support_fixture_reader;
  `);
  assert.equal(await decision({...scope,classId:'1294'}),'standard');
  await assert.rejects(db.query('SELECT count(*) FROM assessment.term_test_attempt'),{code:'42501'});
  await assert.rejects(db.query("UPDATE assessment_support.learner_classification SET decision='standard'"),{code:'42501'});
  await db.exec('RESET ROLE');
});
