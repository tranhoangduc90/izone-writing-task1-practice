-- Only in the isolated Writing practice database. No update of existing versions.
BEGIN;
SET LOCAL statement_timeout = '10s';
SELECT pg_advisory_xact_lock(hashtext('writing-practice-subject-choices-release'));
SELECT set_config('practice.expected', :'expected', true) IS NOT NULL;
DO $install$
DECLARE
 body jsonb := current_setting('practice.expected')::jsonb;
BEGIN
 IF current_database() <> 'writing_practice_q51' OR NOT EXISTS (
  SELECT 1 FROM term_test.content_version WHERE id='writing-practice-q51-v1'
 ) OR (body#>>'{exam,contentVersionId}') IS DISTINCT FROM 'writing-practice-subject-choices-v1'
   OR (body#>>'{exam,sections,0,durationMs}') IS DISTINCT FROM '1800000'
   OR (body#>>'{exam,sections,0,skill}') IS DISTINCT FROM 'writing'
   OR jsonb_array_length(body#>'{exam,sections}') IS DISTINCT FROM 1 THEN
   RAISE EXCEPTION 'SUBJECT_CHOICES_ISOLATION_REQUIRED';
 END IF;
 INSERT INTO term_test.content_version(id,title,content)
 VALUES (body#>>'{exam,contentVersionId}',body#>>'{exam,title}',body)
 ON CONFLICT (id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM term_test.content_version WHERE id='writing-practice-subject-choices-v1' AND content=body)
   THEN RAISE EXCEPTION 'SUBJECT_CHOICES_CONTENT_CONFLICT'; END IF;
END
$install$;
COMMIT;
