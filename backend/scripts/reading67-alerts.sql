-- One persistent alert per incident and deadline, with no student or feedback columns.
-- The caller holds a host lock until its Telegram acknowledgement has been recorded.
UPDATE reading_listening67.web_review_alert SET status='unknown' WHERE status='sending';
UPDATE reading_listening67.web_review_alert a SET status='resolved'
FROM reading_listening67.web_review_case c WHERE c.attempt_id=a.attempt_id AND a.status='pending'
AND (c.data->>'status'='closed' OR (a.event LIKE 'transfer-%' AND c.data->>'status'<>'waiting') OR (a.event='late-claim' AND c.data->>'holder' IS NOT NULL));
WITH pending AS (
 SELECT c.attempt_id,c.data,
   (extract(epoch from current_timestamp)*1000)::bigint AS ms
 FROM reading_listening67.web_review_case c WHERE c.data->>'status'<>'closed'
), due AS (
 SELECT attempt_id,'late-claim' AS event FROM pending WHERE data->>'status'='waiting'
   AND data->>'holder' IS NULL AND (data->>'claimBy')::bigint<=ms
 UNION ALL
 SELECT attempt_id,'late-update' FROM pending WHERE (data->>'updateBy')::bigint<=ms
 UNION ALL
 SELECT p.attempt_id,'document' FROM pending p JOIN reading_listening67.web_homework_job d
   ON d.id::text=p.data->>'documentId'
 WHERE p.data->>'status'='document' AND (d.status='blocked' OR d.error_code IS NOT NULL)
)
INSERT INTO reading_listening67.web_review_alert(attempt_id,event)
 SELECT attempt_id,event FROM due ON CONFLICT(attempt_id,event) DO NOTHING;
SELECT json_build_array(q.attempt_id,q.event,a.assignment_code,
 (c.data->>'claimBy')::bigint,(c.data->>'updateBy')::bigint)
FROM reading_listening67.web_review_alert q
JOIN reading_listening67.web_review_case c ON c.attempt_id=q.attempt_id
JOIN reading_listening67.web_attempt a ON a.id=q.attempt_id
WHERE c.data->>'status'<>'closed' AND q.status='pending' AND a.dispatch_budget IS NOT NULL
ORDER BY q.created_at LIMIT 12;
