import express from 'express';
import {readFile} from 'node:fs/promises';
import {z} from 'zod';
import {createReading67Postgres} from './web-postgres.js';
import {createTeacherSupportStore, parseTeacherSupportChange} from './teacher-support-store.js';
import {WebGradingError} from './web-grader.js';

const classKey = z.string().regex(/^[1-9][0-9]{0,17}$/);
const studentKey = z.uuid();
const grantFile = z.array(z.object({
  classId: classKey,
  email: z.email(),
  subject: z.string().min(1).max(255),
}).strict()).max(1000);
const fail = (code, status) => { throw new WebGradingError(code, status); };

export function createTeacherSupportRouter({identity, context, store, mayWrite, mayViewScores = async () => false, origins, log = () => {}}) {
  const router = express.Router();
  router.use(express.json({limit: '8kb', strict: true}));
  const route = fn => (q, r, next) => Promise.resolve(fn(q, r)).catch(next);
  const parse = (schema, value) => {
    const result = schema.safeParse(value);
    if (!result.success) fail('WEB_INVALID_INPUT', 400);
    return result.data;
  };

  async function access(q, r, fresh = false) {
    const classId = parse(classKey, q.params.classId);
    const session = await identity.authorizeTeacher(q, r, classId, {fresh});
    const actor = {email: session.email, subject: session.google_subject};
    const snapshot = await context.snapshot();
    return {actor, classId, snapshot};
  }

  function classRoster({classId, snapshot}) {
    const active = new Set(snapshot.memberships
      .filter(row => row.erp_course_class_id === classId && row.source_state === 'active')
      .map(row => row.erp_student_contact_id));
    return snapshot.students.filter(row => row.erp_course_class_id === classId &&
      row.status === 'approved' && active.has(row.erp_student_contact_id));
  }

  async function subject(q, r, fresh) {
    const studentRef = parse(studentKey, q.params.studentRef);
    const scope = await access(q, r, fresh);
    const student = classRoster(scope).find(row => row.public_id === studentRef);
    if (!student) fail('STUDENT_ACCESS_DENIED', 403);
    return {...scope, contactId: student.erp_student_contact_id};
  }

  router.get('/classes', route(async (q, r) => {
    const classes = await identity.teacherClasses(q);
    r.json({ok: true, classes});
  }));

  router.get('/classes/:classId', route(async (q, r) => {
    const scope = await access(q, r);
    const students = classRoster(scope);
    const [canEdit, canViewScores] = await Promise.all([mayWrite(scope), mayViewScores(scope)]);
    const labels = await store.list(scope.classId, students.map(row => row.erp_student_contact_id),
      {includeScores: canViewScores});
    r.json({ok: true, canEdit, canViewScores, students: students.map(row => ({
      id: row.public_id,
      name: row.erp_student_name_snapshot,
      ...labels.get(row.erp_student_contact_id),
    }))});
  }));

  router.get('/classes/:classId/students/:studentRef/scores', route(async (q, r) => {
    const scope = await subject(q, r, true);
    if (!await mayViewScores(scope)) fail('SUPPORT_SCORES_DENIED', 403);
    r.json({ok: true, scoreDetails: await store.scores(scope.classId, scope.contactId)});
  }));

  router.get('/classes/:classId/students/:studentRef/history', route(async (q, r) => {
    const scope = await subject(q, r, false);
    const before = q.query.before === undefined ? undefined :
      parse(z.coerce.number().int().positive().max(2147483647), q.query.before);
    r.json({ok: true, ...await store.history(scope.classId, scope.contactId, before)});
  }));

  router.get('/classes/:classId/students/:studentRef/operations/:operationId', route(async (q, r) => {
    const operationId = parse(z.uuid(), q.params.operationId);
    const scope = await subject(q, r, true);
    const result = await store.readOperation({...scope, operationId});
    r.json({ok: true, operation: result});
  }));

  router.post('/classes/:classId/students/:studentRef', route(async (q, r) => {
    if (!origins.includes(q.headers.origin) || q.headers['x-izone-csrf'] !== '1' || !q.is('application/json')) {
      fail('CSRF_REJECTED', 403);
    }
    const change = parseTeacherSupportChange(q.body);
    if (!change) fail('WEB_INVALID_INPUT', 400);
    const scope = await subject(q, r, true);
    if (!await mayWrite(scope)) fail('SUPPORT_WRITE_DENIED', 403);
    const result = await store.save({...scope, change});
    log({
      event: 'k67_teacher_support_change',
      status: result.status, classId: scope.classId, operationId: change.operationId,
    });
    if (result.status !== 'saved') {
      r.status(409).json({ok: false, error: result.status === 'revision_conflict' ?
        'SUPPORT_REVISION_CONFLICT' : 'SUPPORT_OPERATION_CONFLICT'});
      return;
    }
    r.json({ok: true, ...result});
  }));

  router.use((error, _q, r, _next) => {
    if (error instanceof WebGradingError || ['CONTEXT_UNAVAILABLE', 'CONTEXT_INVALID'].includes(error.code)) {
      r.status(error.status ?? 503).json({ok: false, error: error.code});
      return;
    }
    if (error.type === 'entity.too.large' || error.type === 'entity.parse.failed') {
      r.status(error.type === 'entity.too.large' ? 413 : 400).json({ok: false, error: 'WEB_INVALID_INPUT'});
      return;
    }
    log({event: 'k67_teacher_support_unavailable'});
    r.status(503).json({ok: false, error: 'SUPPORT_UNAVAILABLE'});
  });
  return router;
}

export async function loadTeacherSupportRuntime({config, identity, context, origins, log}) {
  if (config?.enabled !== true) return null;
  const {connectionFile, writesEnabled, grantsFile, scoresEnabled, scoresGrantsFile} = config;
  if (typeof connectionFile !== 'string' || !connectionFile ||
      (writesEnabled && (typeof grantsFile !== 'string' || !grantsFile)) ||
      (scoresEnabled && (typeof scoresGrantsFile !== 'string' || !scoresGrantsFile))) {
    throw new Error('SUPPORT_DASHBOARD_CONFIG_INVALID');
  }
  const db = createReading67Postgres({
    connectionString: (await readFile(connectionFile, 'utf8')).trim(),
    max: 3, readOnly: !writesEnabled, timeoutMs: 2000,
  });
  try {
    await db.query('SELECT manual_revision FROM assessment_support.k67_effective_classification LIMIT 0');
    if (scoresEnabled) await db.query('SELECT assessments FROM assessment_support.k67_score_projection LIMIT 0');
  } catch (error) {
    await db.close();
    throw error;
  }
  async function hasGrant(file, {actor, classId}) {
    const grants = grantFile.parse(JSON.parse(await readFile(file, 'utf8')));
    return grants.some(grant => grant.classId === classId &&
      grant.email.toLowerCase() === actor.email && grant.subject === actor.subject);
  }
  return {
    router: createTeacherSupportRouter({
      identity, context, store: createTeacherSupportStore(db), origins, log,
      mayWrite: scope => writesEnabled === true && hasGrant(grantsFile, scope),
      mayViewScores: scope => scoresEnabled === true && hasGrant(scoresGrantsFile, scope),
    }),
    close: () => db.close(),
  };
}
