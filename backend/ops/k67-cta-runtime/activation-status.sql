-- Run read-only in reading_listening67. One row per course, assignment and button.
-- A registration or a successful scan does not prove a learner has opened the link.
WITH status AS (
 SELECT w.course_id,w.coursework_id,w.product,w.code,w.source_version,w.content_version,
   w.first_seen,w.last_seen,w.expected,w.copies,w.reason,w.next_check,w.run_id,
   count(*) FILTER (WHERE t.status='verified') AS verified,
   count(*) FILTER (WHERE t.status='waiting') AS waiting,
   count(*) FILTER (WHERE t.status='review') AS review,
   count(*) FILTER (WHERE t.status='unknown') AS uncertain,
   count(*) FILTER (WHERE t.status='running' AND t.next_check<=now()) AS abandoned,
   min(t.first_seen) FILTER (WHERE t.status NOT IN ('gone','verified','review')) AS oldest,
   string_agg(DISTINCT t.reason,',') FILTER(WHERE t.status NOT IN ('gone','verified')) AS pending_reasons,
   count(*) FILTER(WHERE t.status='verified' AND t.verified_at<=t.first_seen+interval '15 minutes') AS within_15,
   count(*) FILTER(WHERE t.status='verified' AND t.verified_at<=t.first_seen+interval '30 minutes') AS within_30,
   max(t.verified_at) FILTER (WHERE t.status='verified') AS last_verified
 FROM reading_listening67.cta_activation_work w
 LEFT JOIN reading_listening67.cta_activation_target t USING(course_id,coursework_id,product,code)
 GROUP BY w.course_id,w.coursework_id,w.product,w.code
)
SELECT *, CASE
 WHEN uncertain+abandoned>0 THEN 'RECONCILE_ACK'
 WHEN review>0 THEN 'REVIEW_TARGET'
 WHEN expected IS NULL THEN 'SOURCE_OR_REGISTRATION_REQUIRED'
 WHEN expected=0 THEN 'EMPTY_CLASS'
 WHEN copies=0 THEN 'WAITING_FOR_DOCS'
 WHEN oldest<=now()-interval '30 minutes' THEN 'MISSING_AFTER_30M'
 WHEN verified=0 AND oldest<=now()-interval '10 minutes' THEN 'CLASS_NO_LINK_10M'
 WHEN copies<>expected THEN 'CHECK_SUBMISSIONS'
 WHEN verified<>copies OR reason IS NOT NULL THEN 'CHECK_PRODUCT'
 ELSE 'VERIFIED'
 END AS action
FROM status ORDER BY course_id,coursework_id,code;

-- Liveness and gap classification. The schedules share a lock. A gap alone does not imply failure.
WITH series AS (
 SELECT generate_series(date_trunc('minute',now())-interval '24 hours',date_trunc('minute',now())-interval '1 minute',interval '1 minute') AS slot_at
), reasons AS (
 SELECT s.slot_at,CASE WHEN a.status IS NOT NULL THEN a.status
 WHEN EXISTS(SELECT 1 FROM reading_listening67.cta_native_slot n WHERE n.started_at<s.slot_at+interval '1 minute'
   AND coalesce(n.finished_at,n.started_at+interval '10 minutes')>s.slot_at) THEN 'native_overlap'
 WHEN EXISTS(SELECT 1 FROM reading_listening67.cta_automatic_slot p WHERE p.slot_at<s.slot_at AND p.rate_limit_until>s.slot_at) THEN 'provider_wait'
 WHEN EXISTS(SELECT 1 FROM reading_listening67.cta_automatic_slot p WHERE p.slot_at<s.slot_at AND p.finished_at>s.slot_at) THEN 'prior_slot_busy'
 ELSE 'unexplained' END AS cause
 FROM series s LEFT JOIN reading_listening67.cta_automatic_slot a USING(slot_at)
)
SELECT cause,count(*) AS slots,max(slot_at) AS last_at FROM reasons GROUP BY cause ORDER BY cause;
SELECT p.mode,p.max_copies,c.observed_at,
  CASE WHEN c.observed_at IS NULL OR c.observed_at<now()-interval '5 minutes' THEN 'CHECK_SCANNER'
       ELSE 'FRESH' END AS freshness,
  jsonb_array_length(c.payload->'monitored') AS watched,
  jsonb_array_length(c.payload->'pending') AS queued
FROM reading_listening67.cta_activation_policy p LEFT JOIN reading_listening67.cta_activation_checkpoint c USING(singleton);

-- A historic recovery is a separate receipt. Never count it twice as a current verified target.
SELECT course_id,coursework_id,product,code,content_version,count(DISTINCT target_hash) AS recovered,
  max(checked_at) AS last_recovery
FROM reading_listening67.cta_activation_recovery
GROUP BY course_id,coursework_id,product,code,content_version ORDER BY 1,2,3,4;

-- Open incidents only. Use the checkpoint timestamp above before interpreting an empty result.
SELECT i->>'courseId' AS course_id,i->>'courseWorkId' AS coursework_id,i->>'assignmentCode' AS code,
  i->>'product' AS product,i->>'reason' AS reason,i->>'sourceGap' AS source_gap,
  i->>'responsible' AS responsible,to_timestamp((i->>'since')::bigint/1000.0) AS since
FROM reading_listening67.cta_activation_checkpoint c,
  LATERAL jsonb_array_elements(coalesce(c.payload->'alerts','[]'::jsonb)) AS a(item),
  LATERAL (SELECT a.item->1 AS i) v
ORDER BY since;

-- A poll is a change signal only. The work table tracks actual readback and rights.
WITH targets AS (
  SELECT (w.v->>0) AS work_key, (w.v->1) AS memo,
    to_timestamp((p.v->>1)::bigint/1000.0) AS next_scan
  FROM reading_listening67.cta_activation_checkpoint c
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.payload->'work','[]'::jsonb)) AS w(v)
  JOIN LATERAL jsonb_array_elements(coalesce(c.payload->'pending','[]'::jsonb)) AS p(v)
    ON p.v->>0=w.v->>0
  WHERE (c.payload->'monitored') ? split_part((w.v->>0),'/',1)
), watches AS (
  SELECT work_key,next_scan, memo ? 'copySignal' AS has_baseline,
    to_timestamp((memo->>'copyPollAt')::bigint/1000.0) AS next_poll
  FROM targets WHERE memo ? 'copySignal' OR memo ? 'previousCount'
)
SELECT split_part(work_key,'/',1) AS course_id,split_part(work_key,'/',2) AS coursework_id,
  has_baseline,next_poll,next_scan,
  CASE WHEN least(next_poll,next_scan)<now()-interval '2 minutes' THEN 'CHECK_LAG_OR_QUOTA'
       WHEN NOT has_baseline THEN 'AWAITING_BASELINE'
       ELSE 'WATCHING' END AS watch
FROM watches ORDER BY next_poll;

-- Activation is not evidence of a displayed review. Compare the hash below
-- with the owning service's first-entry report. Never count absent rows as 0.
WITH targets AS (
 SELECT course_id,coursework_id,product,code,source_version,
   count(*) FILTER (WHERE status='verified' AND verified_at IS NOT NULL) AS verified_links,
   max(verified_at) FILTER (WHERE status='verified') AS last_readback
 FROM reading_listening67.cta_activation_target
 WHERE product IN ('reading_practice','listening_practice','reading_homework','listening_homework')
 GROUP BY course_id,coursework_id,product,code,source_version
), source AS (
 SELECT w.*,t.verified_links,t.last_readback
 FROM reading_listening67.cta_activation_work w
 LEFT JOIN targets t USING(course_id,coursework_id,product,code,source_version)
 WHERE w.product IN ('reading_practice','listening_practice','reading_homework','listening_homework')
), checks AS (
 SELECT course_id,coursework_id,product,code,n.details->>'pack' AS pack,n.details->>'correlation' AS correlation,
   w.content_version AS registration_version,n.details->>'version' AS expected_version,compatible,
   n.source_at,n.observed_at,n.scheduled_at,n.phase,w.expected,w.copies,w.verified_links,w.last_readback,w.next_check,
   CASE
    WHEN n.phase IS NULL THEN 'unobserved'
    WHEN n.reason='source_conflict' THEN n.reason
    WHEN n.phase='schedule_removed' THEN 'schedule_removed'
    WHEN n.reason NOT IN ('awaiting_individual_copy','awaiting_publication','awaiting_registration') AND NOT (compatible AND n.reason IN ('wrong_version','awaiting_runtime_proof')) THEN n.reason
    WHEN n.phase='scheduled' AND n.scheduled_at<=now() THEN 'check_publication'
    WHEN n.phase<>'registered' THEN n.reason
    WHEN w.source_version IS NULL OR w.source_version !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' THEN 'missing_source'
    WHEN w.source_version::timestamptz<>n.source_at THEN 'recheck_revision'
    WHEN w.content_version IS DISTINCT FROM n.details->>'version' AND NOT compatible THEN 'wrong_version'
    WHEN w.expected IS NULL OR w.expected<=0 THEN 'check_roster'
    WHEN w.copies IS DISTINCT FROM w.expected THEN 'check_individual_copy'
    WHEN w.verified_links IS DISTINCT FROM w.expected::bigint OR w.reason IS NOT NULL THEN 'check_issued_link'
    ELSE 'links_verified_check_entry' END AS outcome
 FROM reading_listening67.k67_delivery_current n
 FULL JOIN source w USING(course_id,coursework_id,product,code)
 CROSS JOIN LATERAL (SELECT COALESCE(n.product='reading_homework' AND n.phase='registered'
  AND (n.details->>'registrationVersion' IS NULL OR n.details->>'registrationVersion'=w.content_version)
  AND ((n.code='67-reading-materials-beyond-concrete-matching-information-nen-cap-1'
        AND n.details->>'version'='materials-mi-nen-l1-20261209-v2'
        AND w.content_version='materials-mi-nen-l1-prototype-20261022-v1')
    OR (n.code='67-reading-homework-butterflies-britain-tfng'
        AND n.details->>'version'='butterflies-tfng-l12-20261216-v2'
        AND w.content_version='butterflies-tfng-l12-20261027-v1')),false) AS compatible) versions
)
SELECT course_id,coursework_id,product,code,pack,correlation,phase,outcome,registration_version,expected_version,compatible,
 expected,copies,verified_links,
 source_at AT TIME ZONE 'Asia/Ho_Chi_Minh' AS source_vn,
 observed_at AT TIME ZONE 'Asia/Ho_Chi_Minh' AS observed_vn,
 scheduled_at AT TIME ZONE 'Asia/Ho_Chi_Minh' AS scheduled_vn,
 last_readback AT TIME ZONE 'Asia/Ho_Chi_Minh' AS last_readback_vn,
 next_check AT TIME ZONE 'Asia/Ho_Chi_Minh' AS next_check_vn,
 CASE WHEN outcome IN ('missing_version','wrong_version','wrong_product','unknown_pack') THEN 'catalog'
      WHEN outcome IN ('template_changed','ambiguous_template') THEN 'assignment_template'
      WHEN outcome IN ('check_individual_copy','check_issued_link') THEN 'issued_document'
      WHEN outcome='links_verified_check_entry' THEN 'service_entry_log'
      WHEN outcome='check_roster' THEN 'class_membership'
      WHEN outcome='schedule_removed' THEN 'no_new_grant'
      ELSE 'source_and_scan_log' END AS inspect
FROM checks ORDER BY product,course_id,coursework_id,code;
