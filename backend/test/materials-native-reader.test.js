import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createMaterialsNativeReader} from '../src/reading-listening67/materials-native-reader.js';

test('Native adapter reads only completed, active attempts for the exact student and class', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE SCHEMA assessment;
      CREATE TABLE assessment.term_test_attempt (
        test_slug text, erp_course_class_id bigint, erp_student_contact_id bigint,
        combined_result jsonb, reading_result jsonb, listening_result jsonb,
        reading_submitted_at timestamptz, listening_submitted_at timestamptz, superseded_at timestamptz
      );
      CREATE TABLE assessment.mini_test_result (
        test_slug text, erp_course_class_id bigint, erp_student_contact_id bigint,
        result jsonb, source_submitted_at timestamptz, source_submission_key text
      );
      INSERT INTO assessment.term_test_attempt VALUES
      ('mini-test-lesson-5',1293,63,'{"reading":{"band":5.5},"listening":{"band":6}}',null,null,now(),now(),null),
      ('mini-test-lesson-5',1293,63,'{"reading":{"band":7},"listening":{"band":8}}',null,null,now(),now(),now()),
      ('mini-test-lesson-5',1293,63,'{"reading":{"band":8},"listening":{"band":9}}',null,null,now(),null,null),
      ('mini-test-lesson-5',1293,64,null,'{"band":"<2.5"}','{"band":6.5}',now(),now(),null),
      ('mini-test-lesson-5',1294,63,'{"reading":{"band":7},"listening":{"band":8}}',null,null,now(),now(),null),
      ('term-test-1',1293,63,'{"reading":{"band":9},"listening":{"band":9}}',null,null,now(),now(),null);
      INSERT INTO assessment.mini_test_result VALUES
      ('mini-test-lesson-5',1293,63,'{"reading":{"band":5.5},"listening":{"band":6}}',now(),'same'),
      ('mini-test-lesson-5',1293,63,'{"reading":{"band":9},"listening":{"band":9}}',null,'unsubmitted'),
      ('mini-test-lesson-5',1293,64,'{"reading":{"band":6.5},"listening":{"band":5.5}}',now(),'conflict'),
      ('mini-test-lesson-5',1293,65,'{"reading":{"band":9.5},"listening":{"band":4}}',now(),'invalid');
    `);
    const read = createMaterialsNativeReader(db);
    const exact = {test: 'mini-test-lesson-5', classId: '1293', contactId: '63'};
    assert.deepEqual(await read(exact), {...exact, state: 'complete', reading: 5.5, listening: 6});
    const otherClass = {...exact, classId: '1294'};
    assert.deepEqual(await read(otherClass), {...otherClass, state: 'complete', reading: 7, listening: 8});
    const conflict = {...exact, contactId: '64'};
    assert.deepEqual(await read(conflict), {...conflict, state: 'conflict'});
    const invalid = {...exact, contactId: '65'};
    assert.deepEqual(await read(invalid), {...invalid, state: 'missing'});
  } finally {
    await db.close();
  }
});
