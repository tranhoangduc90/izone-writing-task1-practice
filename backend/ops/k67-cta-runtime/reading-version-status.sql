-- Reading service only. Do not use the delivery version as evidence of grading.
WITH expected(code,storage,content,pin,oracle,prompt) AS (VALUES
 ('67-reading-homework-butterflies-britain-tfng','butterflies-tfng-l12-20261027-v1','butterflies-tfng-l12-20261216-v2',
 'd0d67dc8390f16d8c250ccd9ed63e0a56638d29470d38a9833a72976b1f4ae10','butterflies-fragments-20261216-v2','butterflies-meaning-function-20261216-v2'),
 ('67-reading-materials-beyond-concrete-matching-information-nen-cap-1','materials-mi-nen-l1-prototype-20261022-v1','materials-mi-nen-l1-20261209-v2',
 '8a9018e4d5600b1fa29b7b403c5dac124b84c18fe68242d89c0b025997085618','reading_l10_oracle_2026-12-09_materials_v2','reading_l10_prompt_2026-12-09_materials_v2')
), evidence AS (
 SELECT b.target->>'courseId' AS course_id,b.target->>'courseWorkId' AS coursework_id,b.assignment_code,
   b.id AS binding_id,b.target->>'version' AS link_version,b.content_version AS storage_version,
   e.content AS expected_content, a.id AS attempt_id,a.grader_hash AS grader_pin,
   CASE
    WHEN b.target IS NULL OR j.status IS DISTINCT FROM 'verified' OR j.verified_at IS NULL THEN 'missing_link'
    WHEN b.target->>'version' IS DISTINCT FROM e.storage OR j.payload->>'version' IS DISTINCT FROM e.storage
      OR b.content_version IS DISTINCT FROM e.storage THEN 'wrong_version'
    WHEN a.id IS NULL AND d.grader_hash IS NULL AND b.started_run_no=0 THEN 'not_started'
    WHEN a.id IS NULL AND d.grader_hash=e.pin THEN 'draft_pinned'
    WHEN a.id IS NULL THEN 'check_draft'
    WHEN a.content_version IS DISTINCT FROM e.storage OR a.grader_hash IS DISTINCT FROM e.pin THEN 'check_execution'
    WHEN r.attempt_id IS NULL OR r.data->'pins' IS NULL THEN 'missing_result_proof'
    WHEN r.data->'pins'->>'sha256' IS DISTINCT FROM e.pin
      OR r.data->'pins'->>'oracleVersion' IS DISTINCT FROM e.oracle
      OR r.data->'pins'->>'promptVersion' IS DISTINCT FROM e.prompt THEN 'wrong_grader'
    ELSE 'verified_v2' END AS outcome
 FROM reading_listening67.web_homework_binding b
 JOIN expected e ON e.code=b.assignment_code
 LEFT JOIN reading_listening67.web_homework_job j ON j.binding_id=b.id AND j.sequence=0 AND j.kind='cta'
 LEFT JOIN reading_listening67.web_draft d USING(owner_id,course_id,assignment_code)
 LEFT JOIN reading_listening67.web_attempt a USING(owner_id,course_id,assignment_code)
 LEFT JOIN reading_listening67.web_result r ON r.attempt_id=a.id
)
SELECT course_id,coursework_id,assignment_code,link_version,storage_version,expected_content,grader_pin,outcome,
 count(distinct binding_id) AS copies_in_group,count(attempt_id) AS attempts
FROM evidence GROUP BY 1,2,3,4,5,6,7,8 ORDER BY 1,2,3,8;
