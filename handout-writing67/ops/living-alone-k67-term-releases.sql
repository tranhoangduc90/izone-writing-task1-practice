BEGIN;
SET LOCAL statement_timeout = '10s';
SELECT pg_advisory_xact_lock(hashtext('writing-practice-q25-release'));

CREATE TEMP TABLE q25_scope (
    class_id bigint PRIMARY KEY CHECK (class_id > 0),
    class_code text NOT NULL UNIQUE CHECK (class_code ~ '^IC[0-9]+$')
) ON COMMIT DROP;

INSERT INTO q25_scope
SELECT class_id, class_code
FROM jsonb_to_recordset(:'scope'::jsonb) AS approved(class_id bigint, class_code text);

SELECT set_config('practice.expected', :'expected', true) IS NOT NULL;
DO $q25$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM q25_scope)
        OR NOT EXISTS (
            SELECT 1 FROM term_test.content_version
            WHERE id = 'writing-practice-q25-v1'
              AND content = current_setting('practice.expected')::jsonb
              AND content->'exam'->>'contentVersionId' = id
              AND jsonb_array_length(content->'exam'->'sections') = 1
              AND content->'exam'->'sections'->0->>'skill' = 'writing'
              AND content->'exam'->'sections'->0->>'durationMs' = '2700000'
        ) THEN
        RAISE EXCEPTION 'Q25_SCOPE_OR_CONTENT_INVALID';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM q25_scope s
        JOIN term_test.release r
          ON r.id = 'writing-practice-q25-class-' || s.class_id
          OR (r.content_version_id = 'writing-practice-q25-v1'
              AND (r.class_code = s.class_code OR r.portal_class_id = s.class_id))
        WHERE ROW(r.id, r.content_version_id, r.portal_class_id, r.class_code)
          IS DISTINCT FROM ROW('writing-practice-q25-class-' || s.class_id,
                               'writing-practice-q25-v1', s.class_id, s.class_code)
    ) THEN
        RAISE EXCEPTION 'Q25_RELEASE_IDENTITY_CONFLICT';
    END IF;
END
$q25$;

-- Insert only. A release closed for an operational reason stays closed.
CREATE TEMP TABLE q25_inserted ON COMMIT DROP AS
WITH inserted AS (
    INSERT INTO term_test.release (
        id, content_version_id, class_code, class_name, portal_class_id, is_open, is_class_started
    )
    SELECT 'writing-practice-q25-class-' || class_id, 'writing-practice-q25-v1',
           class_code, class_code, class_id, true, true
    FROM q25_scope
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
    'inserted', (SELECT coalesce(json_agg(class_code ORDER BY class_code), '[]'::json) FROM q25_inserted)
)
FROM q25_scope s
LEFT JOIN term_test.release r ON r.id = 'writing-practice-q25-class-' || s.class_id;

COMMIT;
