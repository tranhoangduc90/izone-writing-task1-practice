-- Run on the Writing Homework database, never on the scanner database.
-- A historical receipt is not a live link check. No learner identifiers.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
WITH ledger AS (
    SELECT a.id AS assignment_id,
           CASE a.definition->'classroom'->>'ctaCode'
               WHEN 'hw-writing-67-practice-q51' THEN 'hw-writing-67-practice-skills'
               ELSE a.definition->'classroom'->>'ctaCode' END AS lesson,
           r.id AS registration_id, r.status, c.entry_id
    FROM assignments a
    LEFT JOIN cta_registrations r ON r.assignment_id = a.id
    LEFT JOIN cta_receipts c ON c.registration_id = r.id
    WHERE a.definition->'classroom'->>'ctaCode' LIKE 'hw-writing-67-%'
)
SELECT 'writing_homework' AS family, coalesce(lesson, 'all') AS lesson,
       count(DISTINCT assignment_id) AS assignments, count(registration_id) AS registrations,
       count(*) FILTER (WHERE status = 'done') AS done,
       count(*) FILTER (WHERE status = 'failed') AS failed,
       count(*) FILTER (WHERE status = 'failed' AND entry_id IS NOT NULL) AS failed_with_receipt,
       count(*) FILTER (WHERE status = 'blocked') AS blocked,
       count(*) FILTER (WHERE status = 'waiting') AS waiting,
       count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('done', 'failed', 'blocked', 'waiting')) AS other,
       count(DISTINCT entry_id) AS receipt_entries
FROM ledger
GROUP BY GROUPING SETS ((lesson), ())
ORDER BY grouping(lesson), lesson;
ROLLBACK;
