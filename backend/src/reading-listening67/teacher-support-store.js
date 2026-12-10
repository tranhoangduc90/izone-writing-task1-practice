import {createHash} from 'node:crypto';

const scoresTable = 'assessment_support.k67_score_projection';
const policy = 'latest-complete-k67-v1';
const freshnessMs = 135 * 60_000;

function scoreCard(test) {
  const skills = Object.entries(test.skills);
  return {
    slug: test.slug,
    ready: skills.filter(([, grade]) => grade.state === 'final').length,
    required: skills.length,
    complete: test.complete,
    average: test.average,
    waiting: skills.filter(([, grade]) => grade.state === 'waiting').map(([skill]) => skill),
    conflict: test.status === 'conflict' || skills.some(([, grade]) => grade.state === 'conflict'),
  };
}

function projectScores(row, detail = false) {
  if (!row?.assessments) return null;
  const latest = row.assessments.find(test => Object.values(test.skills).some(grade => grade.state !== 'missing'));
  const basis = row.assessments.find(test => test.slug === row.decision_source_test);
  return {
    latest: latest ? scoreCard(latest) : null,
    basis: basis ? scoreCard(basis) : null,
    verifiedAt: row.verified_at,
    stale: row.source_unavailable || Date.now() - Date.parse(row.verified_at) > freshnessMs,
    ...(detail ? {assessments: row.assessments} : {}),
  };
}

const effectiveView = 'assessment_support.k67_effective_classification';
const decisions = 'assessment_support.k67_teacher_decision';
const events = 'assessment_support.k67_teacher_decision_event';
const columns = `erp_student_contact_id, decision, manual_decision, manual_revision,
  automatic_decision, source_test, automatic_updated_at, automatic_basis`;
const idPattern = /^[1-9][0-9]{0,17}$/;
const operationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function presentedDecision(value) {
  return value === 'needs_support' ? 'needs_support' : 'standard';
}

function present(row) {
  return {
    decision: presentedDecision(row?.decision),
    manualDecision: row?.manual_decision ?? null,
    revision: row?.manual_revision ?? 0,
    automatic: {
      decision: presentedDecision(row?.automatic_decision),
      sourceTest: row?.source_test ?? null,
      state: row?.automatic_decision ?? 'pending',
      basis: row?.automatic_basis ?? null,
      updatedAt: row?.automatic_updated_at ?? null,
    },
  };
}

function requireId(value) {
  const id = String(value);
  if (!idPattern.test(id)) throw new TypeError('INVALID_SUPPORT_SUBJECT');
  return id;
}

export function parseTeacherSupportChange(body) {
  if (!body || !['standard', 'needs_support', 'automatic'].includes(body.mode) ||
      !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 ||
      body.expectedRevision >= 2147483647 || typeof body.operationId !== 'string' ||
      !operationPattern.test(body.operationId) ||
      (body.note !== undefined && typeof body.note !== 'string')) return null;
  const note = (body.note ?? '').trim();
  if ([...note].length > 500 || note.includes('\u0000')) return null;
  return {
    decision: body.mode === 'automatic' ? null : body.mode,
    expectedRevision: body.expectedRevision,
    operationId: body.operationId.toLowerCase(),
    note,
  };
}

export function createTeacherSupportStore(pool) {
  async function list(classId, contactIds, {includeScores = false} = {}) {
    const classKey = requireId(classId);
    const contacts = [...new Set(contactIds.map(requireId))];
    const values = new Map(contacts.map(contactId => [contactId, present()]));
    if (!contacts.length) return values;
    const sql = includeScores ? `SELECT ${columns}, score.assessments, score.decision_source_test,
        score.verified_at, score.source_unavailable
      FROM ${effectiveView} LEFT JOIN (SELECT * FROM ${scoresTable} WHERE policy_version = $3) AS score
        USING (erp_course_class_id, erp_student_contact_id)
      WHERE erp_course_class_id = $1 AND erp_student_contact_id = ANY ($2::bigint[])`
      : `SELECT ${columns} FROM ${effectiveView}
        WHERE erp_course_class_id = $1 AND erp_student_contact_id = ANY ($2::bigint[])`;
    const {rows} = await pool.query(sql, includeScores ? [classKey, contacts, policy] : [classKey, contacts]);
    for (const row of rows) values.set(String(row.erp_student_contact_id), {
      ...present(row), ...(includeScores ? {scoreSummary: projectScores(row)} : {}),
    });
    return values;
  }

  async function scores(classId, contactId) {
    const {rows: [row]} = await pool.query(`SELECT score.assessments, score.decision_source_test,
        score.verified_at, score.source_unavailable
      FROM ${scoresTable} AS score
      WHERE policy_version = $1 AND erp_course_class_id = $2
        AND erp_student_contact_id = $3`, [policy, requireId(classId), requireId(contactId)]);
    return projectScores(row, true);
  }

  async function history(classId, contactId, beforeRevision = 2147483647) {
    const {rows} = await pool.query(`SELECT revision, actor_email, previous_manual, next_manual,
      previous_effective, next_effective, note, created_at
      FROM ${events} WHERE erp_course_class_id = $1 AND erp_student_contact_id = $2
        AND revision < $3 ORDER BY revision DESC LIMIT 51`,
    [requireId(classId), requireId(contactId), beforeRevision]);
    const entries = rows.slice(0, 50);
    return {
      entries: entries.map(row => ({
        revision: row.revision,
        actor: row.actor_email,
        previousManual: row.previous_manual,
        nextManual: row.next_manual,
        previousEffective: row.previous_effective,
        nextEffective: row.next_effective,
        note: row.note,
        createdAt: row.created_at,
      })),
      nextBeforeRevision: rows.length > 50 ? entries.at(-1).revision : null,
    };
  }

  async function save({classId, contactId, actor, change}) {
    const key = [requireId(classId), requireId(contactId)];
    const {email, subject} = actor;
    const {decision, expectedRevision, operationId, note} = change;
    const hash = createHash('sha256')
      .update(JSON.stringify([...key, email, subject, decision, expectedRevision, note]))
      .digest('hex');
    let conflict;
    const abort = status => {
      conflict = {status};
      throw new Error('TEACHER_SUPPORT_TRANSACTION_CONFLICT');
    };
    try {
      return await pool.transaction(async client => {
        await client.query(`INSERT INTO ${decisions} (erp_course_class_id, erp_student_contact_id)
          VALUES ($1, $2) ON CONFLICT DO NOTHING`, key);
        const {rows: [current]} = await client.query(`SELECT decision, revision FROM ${decisions}
          WHERE erp_course_class_id = $1 AND erp_student_contact_id = $2 FOR UPDATE`, key);
        const {rows: [saved]} = await client.query(`SELECT revision, request_hash FROM ${events}
          WHERE operation_id = $1`, [operationId]);
        if (saved || current.revision !== expectedRevision) {
          if (saved?.request_hash === hash) return {status: 'saved', revision: saved.revision};
          return abort(saved ? 'operation_conflict' : 'revision_conflict');
        }

        const {rows: [before]} = await client.query(`SELECT ${columns} FROM ${effectiveView}
          WHERE erp_course_class_id = $1 AND erp_student_contact_id = $2`, key);
        const revision = current.revision + 1;
        const {rows: inserted} = await client.query(`INSERT INTO ${events}
          (operation_id, erp_course_class_id, erp_student_contact_id, revision, actor_email,
           actor_subject, request_hash, previous_manual, next_manual, previous_effective, next_effective, note)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (operation_id) DO NOTHING RETURNING revision`,
        [operationId, ...key, revision, email, subject, hash, current.decision, decision,
          presentedDecision(before?.decision), presentedDecision(decision ?? before?.automatic_decision), note]);
        if (!inserted.length) return abort('operation_conflict');
        await client.query(`UPDATE ${decisions} SET decision = $3, revision = $4
          WHERE erp_course_class_id = $1 AND erp_student_contact_id = $2`, [...key, decision, revision]);
        return {status: 'saved', revision};
      });
    } catch (error) {
      if (conflict && error.message === 'TEACHER_SUPPORT_TRANSACTION_CONFLICT') return conflict;
      throw error;
    }
  }

  async function readOperation({classId, contactId, actor, operationId}) {
    if (!operationPattern.test(operationId)) return null;
    const {rows: [row]} = await pool.query(`SELECT revision FROM ${events}
      WHERE erp_course_class_id = $1 AND erp_student_contact_id = $2
        AND actor_subject = $3 AND operation_id = $4`,
    [requireId(classId), requireId(contactId), actor.subject, operationId]);
    return row ? {status: 'saved', revision: row.revision} : null;
  }

  return {list, scores, history, save, readOperation};
}
