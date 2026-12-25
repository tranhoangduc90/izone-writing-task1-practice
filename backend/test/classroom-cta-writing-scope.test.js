import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const read=name=>readFile(new URL('../../handout-writing67/ops/'+name,import.meta.url),'utf8');

test('Writing scope: fresh approvals, joins, withdrawals and missing evidence are different states',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    CREATE ROLE mapping_app;
    CREATE SCHEMA mapping;
    CREATE TABLE mapping.k67_practice_rooms(class_id bigint,class_code text,membership_observed_at timestamptz,student_ref uuid,label text);
    INSERT INTO mapping.k67_practice_rooms VALUES (3,'IC102',now(),'12345678-abcd-4abc-8def-111111111111','Demo ERP');
    CREATE TABLE mapping.k67_cta_classes(class_id bigint,class_code text,course_id text,membership_observed_at timestamptz);
    CREATE TABLE mapping.student_mapping_review(erp_course_class_id bigint,erp_student_contact_id bigint,
       classroom_course_id text,classroom_user_id text,status text,public_id text,erp_student_name_snapshot text);
    CREATE TABLE mapping.erp_class_membership_snapshot(erp_course_class_id bigint,erp_student_contact_id bigint,
       registration_status text,source_state text,last_seen_at timestamptz);
    CREATE TABLE mapping.reviewer_account(email text,display_name text,google_subject text,status text);
    CREATE TABLE mapping.reviewer_class_access(reviewer_email text,erp_course_class_id bigint);
    CREATE TABLE mapping.reviewer_class_assignment(reviewer_email text,class_name text);
    GRANT USAGE ON SCHEMA mapping TO mapping_app;
    GRANT SELECT ON ALL TABLES IN SCHEMA mapping TO mapping_app;
    INSERT INTO mapping.k67_cta_classes VALUES (1,'IC100','99',now());
    INSERT INTO mapping.student_mapping_review VALUES
      (1,1,'99','123','approved','a','Demo A'),(1,2,'99','124','pending','b','Demo B'),
      (1,3,'99','125','approved','c','Demo C'),(1,4,'199','126','approved','d','Demo D'),
      (1,5,'99','127','approved','e','Demo E'),(1,6,'99','128','approved','f','Demo F');
    INSERT INTO mapping.erp_class_membership_snapshot
      SELECT 1,n,CASE n WHEN 3 THEN 'transferred' WHEN 5 THEN 'cancelled' WHEN 6 THEN 'on_hold' ELSE 'on_going' END,
      'active', membership_observed_at FROM mapping.k67_cta_classes CROSS JOIN generate_series(1,6) n;
    INSERT INTO mapping.reviewer_account VALUES ('t@example.org','Demo','42','active');
    INSERT INTO mapping.reviewer_class_access VALUES ('t@example.org',1);
    INSERT INTO mapping.reviewer_class_assignment VALUES ('t@example.org','IC101');`);
  const query=await read('lesson5-course67-roster.sql');
  async function snapshot(){
    const result=await db.exec(query);
    return result.at(-2).rows[0].json_build_object;
  }
  const people=d=>d.classes.flatMap(c=>c.students.map(s=>s.studentRef));
  let d=await snapshot();
  assert.equal(d.erpPracticeRooms.length,1);
  assert.equal(d.erpPracticeRooms[0].classRef,'IC102');
  assert.equal(d.erpPracticeRooms[0].classroomCourseId,null);
  assert.equal(d.erpPracticeRooms[0].erpPracticeId,'3');
  assert.deepEqual(d.erpPracticeRooms[0].students,[{studentRef:'12345678-abcd-4abc-8def-111111111111',displayName:'Demo ERP'}]);
  assert.deepEqual(people(d),['a']);
  assert.equal(d.membershipComplete,true);
  assert.deepEqual(d.teachers[0].classes,['IC100']);
  await db.exec(`UPDATE mapping.student_mapping_review SET status='approved' WHERE public_id='b';
    INSERT INTO mapping.k67_cta_classes VALUES(2,'IC101','201',now())`);
  d=await snapshot();
  assert.deepEqual(people(d),['a','b']);
  assert.equal(d.membershipComplete,false);
  assert.deepEqual(d.withdrawn.sort(),['c','d','e','f']);
  await db.exec(`INSERT INTO mapping.erp_class_membership_snapshot
       SELECT 2,21,'on_going','active',membership_observed_at FROM mapping.k67_cta_classes WHERE class_id=2;
     UPDATE mapping.erp_class_membership_snapshot SET source_state='missing' WHERE erp_student_contact_id=1;
     DELETE FROM mapping.reviewer_class_access;
     UPDATE mapping.student_mapping_review SET status='revoked' WHERE public_id='b'`);
  d=await snapshot();
  assert.equal(d.membershipComplete,true);
  assert.equal(d.withdrawn,null);
  assert.equal(d.classes.length,2);
  assert.deepEqual(people(d),[]);
  assert.deepEqual(d.teachers[0].classes,['IC101']);
  await db.exec(`DELETE FROM mapping.k67_cta_classes WHERE class_id=1;
    UPDATE mapping.reviewer_account SET status='inactive';
    UPDATE mapping.erp_class_membership_snapshot SET last_seen_at=now()-interval '1 day' WHERE erp_course_class_id=2`);
  d=await snapshot();
  assert.equal(d.classes.length,1);
  assert.equal(d.teachers.length,0);
  assert.equal(d.membershipComplete,false);
});

test('Writing timed practice: replay only missing releases, preserve history and manual closure', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    CREATE SCHEMA term_test;
    CREATE TABLE term_test.content_version(id text PRIMARY KEY,content jsonb);
    CREATE TABLE term_test.release(id text PRIMARY KEY,content_version_id text,class_code text,
       class_name text,portal_class_id bigint,is_open boolean,is_class_started boolean);
    INSERT INTO term_test.content_version VALUES('writing-practice-q51-v1',
      '{"exam":{"contentVersionId":"writing-practice-q51-v1","sections":[{"skill":"writing","durationMs":2400000}]}}');
    INSERT INTO term_test.release VALUES ('writing-practice-q51-class-1','writing-practice-q51-v1','IC100','IC100',1,false,true),
       ('writing-practice-q51-class-3','writing-practice-q51-v1','IC102','IC102',3,true,true);`);
  const query=await read('q51-k67-term-releases.sql');
  const active=[{class_id:1,class_code:'IC100'},{class_id:2,class_code:'IC101'}];
  async function sync(apply,scope=active){
    const sql=query.replaceAll(":'apply'",apply?'TRUE':'FALSE').replaceAll(":'scope'","'"+JSON.stringify(scope)+"'");
    return (await db.exec(sql)).at(-2).rows[0].json_build_object;
  }
  const peek=await sync(false);
  assert.deepEqual(peek.missing,['IC101']);
  assert.deepEqual(peek.inserted,[]);
  assert.deepEqual((await sync(true)).inserted,['IC101']);
  const check=await sync(true);
  assert.deepEqual(check.inserted,[]);
  assert.deepEqual(check.opened,['IC101']);
  assert.deepEqual(check.closed,['IC100']);
  assert.equal((await db.query("SELECT count(*)::int n FROM term_test.release")).rows[0].n,3);
  await assert.rejects(sync(true,[{class_id:2,class_code:'IC200'}]),/IDENTITY_CONFLICT/);
  await db.exec('ROLLBACK');
  await assert.rejects(sync(true,[]),/SCOPE_OR_CONTENT_INVALID/);
  await db.exec('ROLLBACK');
  assert.deepEqual((await sync(false)).closed,['IC100']);
});
