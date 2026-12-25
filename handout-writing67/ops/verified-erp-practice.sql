-- Verified independent practice only. No change to Classroom or assignment permissions.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
CREATE VIEW writing_classroom_access.unpaired_practice WITH (security_barrier=true) AS
WITH active AS (
 SELECT class_id,class_code,membership_observed_at,
        count(*) OVER(PARTITION BY upper(btrim(class_code))) AS n
 FROM mapping.course67_matching_scope
 WHERE course_key='67' AND source_key='erp:course:5' AND active
), unpaired AS (
 SELECT a.* FROM active a
 WHERE n=1 AND class_id>0 AND class_code ~ '^IC[0-9]+$'
 AND membership_observed_at BETWEEN now()-interval '36 hours' AND now()
 AND NOT EXISTS(SELECT 1 FROM mapping.classroom_course_mapping x WHERE x.erp_course_class_id=a.class_id)
 AND NOT EXISTS(SELECT 1 FROM mapping.student_mapping_review x WHERE x.erp_course_class_id=a.class_id)
 AND NOT EXISTS(SELECT 1 FROM mapping.erp_class_membership_snapshot x
   WHERE x.erp_course_class_id=a.class_id AND x.source_state='active'
   AND (x.last_seen_at IS DISTINCT FROM a.membership_observed_at OR nullif(trim(x.registration_status),'') IS NULL))
), verified AS (
 SELECT m.erp_course_class_id AS class_id,r.student_ref,m.erp_student_name_snapshot AS label,i.google_user_id
 FROM mapping.erp_class_membership_snapshot m
 JOIN unpaired a ON a.class_id=m.erp_course_class_id
 JOIN learning.class_student_public_ref r USING(erp_course_class_id,erp_student_contact_id)
 JOIN mapping.student_identity_mapping i USING(erp_student_contact_id)
 WHERE m.source_state='active' AND lower(trim(m.registration_status))='on_going'
 AND nullif(trim(m.erp_student_name_snapshot),'') IS NOT NULL
 AND i.status='approved' AND i.google_user_id ~ '^[1-9][0-9]{0,31}$'
 AND NOT EXISTS(SELECT 1 FROM mapping.student_identity_mapping other
    WHERE other.status='approved' AND other.id<>i.id AND
     (other.google_user_id=i.google_user_id OR other.erp_student_contact_id=i.erp_student_contact_id))
)
SELECT a.class_id,a.class_code, a.membership_observed_at, v.student_ref,v.label,v.google_user_id
FROM unpaired a LEFT JOIN verified v USING(class_id);

REVOKE ALL ON writing_classroom_access.unpaired_practice FROM PUBLIC;
CREATE VIEW mapping.k67_practice_rooms WITH (security_barrier=true) AS
 SELECT class_id,class_code,membership_observed_at,student_ref,label
 FROM writing_classroom_access.unpaired_practice;
REVOKE ALL ON mapping.k67_practice_rooms FROM PUBLIC, mapping_app;
GRANT SELECT ON mapping.k67_practice_rooms TO mapping_app;

CREATE FUNCTION writing_classroom_access.practice_member(text,text,text)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT CASE WHEN count(*)=1 THEN jsonb_build_object('className',min(class_code),'studentRef',min(student_ref::text)) END
 FROM writing_classroom_access.unpaired_practice
 WHERE class_code=$1 AND class_id::text=$2 AND google_user_id=$3 AND student_ref IS NOT NULL
$fn$;
REVOKE ALL ON FUNCTION writing_classroom_access.practice_member(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION writing_classroom_access.practice_member(text,text,text) TO homework_writing_classroom_reader;
COMMIT;
