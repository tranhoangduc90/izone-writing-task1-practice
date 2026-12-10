export const latestCompleteK67Policy = 'latest-complete-k67-v1';

const query = `SELECT decision FROM assessment_support.learner_classification
  WHERE test_slug=$1 AND erp_course_class_id=$2 AND erp_student_contact_id=$3`;

const latestCompleteQuery = `WITH verified AS (
  SELECT decision FROM assessment_support.k67_classification
  WHERE policy_version=$1 AND erp_course_class_id=$2 AND erp_student_contact_id=$3 AND active
)
SELECT decision FROM verified
UNION ALL
SELECT decision FROM assessment_support.learner_classification
WHERE test_slug='mini-test-lesson-5' AND erp_course_class_id=$2 AND erp_student_contact_id=$3
  AND NOT EXISTS (SELECT 1 FROM verified)`;

const effectiveQuery = `SELECT decision FROM assessment_support.k67_effective_classification
  WHERE $1 = 'latest-complete-k67-v1' AND erp_course_class_id=$2 AND erp_student_contact_id=$3`;

export function createLearnerSupportReader(db, {useTeacherDecisions = false} = {}) {
  const readLatest = useTeacherDecisions ? effectiveQuery : latestCompleteQuery;
  return async function readClassification(subject, {signal} = {}) {
    signal?.throwIfAborted();
    const sql = subject.test === latestCompleteK67Policy ? readLatest : query;
    const {rows} = await db.query(sql, [subject.test, subject.classId, subject.contactId]);
    signal?.throwIfAborted();
    const decision = rows[0]?.decision ?? 'pending';
    if (rows.length > 1 || !['standard','needs_support','pending','conflict'].includes(decision)) {
      throw new Error('LEARNER_SUPPORT_PROJECTION_INVALID');
    }
    return {...subject,decision};
  };
}
