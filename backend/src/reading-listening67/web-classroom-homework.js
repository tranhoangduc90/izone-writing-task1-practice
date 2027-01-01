import {deliveryEvidence} from './delivery67.mjs';
import {randomBytes} from 'node:crypto';
import {sha256, WebGradingError} from './web-grader.js';
import {isClassroomHomeworkScope} from './web-classroom-homework-source.js';
import {materialsAuthority} from './materials-support.js';

const fail = (code, status = 409) => { throw new WebGradingError(code, status); };
const validDocId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(value);
const bearer = request => /^Bearer ([\w-]{43})$/.exec(request.headers.authorization || '')?.[1];
const nonce = () => randomBytes(32).toString('base64url');
const scopedBinding = "b.target->>'sourceMode'='classroom_homework'";
const verifiedJob = "j.binding_id=b.id AND j.kind='cta' AND j.sequence=0 AND j.status='verified'";
const assignmentTable = 'reading_listening67.web_classroom_homework_assignment';
const challengeTable = 'reading_listening67.web_classroom_homework_challenge';
const sessionTable = 'reading_listening67.web_classroom_homework_session';
const bindingTable = 'reading_listening67.web_homework_binding';
const jobTable = 'reading_listening67.web_homework_job';

export async function readClassroomHomeworkObservationSessions(db, hashes, now) {
  if (!hashes.length) return [];
  const {rows} = await db.query(
    `SELECT 'classroom' AS kind, s.token_hash AS hash,
       jsonb_build_object('bindingId', s.binding_id, 'target', b.target) AS value
     FROM ${sessionTable} s JOIN ${bindingTable} b ON b.id=s.binding_id
     WHERE s.token_hash=ANY($1::text[]) AND s.expires_at>$2::timestamptz
       AND ${scopedBinding} AND EXISTS(SELECT 1 FROM ${jobTable} j WHERE ${verifiedJob})`,
    [hashes, now],
  );
  return rows;
}

export function createClassroomHomework({db, source, metadata, verifyGoogle, readOnly = false, writeScopes, clock = Date.now, log = () => {}}) {
  if (typeof readOnly !== 'boolean') throw Error('CLASSROOM_HOMEWORK_READ_ONLY_INVALID');
  const validClassroomId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
  if (writeScopes !== undefined && (!Array.isArray(writeScopes) || writeScopes.some(scope =>
    !validClassroomId(scope?.courseId) || !validClassroomId(scope?.courseWorkId))))
    throw Error('CLASSROOM_HOMEWORK_WRITE_SCOPES_INVALID');
  const allowed = writeScopes && new Set(writeScopes.map(({courseId, courseWorkId}) => `${courseId}/${courseWorkId}`));
  function requireWritePermission(event) {
    if (event.check_only === true) return;
    if (readOnly) fail('CLASSROOM_HOMEWORK_REGISTRATION_DISABLED', 503);
    if (allowed && !allowed.has(`${event.classroom_course_id}/${event.coursework_id}`))
      fail('CLASSROOM_HOMEWORK_SCOPE_NOT_ENABLED', 403);
  }
  async function registration(target) {
    const {rows} = await db.query(
      'SELECT content_version FROM ' + assignmentTable +
      ' WHERE course_id=$1 AND coursework_id=$2 AND assignment_code=$3',
      [target.courseId, target.courseWorkId, target.code],
    );
    if (!rows.length) return false;
    if (rows[0].content_version !== target.version) fail('DOC_TARGET_CHANGED');
    return true;
  }

  async function registerAssignment(event) {
    requireWritePermission(event);
    const candidate = await source.inspectAssignment(event);
    if (await registration(candidate)) return {status: 'registered', created: false, ...candidate};
    if (event.check_only) return {status: 'eligible', created: false, ...candidate};
    const written = await db.query(
      'INSERT INTO ' + assignmentTable +
      ' (course_id,coursework_id,assignment_code,content_version,template_document_id,source_version)' +
      ' VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING course_id',
      [candidate.courseId, candidate.courseWorkId, candidate.code, candidate.version,
        candidate.templateDocumentId, event.source_version],
    );
    // Re-read the registered content version, including when another writer won the unique key.
    if (!await registration(candidate)) fail('CLASSROOM_HOMEWORK_REGISTRATION_UNAVAILABLE', 503);
    const created=written.rows.length===1;
    if(created)log({event:'classroom_homework_assignment_registered',courseId:candidate.courseId,
      courseworkId:candidate.courseWorkId,assignmentCode:candidate.code,version:candidate.version});
    return {status: 'registered', created, ...candidate};
  }

  async function requireRegistration(target) {
    if (!await registration(target)) fail('DOC_TARGET_CHANGED');
    return target;
  }

  async function bindCopy(event, register) {
    requireWritePermission(event);
    let checked;
    try { checked = await source.attest(event); }
    catch (error) {
      // Classroom transfers a TURNED_IN copy to the course owner. Never use
      // that exception for a new registration, a writer or even a different
      // submission attached to the same file. Re-run the actual reopen check.
      if (event.check_only !== true || error.code !== 'DOCUMENT_OWNER_MISMATCH') throw error;
      const prior = (await binding(event.doc_id, true))?.target;
      if (!prior || prior.documentId !== event.doc_id || prior.courseId !== event.classroom_course_id ||
          prior.courseWorkId !== event.coursework_id || prior.submissionId !== event.submission_id ||
          prior.googleUserId !== event.student_id || prior.code !== metadata.code ||
          prior.version !== metadata.version) throw error;
      await requireRegistration(prior);
      checked = await source.verify(prior, null, readIssuedLink, {requireIssuedLink:true});
      log({event:'classroom_homework_issued_copy_checked',assignmentCode:metadata.code,access:'read_only'});
    }
    const {target, scope} = checked;
    if (!await registration(target) && !event.check_only) fail('DOC_TARGET_CHANGED');
    const existing = await db.query(
      'SELECT owner_id,course_id,target FROM ' + bindingTable +
      " WHERE assignment_code=$1 AND content_version=$2 AND target->>'documentId'=$3",
      [scope.code, scope.version, target.documentId],
    );
    if (existing.rows.some(row => row.owner_id!==scope.ownerId || row.course_id!==scope.courseId ||
        row.target?.authorityClassId!==target.authorityClassId ||
        row.target?.authorityStudentRef!==target.authorityStudentRef)) fail('DOC_TARGET_CHANGED');
    if (!event.check_only) await register(scope, target);
    return {target, scope};
  }

  async function binding(documentId, ready = false, tx = db) {
    if (!validDocId(documentId)) fail('HOMEWORK_ENTRY_NOT_FOUND', 404);
    const {rows} = await tx.query(
      'SELECT b.id,b.target FROM ' + bindingTable + ' b WHERE ' + scopedBinding +
      " AND b.assignment_code=$1 AND b.content_version=$2 AND b.target->>'documentId'=$3" +
      (ready ? ' AND EXISTS(SELECT 1 FROM ' + jobTable + ' j WHERE ' + verifiedJob + ')' : ''),
      [metadata.code, metadata.version, documentId],
    );
    return rows[0] || null;
  }

  async function entry(documentId) {
    const row=await binding(documentId,true);
    if (!row) return null;
    return {documentId, assignmentCode: metadata.code, version: metadata.version, classroomHomework: true,
      ...(canChooseName(row.target)?{namePicker:true}:{})};
  }

  async function teacherTarget(courseId, ownerId) {
    if (!isClassroomHomeworkScope(courseId)) fail('HOMEWORK_ENTRY_NOT_FOUND',404);
    const {rows} = await db.query(
      'SELECT b.target FROM ' + bindingTable + ' b WHERE ' + scopedBinding +
      ' AND b.course_id=$1 AND b.owner_id=$2 AND b.assignment_code=$3 AND b.content_version=$4' +
      ' AND EXISTS(SELECT 1 FROM ' + jobTable + ' j WHERE ' + verifiedJob + ')',
      [courseId, ownerId, metadata.code, metadata.version],
    );
    const target = rows[0]?.target;
    if (rows.length!==1 || target?.classId!==courseId || target?.studentRef!==ownerId)
      fail('HOMEWORK_ENTRY_NOT_FOUND',404);
    if (!target.authorityClassId || !target.authorityStudentRef)
      fail('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW',403);
    return {
      classId:target.authorityClassId,
      studentRef:target.authorityStudentRef,
      assertCurrent:()=>source.assertTargetAuthority(target),
    };
  }

  async function challenge(documentId) {
    const row = await binding(documentId, true);
    if (!row) fail('HOMEWORK_ENTRY_NOT_FOUND', 404);
    await source.assertTargetAuthority(row.target);
    const value = nonce(), now = clock();
    await db.transaction(async tx => {
      await tx.query('DELETE FROM ' + challengeTable + ' WHERE binding_id=$1 AND expires_at<=$2',
        [row.id, new Date(now).toISOString()]);
      await tx.query('INSERT INTO ' + challengeTable + ' (binding_id,nonce_hash,expires_at) VALUES($1,$2,$3)',
        [row.id, sha256(value), new Date(now + 300000).toISOString()]);
    });
    return {nonce: value};
  }

  function url(base, target) {
    if (target?.sourceMode !== 'classroom_homework') return null;
    const url = new URL(base);
    url.searchParams.set('mode', 'student');
    url.searchParams.set('documentId', target.documentId);
    url.searchParams.set('classroomHomework', '1');
    url.searchParams.set('contentVersion', target.version);
    return url.href;
  }

  async function readIssuedLink(target) {
    const {rows}=await db.query(
      'SELECT j.payload FROM '+bindingTable+' b JOIN '+jobTable+' j ON '+verifiedJob+
      ' WHERE b.assignment_code=$1 AND b.content_version=$2 AND b.target=$3::jsonb',
      [metadata.code,metadata.version,JSON.stringify(target)],
    );
    const payload=rows.length===1?rows[0].payload:null;
    if(payload?.code!==target.code||payload.version!==target.version||typeof payload.url!=='string') return null;
    return url(payload.url,target);
  }

  function canChooseName(target) {
    // Only mapped copies of published lessons can use the verified profile.
    // namePicker rechecks the live owner, class and issued CTA before every session.
    return [
      '67-reading-materials-beyond-concrete-matching-information-nen-cap-1',
      '67-reading-homework-butterflies-britain-tfng',
      '67-reading-materials-to-take-us-beyond-concrete-matching-people',
      '67-reading-athletes-and-stress',
      '67-reading-green-roofs',
      '67-reading-the-desolenator',
      '67-listening-horton-castle',
      '67-listening-natural-dyes',
      '67-listening-scandinavian-studies',
      '67-listening-paper-on-public-libraries',
      '67-listening-origami',
    ].includes(metadata.code) &&
      Boolean(target.authorityClassId && target.authorityStudentRef);
  }

  async function namePicker(documentId, selection) {
    const row=await binding(documentId,true);
    if(!row || !canChooseName(row.target)) fail('HOMEWORK_ENTRY_NOT_FOUND',404);
    if(selection && (selection.classId!==row.target.authorityClassId ||
      selection.studentRef!==row.target.authorityStudentRef)) fail('HOMEWORK_ENTRY_OWNER_MISMATCH',403);
    const {student,erpSelection}=await source.verify(row.target,null,readIssuedLink,{requireIssuedLink:true});
    if(!erpSelection?.classCode || !erpSelection.name) fail('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW',403);
    if(!selection)return {ok:true,choice:erpSelection};
    return issueSession(row,documentId,student,null);
  }

  async function login(documentId, credential) {
    const row = await binding(documentId, true);
    if (!row) fail('HOMEWORK_ENTRY_NOT_FOUND', 404);
    let account;
    try { account = await verifyGoogle(credential); }
    catch { fail('GOOGLE_IDENTITY_INVALID', 401); }
    if (!account || !/^[\w-]{43}$/.test(account.nonce || '') || account.sub !== row.target.googleUserId ||
        account.email_verified !== true) fail('GOOGLE_IDENTITY_INVALID', 401);
    const {student} = await source.verify(row.target, account, readIssuedLink);
    return issueSession(row,documentId,student,account.nonce);
  }

  async function issueSession(row,documentId,student,googleNonce) {
    const now = clock(), token = nonce();
    await db.transaction(async tx => {
      if(googleNonce){
        const claimed = await tx.query(
          'DELETE FROM ' + challengeTable + ' WHERE binding_id=$1 AND nonce_hash=$2 AND expires_at>$3 RETURNING binding_id',
          [row.id, sha256(googleNonce), new Date(now).toISOString()],
        );
        if (!claimed.rows.length) fail('GOOGLE_IDENTITY_INVALID', 401);
      }
      const current = await binding(documentId, true, tx);
      if (current?.id !== row.id || Object.entries(row.target).some(([key, value]) => current.target[key] !== value))
        fail('DOC_TARGET_CHANGED');
      await tx.query('DELETE FROM ' + sessionTable + ' WHERE expires_at<=$1', [new Date(now).toISOString()]);
      await tx.query('INSERT INTO ' + sessionTable + ' VALUES($1,$2,$3)',
        [sha256(token), row.id, new Date(now + 3600000).toISOString()]);
    });
    log({event:'classroom_homework_student_verified',courseId:row.target.courseId,courseworkId:row.target.courseWorkId,
      assignmentCode:metadata.code,version:metadata.version,bindingId:row.id,entryMode:googleNonce?'google':'name_picker'});
    return {ok: true, token, identity: {...student, classroomHomework: true}};
  }

  async function authenticate(request, documentId, {describe = false, includeMaterialsAuthority = false} = {}) {
    const token = bearer(request);
    if (!token || !validDocId(documentId)) return null;
    const {rows} = await db.query(
      'SELECT b.target FROM ' + sessionTable + ' s JOIN ' + bindingTable + ' b ON b.id=s.binding_id' +
      " WHERE s.token_hash=$1 AND s.expires_at>$2 AND b.target->>'documentId'=$3 AND " + scopedBinding +
      ' AND b.assignment_code=$4 AND b.content_version=$5 AND EXISTS(SELECT 1 FROM ' + jobTable + ' j WHERE ' + verifiedJob + ')',
      [sha256(token), new Date(clock()).toISOString(), documentId, metadata.code, metadata.version],
    );
    const target = rows[0]?.target;
    if (!target) return null;
    if (describe) {
      const dynamic=includeMaterialsAuthority && Boolean(process.env.K67_DELIVERY_RULES);
      const verified=await source.verify(target,null,readIssuedLink,{observeIssuedLink:dynamic});
      const learner={...verified.student,classroomHomework:true};
      if(dynamic && target.authorityClassId && target.authorityStudentRef){
        Object.defineProperty(learner,deliveryEvidence,{value:async()=>{
          const registration=await db.query('SELECT registered_at,source_version FROM '+assignmentTable+
            ' WHERE course_id=$1 AND coursework_id=$2 AND assignment_code=$3 AND content_version=$4 AND template_document_id=$5',
            [target.courseId,target.courseWorkId,target.code,target.version,target.templateDocumentId]);
          if(registration.rows.length!==1)return;
          const record=registration.rows[0];
          return {target,registeredAt:new Date(record.registered_at).getTime(),sourceAt:new Date(record.source_version).getTime(),
            observedVersion:verified.observedVersion,linkVerified:await verified.verifyEntryLink()};
        }});
      }
      if (includeMaterialsAuthority && target.authorityClassId && target.authorityStudentRef) {
        Object.defineProperty(learner, materialsAuthority, {value: {
          classId: target.authorityClassId,
          studentRef: target.authorityStudentRef,
        }});
      }
      return learner;
    }
    await source.assertTargetAuthority(target);
    return {ownerId: target.studentRef, courseId: target.classId, erpId: null, classroomHomework: true};
  }

  function observe(request, documentId, identity) {
    const token = bearer(request);
    if (!token || !validDocId(documentId) || identity?.classroomHomework !== true) fail('WEB_UNAUTHORIZED', 401);
    const hash = sha256(token);
    function current(row) {
      const target = row?.target;
      if (!row?.bindingId || target?.documentId !== documentId || target.code !== metadata.code ||
          target.version !== metadata.version || target.studentRef !== identity.ownerId ||
          target.classId !== identity.courseId) fail('WEB_UNAUTHORIZED', 401);
      return target;
    }
    return {
      kind: 'classroom', hash, key: 'classroom:' + hash,
      async verify(row) {
        const target = current(row);
        await source.assertTargetAuthority(target);
        return {bindingId: row.bindingId, targetDigest: sha256(JSON.stringify(target))};
      },
      assertCurrent(row, verified) {
        const target = current(row);
        if (row.bindingId !== verified.bindingId || sha256(JSON.stringify(target)) !== verified.targetDigest)
          fail('WEB_UNAUTHORIZED', 401);
      },
    };
  }

  async function logout(request) {
    const token = bearer(request);
    if (token) await db.query('DELETE FROM ' + sessionTable + ' WHERE token_hash=$1', [sha256(token)]);
  }

  return {
    registerAssignment, bindCopy, entry, teacherTarget, challenge, login, namePicker, authenticate, observe, logout,
    isScope: isClassroomHomeworkScope,
    async verify(target) { return requireRegistration((await source.verify(target, null, readIssuedLink)).target); },
    url,
  };
}
