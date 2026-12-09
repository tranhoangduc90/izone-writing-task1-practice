const query = `SELECT decision FROM assessment_support.learner_classification
  WHERE test_slug=$1 AND erp_course_class_id=$2 AND erp_student_contact_id=$3`;

export function createLearnerSupportReader(db) {
  return async function readClassification(subject, {signal} = {}) {
    signal?.throwIfAborted();
    const {rows} = await db.query(query,[subject.test,subject.classId,subject.contactId]);
    signal?.throwIfAborted();
    const decision = rows[0]?.decision ?? 'pending';
    if (rows.length > 1 || !['standard','needs_support','pending','conflict'].includes(decision)) {
      throw new Error('LEARNER_SUPPORT_PROJECTION_INVALID');
    }
    return {...subject,decision};
  };
}
