const query = `
  SELECT COALESCE(a.combined_result->'reading', a.reading_result)->>'band' AS reading,
         COALESCE(a.combined_result->'listening', a.listening_result)->>'band' AS listening
  FROM assessment.term_test_attempt a
  WHERE a.test_slug = $1 AND a.erp_course_class_id = $2 AND a.erp_student_contact_id = $3
    AND a.reading_submitted_at IS NOT NULL AND a.listening_submitted_at IS NOT NULL
    AND a.superseded_at IS NULL
  UNION ALL
  SELECT r.result->'reading'->>'band', r.result->'listening'->>'band'
  FROM assessment.mini_test_result r
  WHERE r.test_slug = $1 AND r.erp_course_class_id = $2 AND r.erp_student_contact_id = $3
    AND r.source_submitted_at IS NOT NULL AND r.source_submission_key IS NOT NULL
`;

function band(raw) {
  if (raw === '<2.5') return 2;
  if (typeof raw !== 'string' || !/^[0-9](?:[.][05])?$/.test(raw)) return null;
  const number = Number(raw);
  return number <= 9 ? number : null;
}

// The pool must use a read-only role and a statement timeout below the lesson budget.
export function createMaterialsNativeReader(db) {
  return async function readNative(subject, {signal} = {}) {
    signal?.throwIfAborted();
    const {rows} = await db.query(query, [subject.test, subject.classId, subject.contactId]);
    signal?.throwIfAborted();
    let result = null;
    for (const row of rows) {
      const reading = band(row.reading);
      const listening = band(row.listening);
      if (reading === null || listening === null) continue;
      if (result && (result.reading !== reading || result.listening !== listening)) {
        return {...subject, state: 'conflict'};
      }
      result = {reading, listening};
    }
    return result ? {...subject, state: 'complete', ...result} : {...subject, state: 'missing'};
  };
}
