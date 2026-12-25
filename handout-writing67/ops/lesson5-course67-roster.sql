-- Run in mapping_db as mapping_app. This only reads the verified ERP/mapping snapshot.
BEGIN READ ONLY;
SET LOCAL ROLE mapping_app;
SET LOCAL statement_timeout = '12s';
WITH classes AS (
  SELECT class_id, class_code, membership_observed_at, course_id AS classroom_course_id
  FROM mapping.k67_cta_classes
), students AS (
  SELECT DISTINCT c.class_code, student.public_id::text AS student_ref,
         student.erp_student_name_snapshot AS display_name
  FROM classes c
  JOIN mapping.student_mapping_review student ON student.erp_course_class_id = c.class_id
  JOIN mapping.erp_class_membership_snapshot member
    ON member.erp_course_class_id = c.class_id
   AND member.erp_student_contact_id = student.erp_student_contact_id
  WHERE student.classroom_course_id=c.classroom_course_id AND student.status = 'approved' AND student.classroom_user_id IS NOT NULL
    AND member.source_state = 'active' AND lower(trim(member.registration_status)) = 'on_going'
), incomplete AS (
    SELECT 1 FROM classes c
    WHERE NOT EXISTS (
       SELECT 1 FROM mapping.erp_class_membership_snapshot e
       WHERE e.erp_course_class_id = c.class_id)
       OR EXISTS (
       SELECT 1 FROM mapping.erp_class_membership_snapshot e
       WHERE e.erp_course_class_id = c.class_id AND e.source_state = 'active'
         AND (e.last_seen_at IS DISTINCT FROM c.membership_observed_at
              OR nullif(trim(e.registration_status), '') IS NULL))
), teachers AS (
  SELECT account.email, account.display_name, account.google_subject,
         array_agg(DISTINCT c.class_code ORDER BY c.class_code) AS class_refs
  FROM mapping.reviewer_account account
  JOIN classes c ON (
    EXISTS (SELECT 1 FROM mapping.reviewer_class_access access
            WHERE access.reviewer_email = account.email AND access.erp_course_class_id = c.class_id)
    OR EXISTS (SELECT 1 FROM mapping.reviewer_class_assignment assignment
               WHERE assignment.reviewer_email = account.email
                 AND upper(trim(assignment.class_name)) = upper(trim(c.class_code)))
  )
  WHERE account.status = 'active' AND nullif(trim(account.google_subject), '') IS NOT NULL
  GROUP BY account.email, account.display_name, account.google_subject
)
SELECT json_build_object(
  'course', '67',
  'erpPracticeRooms', coalesce((SELECT json_agg(json_build_object(
    'classRef', e.class_code, 'className', e.class_code,
    'erpPracticeId',e.class_id::text, 'classroomCourseId',NULL,
    'practiceObservedAt',e.membership_observed_at,'students',e.students
  ) ORDER BY e.class_code) FROM (
    SELECT class_id,class_code,membership_observed_at,
      coalesce(json_agg(json_build_object('studentRef',student_ref,'displayName',label)
        ORDER BY label,student_ref) FILTER (WHERE student_ref IS NOT NULL),'[]'::json) AS students
    FROM mapping.k67_practice_rooms GROUP BY class_id,class_code,membership_observed_at
  ) e),'[]'::json),
  'observedAt', (SELECT min(membership_observed_at) FROM classes),
  -- A withdrawn student is represented by a state change, not a missing
  -- source snapshot. Never replace an entire roster from a partial refresh.
  'membershipComplete', NOT EXISTS (SELECT FROM incomplete),
  -- On an incomplete source, only positive evidence of a withdrawal can
  -- remove a previously granted student. Do not treat missing rows as proof.
  'withdrawn', CASE WHEN EXISTS (SELECT FROM incomplete) THEN (
    SELECT coalesce(json_agg(DISTINCT p.public_id::text), '[]'::json)
    FROM classes c
    JOIN mapping.student_mapping_review p ON p.erp_course_class_id = c.class_id
    LEFT JOIN mapping.erp_class_membership_snapshot m
      ON m.erp_course_class_id = c.class_id AND m.erp_student_contact_id = p.erp_student_contact_id
    WHERE p.public_id IS NOT NULL AND (
      p.status <> 'approved' OR p.classroom_course_id IS DISTINCT FROM c.classroom_course_id
      OR p.classroom_user_id IS NULL OR m.source_state = 'missing'
      OR (m.last_seen_at = c.membership_observed_at AND lower(trim(m.registration_status))
           IN ('dropped','on_hold','cancelled','transferred')))
  ) END,
  'classes', coalesce((SELECT json_agg(json_build_object(
    'classRef', c.class_code, 'className', c.class_code,
    'classroomCourseId', c.classroom_course_id,
    'students', coalesce((SELECT json_agg(json_build_object(
      'studentRef', s.student_ref, 'displayName', s.display_name) ORDER BY s.display_name, s.student_ref)
      FROM students s WHERE s.class_code = c.class_code), '[]'::json)) ORDER BY c.class_code) FROM classes c), '[]'::json),
  'teachers', coalesce((SELECT json_agg(json_build_object('email', email, 'displayName', display_name,
    'subject', google_subject, 'classes', class_refs) ORDER BY email) FROM teachers), '[]'::json)
);
ROLLBACK;
