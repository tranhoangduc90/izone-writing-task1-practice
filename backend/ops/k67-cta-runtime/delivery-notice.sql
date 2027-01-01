BEGIN;
CREATE TABLE IF NOT EXISTS reading_listening67.k67_delivery_notice (
 course_id text NOT NULL, coursework_id text NOT NULL, product text NOT NULL, code text NOT NULL,
 source_at timestamptz NOT NULL, phase text NOT NULL CHECK(phase IN ('scheduled','schedule_removed','published','registered')),
 scheduled_at timestamptz, details jsonb NOT NULL, fingerprint text PRIMARY KEY CHECK(length(fingerprint)=64),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS k67_notice_source ON reading_listening67.k67_delivery_notice
 (course_id,coursework_id,product,code,source_at DESC);
CREATE OR REPLACE VIEW reading_listening67.k67_delivery_current AS
WITH facts AS (
 SELECT n.*,max(source_at) OVER(PARTITION BY course_id,coursework_id,product) AS latest,
 CASE phase WHEN 'registered' THEN 3 WHEN 'published' THEN 2 ELSE 1 END AS precedence
 FROM reading_listening67.k67_delivery_notice n
), chosen AS (
 SELECT *,rank() OVER(PARTITION BY course_id,coursework_id,product,code ORDER BY precedence DESC) AS priority,
 count(*) OVER(PARTITION BY course_id,coursework_id,product,code,precedence) AS versions
 FROM facts WHERE source_at=latest
)
SELECT course_id,coursework_id,product,code,source_at,phase,scheduled_at,observed_at,details,
 CASE WHEN versions>1 THEN 'source_conflict' ELSE details->>'reason' END AS reason
FROM chosen WHERE priority=1;
GRANT SELECT,INSERT ON reading_listening67.k67_delivery_notice TO reading_listening67_api;
GRANT SELECT ON reading_listening67.k67_delivery_current TO reading_listening67_api;
COMMIT;

