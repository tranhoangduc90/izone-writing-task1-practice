-- Lives in the Mini Test database. Homework reads the projection, not the source marks.
CREATE SCHEMA IF NOT EXISTS assessment_support;
CREATE TABLE IF NOT EXISTS assessment_support.learner_classification (
  test_slug text NOT NULL,
  erp_course_class_id bigint NOT NULL CHECK (erp_course_class_id > 0),
  erp_student_contact_id bigint NOT NULL CHECK (erp_student_contact_id > 0),
  decision text NOT NULL CHECK (decision IN ('standard','needs_support','pending','conflict')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(test_slug,erp_course_class_id,erp_student_contact_id)
);

CREATE OR REPLACE FUNCTION assessment_support.k67_band(value text)
RETURNS numeric LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog AS $function$
  SELECT CASE
    WHEN value = '<2.5' THEN 2::numeric
    WHEN value ~ '^[0-9]([.][05])?$' AND value !~ '^9[.]5$' THEN value::numeric
  END;
$function$;

CREATE OR REPLACE FUNCTION assessment_support.refresh_k67_classification(
  p_class bigint,p_contact bigint
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $function$
DECLARE current_decision text;
BEGIN
  IF p_class IS NULL OR p_contact IS NULL OR p_class < 1 OR p_contact < 1 THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('k67-mini-support:' || p_class || ':' || p_contact,0));
  WITH raw AS (
    SELECT COALESCE(a.combined_result->'reading', a.reading_result)->>'band' AS reading,
           COALESCE(a.combined_result->'listening', a.listening_result)->>'band' AS listening
    FROM assessment.term_test_attempt a
    WHERE a.test_slug='mini-test-lesson-5'
      AND a.erp_course_class_id=p_class AND a.erp_student_contact_id=p_contact
      AND a.reading_submitted_at IS NOT NULL AND a.listening_submitted_at IS NOT NULL
      AND a.superseded_at IS NULL
    UNION ALL
    SELECT p.result->'reading'->>'band',p.result->'listening'->>'band'
    FROM assessment.mini_test_result p
    WHERE p.test_slug='mini-test-lesson-5'
      AND p.erp_course_class_id=p_class AND p.erp_student_contact_id=p_contact
      AND p.source_submitted_at IS NOT NULL AND p.source_submission_key IS NOT NULL
  ), decoded AS (
    SELECT assessment_support.k67_band(reading) AS reading, assessment_support.k67_band(listening) AS listening
    FROM raw
  ), pairs AS (
    SELECT DISTINCT reading,listening FROM decoded WHERE reading IS NOT NULL AND listening IS NOT NULL
  )
  SELECT CASE count(*)
    WHEN 0 THEN 'pending'
    WHEN 1 THEN CASE WHEN min(reading+listening)<12 THEN 'needs_support' ELSE 'standard' END
    ELSE 'conflict'
  END INTO current_decision FROM pairs;

  INSERT INTO assessment_support.learner_classification
    (test_slug,erp_course_class_id,erp_student_contact_id,decision)
  VALUES ('mini-test-lesson-5',p_class,p_contact,current_decision)
  ON CONFLICT (test_slug,erp_course_class_id,erp_student_contact_id) DO UPDATE
    SET decision=EXCLUDED.decision,updated_at=clock_timestamp()
    WHERE learner_classification.decision IS DISTINCT FROM EXCLUDED.decision;
END;
$function$;

CREATE OR REPLACE FUNCTION assessment_support.k67_grade_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.test_slug='mini-test-lesson-5' THEN
      PERFORM assessment_support.refresh_k67_classification(OLD.erp_course_class_id,OLD.erp_student_contact_id);
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP='UPDATE' AND OLD.test_slug='mini-test-lesson-5'
     AND ROW(OLD.test_slug,OLD.erp_course_class_id,OLD.erp_student_contact_id)
       IS DISTINCT FROM ROW(NEW.test_slug,NEW.erp_course_class_id,NEW.erp_student_contact_id) THEN
    PERFORM assessment_support.refresh_k67_classification(OLD.erp_course_class_id,OLD.erp_student_contact_id);
  END IF;
  IF NEW.test_slug='mini-test-lesson-5' THEN
    PERFORM assessment_support.refresh_k67_classification(NEW.erp_course_class_id,NEW.erp_student_contact_id);
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION assessment_support.refresh_k67_classification(bigint,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION assessment_support.k67_grade_changed() FROM PUBLIC;

DROP TRIGGER IF EXISTS k67_support_after_cbt ON assessment.term_test_attempt;
CREATE TRIGGER k67_support_after_cbt
AFTER INSERT OR DELETE OR UPDATE OF test_slug,erp_course_class_id,erp_student_contact_id,
  combined_result,reading_result,listening_result,reading_submitted_at,listening_submitted_at,superseded_at
ON assessment.term_test_attempt
FOR EACH ROW EXECUTE FUNCTION assessment_support.k67_grade_changed();

DROP TRIGGER IF EXISTS k67_support_after_paper ON assessment.mini_test_result;
CREATE TRIGGER k67_support_after_paper
AFTER INSERT OR DELETE OR UPDATE OF test_slug,erp_course_class_id,erp_student_contact_id,
  result,source_submitted_at,source_submission_key
ON assessment.mini_test_result
FOR EACH ROW EXECUTE FUNCTION assessment_support.k67_grade_changed();
