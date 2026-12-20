// Internal use only. Scope is resolved by the authorized caller, never from a public request.
// One snapshot, no essay, names, document URLs, grade or feedback in the returned record.
export async function readReadingReceipt(db,scope,attemptId,jobId,validationVersion=null){
  const keys=[scope.ownerId,scope.courseId,scope.code,scope.version,attemptId,jobId];
  if(keys.some(k=>typeof k!=='string'||!k.trim()))return null;
  const key='outcome:'+jobId+(validationVersion?':'+validationVersion+':complete':'');
  const {rows}=await db.query(`
    SELECT a.created_at AS "savedAt",j.status AS grading,j.finished_at AS "finishedAt",
      r.attempt_id IS NOT NULL AS "hasResult",h.sequence,h.status AS delivery,
      h.verified_at AS "verifiedAt",h.error_code AS "deliveryError",
      (b.selected_attempt_id=a.id AND b.selected_run_no=a.run_no AND
       b.last_doc_sequence=h.sequence AND b.sequence=h.sequence AND
       h.payload->>'attemptId'=a.id::text AND h.payload->>'code'=a.assignment_code AND
       h.payload->>'version'=a.content_version AND
       h.payload->>'runNo'=a.run_no::text AND
       h.payload->>'text'=b.last_doc_text AND h.payload->>'link'=b.last_doc_link
       AND length(b.last_doc_text)>0 AND length(b.last_doc_link)>0) AS matches
    FROM reading_listening67.web_attempt a
    JOIN reading_listening67.web_job j ON j.attempt_id=a.id AND j.id=$6
    LEFT JOIN reading_listening67.web_result r ON r.attempt_id=a.id
    LEFT JOIN reading_listening67.web_homework_binding b ON b.owner_id=a.owner_id
      AND b.course_id=a.course_id AND b.assignment_code=a.assignment_code AND b.content_version=a.content_version
    LEFT JOIN reading_listening67.web_homework_job h ON h.binding_id=b.id AND h.event_key=$7 AND h.kind='status'
    WHERE a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4 AND a.id=$5
  `,[...keys,key]);
  if(rows.length!==1)return null;
  const row=rows[0];
  const confirmed=Boolean(row.grading==='done' && row.hasResult && row.finishedAt &&
    row.delivery==='verified' && row.verifiedAt && row.matches && !row.deliveryError);
  return {...row,confirmed};
}
