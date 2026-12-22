BEGIN;
SET LOCAL statement_timeout = '10s';
SELECT pg_advisory_xact_lock(hashtext('writing-practice-subject-choices-release'));

CREATE TEMP TABLE subjects_scope (
    class_id bigint PRIMARY KEY CHECK (class_id > 0),
    class_code text NOT NULL UNIQUE CHECK (class_code ~ '^IC[0-9]+$')
) ON COMMIT DROP;

INSERT INTO subjects_scope
SELECT class_id, class_code
FROM jsonb_to_recordset(:'scope'::jsonb) AS approved(class_id bigint, class_code text);

SELECT set_config('practice.expected', :'expected', true) IS NOT NULL;
DO $subjects$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM subjects_scope)
        OR NOT EXISTS (
            SELECT 1 FROM term_test.content_version
            WHERE id = 'writing-practice-subject-choices-v1'
              AND content = current_setting('practice.expected')::jsonb
              AND content->'exam'->>'contentVersionId' = id
              AND jsonb_array_length(content->'exam'->'sections') = 1
              AND content->'exam'->'sections'->0->>'skill' = 'writing'
              AND content->'exam'->'sections'->0->>'durationMs' = '1800000'
        ) THEN
        RAISE EXCEPTION 'SUBJECT_CHOICES_SCOPE_OR_CONTENT_INVALID';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM subjects_scope s
        JOIN term_test.release r
          ON r.id = 'writing-practice-subject-choices-class-' || s.class_id
          OR (r.content_version_id = 'writing-practice-subject-choices-v1'
              AND (r.class_code = s.class_code OR r.portal_class_id = s.class_id))
        WHERE ROW(r.id, r.content_version_id, r.portal_class_id, r.class_code)
          IS DISTINCT FROM ROW('writing-practice-subject-choices-class-' || s.class_id,
                               'writing-practice-subject-choices-v1', s.class_id, s.class_code)
    ) THEN
        RAISE EXCEPTION 'SUBJECT_CHOICES_RELEASE_IDENTITY_CONFLICT';
    END IF;
END
$subjects$;

-- Insert only. A release closed for an operational reason stays closed.
CREATE TEMP TABLE subjects_inserted ON COMMIT DROP AS
WITH inserted AS (
    INSERT INTO term_test.release (
        id, content_version_id, class_code, class_name, portal_class_id, is_open, is_class_started
    )
    SELECT 'writing-practice-subject-choices-class-' || class_id, 'writing-practice-subject-choices-v1',
           class_code, class_code, class_id, true, true
    FROM subjects_scope
    WHERE :'apply'::boolean
    ON CONFLICT (id) DO NOTHING
    RETURNING class_code
)
SELECT class_code FROM inserted;

SELECT json_build_object(
    'eligible', count(*),
    'opened', coalesce(json_agg(s.class_code ORDER BY s.class_code) FILTER (WHERE r.is_open), '[]'::json),
    'closed', coalesce(json_agg(s.class_code ORDER BY s.class_code) FILTER (WHERE r.is_open = false), '[]'::json),
    'missing', coalesce(json_agg(s.class_code ORDER BY s.class_code) FILTER (WHERE r.id IS NULL), '[]'::json),
    'inserted', (SELECT coalesce(json_agg(class_code ORDER BY class_code), '[]'::json) FROM subjects_inserted)
)
FROM subjects_scope s
LEFT JOIN term_test.release r ON r.id = 'writing-practice-subject-choices-class-' || s.class_id;

COMMIT;
