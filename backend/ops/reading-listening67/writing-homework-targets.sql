-- Run on the scanner database. These are the current verification states,
-- not counts of all registrations. Never sum these with the Writing ledger.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
WITH targets AS (
    SELECT CASE code WHEN 'hw-writing-67-practice-q51' THEN 'hw-writing-67-practice-skills'
                     ELSE code END AS lesson,
           target_hash, status, verified_at
    FROM reading_listening67.cta_activation_target
    WHERE product IN ('writing_homework', 'writing_fast_food')
)
SELECT 'writing_homework' AS family, coalesce(lesson, 'all') AS lesson,
       count(*) AS targets, count(*) FILTER (WHERE status='verified') AS verified,
       count(*) FILTER (WHERE status='review') AS needs_review,
       count(*) FILTER (WHERE status='gone') AS missing,
       count(*) FILTER (WHERE status NOT IN ('verified','review','gone')) AS pending,
       max(verified_at) AS latest_verification
FROM targets
GROUP BY GROUPING SETS ((lesson), ())
ORDER BY grouping(lesson), lesson;
ROLLBACK;
