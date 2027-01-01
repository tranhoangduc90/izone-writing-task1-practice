-- Read in the owning service only. Bind this result to the CTA report by
-- correlation, not by lesson title. Each entry represents a run, not a person.
WITH pinned AS (
 SELECT state->>'correlation' AS correlation,state->>'source' AS source,
        state->>'pack' AS pack,state->>'version' AS version,state->>'revision' AS revision,
        state->>'delivery' AS delivery,state->>'mode' AS route,state->>'reason' AS reason,
        updated_at AS recorded
 FROM k67_support_progress WHERE state->>'policy'='delivery-v1'
)
SELECT correlation,source,pack,version,revision,delivery,route,reason,count(*) AS runs,
       min(recorded) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS first_entry_vn,
       max(recorded) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS latest_entry_vn,
       CASE WHEN route='unavailable' THEN 'inspect_evidence'
            WHEN correlation IS NULL THEN 'missing_source'
            WHEN route='review' THEN 'check_display_receipt'
            WHEN route='ordinary' THEN 'check_main_receipt'
            ELSE 'unknown' END AS follow_up
FROM pinned GROUP BY correlation,source,pack,version,revision,delivery,route,reason
ORDER BY latest_entry_vn DESC;
