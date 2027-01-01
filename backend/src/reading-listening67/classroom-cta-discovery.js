import {createHash} from 'node:crypto';

const documentUrl = /^https:\/\/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]{20,200})(?:\/|$)/;
const courseworkFields = 'nextPageToken,courseWork(id,courseId,title,state,updateTime)';
const submissionFields = 'nextPageToken,studentSubmissions(id,courseId,courseWorkId,userId,state,assignmentSubmission(attachments(driveFile(id,alternateLink))))';

function requireSource(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

const numericId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const versioned = value => typeof value === 'string'
  && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));

export function classroomSourceKey({ documentId, classroom }) {
  return JSON.stringify([documentId, classroom.courseId, classroom.courseworkId, classroom.submissionId]);
}

export function assessSharedCta(source, stored, now) {
  if (!stored) return 'new';
  if (stored.student_id && stored.student_id !== source.classroom.studentId) return 'owner_conflict';
  const upgrade = stored.cta_pipeline_version < 2;
  if (upgrade && ['ready', 'review'].includes(stored.cta_state)) return 'historical_baseline';
  if (stored.cta_lease_until && new Date(stored.cta_lease_until).getTime() > now) {
    return stored.cta_execution_id || stored.cta_enqueued_at ? 'in_flight' : 'publish_existing_lease';
  }
  const changed = source.classroom.sourceVersion !== stored.source_version;
  if (!(upgrade || changed || ['pending', 'error'].includes(stored.cta_state))) return 'no_change';
  if (stored.cta_retry_at && new Date(stored.cta_retry_at).getTime() > now) return 'backoff';
  if (!upgrade && !changed && stored.cta_attempts >= 8) return 'retry_exhausted';
  return changed || upgrade ? 'version_pending' : 'retry_due';
}

async function* pages(get, maxPages, path, collection, query, onPage = () => {}) {
  const tokens = new Set();
  let token;
  for (let index = 0; index < maxPages; index++) {
    const page = await get(path, { pageSize: '100', ...query, ...(token ? { pageToken: token } : {}) });
    requireSource(page && typeof page === 'object' && !Array.isArray(page)
      && (page[collection] === undefined || Array.isArray(page[collection])),
      'CLASSROOM_PAGE_INVALID');
    onPage(page);
    yield* page[collection] ?? [];
    token = page.nextPageToken;
    if (token === undefined || token === '') return;
    requireSource(typeof token === 'string' && !tokens.has(token), 'CLASSROOM_PAGE_TOKEN_INVALID');
    tokens.add(token);
  }
  requireSource(false, 'CLASSROOM_PAGE_LIMIT');
}

// Compare the identities of submissions and attachments, not answers, names or
// state transitions. Either endpoint can return pages in a different order.
function copyMember(row) {
  const ids=(row.assignmentSubmission?.attachments??[]).map(x=>x.driveFile)
    .filter(Boolean).map(file=>JSON.stringify([file.id||'',String(file.alternateLink||'').match(documentUrl)?.[1]||''])).sort();
  return JSON.stringify([row.id,row.userId,ids]);
}
const copyDigest=members=>createHash('sha256').update(JSON.stringify(members.sort())).digest('hex');

// Use the same verified teacher account for every page in one inventory read.
export function createClassroomCtaInventory({ get, maxPages = 100 }) {
  requireSource(typeof get === 'function' && Number.isSafeInteger(maxPages) && maxPages > 0,
    'CLASSROOM_READER_CONFIGURATION_INVALID');

  async function* managedCourses() {
    const seen = new Set();
    for await (const course of pages(get, maxPages, 'courses', 'courses', {
      teacherId: 'me', courseStates: 'ACTIVE', fields: 'nextPageToken,courses(id,name,courseState)',
    })) {
      requireSource(numericId(course?.id) && course.courseState === 'ACTIVE'
        && typeof course.name === 'string' && course.name.trim() && !seen.has(course.id),
      'CLASSROOM_MANAGED_COURSE_INVALID');
      seen.add(course.id);
      yield { courseId: course.id, classroomName: course.name };
    }
  }

  async function* copyAssignments(courseId) {
    requireSource(numericId(courseId), 'CLASSROOM_SCOPE_INVALID');
    const path = 'courses/' + courseId + '/courseWork';
    const seen = new Set();
    for await (const work of pages(get, maxPages, path, 'courseWork', {
      courseWorkStates: 'PUBLISHED', orderBy: 'updateTime desc',
      fields: 'nextPageToken,courseWork(id,courseId,title,state,workType,updateTime,materials(driveFile(shareMode,driveFile(id))))',
    })) {
      requireSource(work?.courseId === courseId && numericId(work.id)
        && work.state === 'PUBLISHED' && versioned(work.updateTime) && !seen.has(work.id),
      'CLASSROOM_COURSEWORK_INVALID');
      seen.add(work.id);
      if (work.workType !== 'ASSIGNMENT') continue;
      const copies = (work.materials ?? []).map(item => item.driveFile)
        .filter(material => material?.shareMode === 'STUDENT_COPY');
      if (!copies.length) continue;
      const templateIds = copies.map(material => material.driveFile?.id);
      requireSource(templateIds.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(id))
        && new Set(templateIds).size === templateIds.length, 'CLASSROOM_COPY_TEMPLATE_INVALID');
      yield {
        courseId, courseworkId: work.id, title: String(work.title ?? ''),
        sourceVersion: work.updateTime, templateIds,
      };
    }
  }

  async function* draftSchedules(courseId,{includeUnattached=false}={}) {
    requireSource(numericId(courseId),'CLASSROOM_SCOPE_INVALID');
    const seen=new Set();
    const path='courses/'+courseId+'/courseWork';
    for await(const work of pages(get,maxPages,path,'courseWork',{
      courseWorkStates:'DRAFT',orderBy:'updateTime desc',
      fields:'nextPageToken,courseWork(id,courseId,state,workType,updateTime,scheduledTime,materials(driveFile(shareMode,driveFile(id))))',
    })){
      requireSource(work?.courseId===courseId&&numericId(work.id)&&work.state==='DRAFT'&&
        versioned(work.updateTime)&&!seen.has(work.id),'CLASSROOM_COURSEWORK_INVALID');
      seen.add(work.id);
      if(work.workType!=='ASSIGNMENT')continue;
      const templateIds=(work.materials||[]).map(item=>item.driveFile)
        .filter(material=>material?.shareMode==='STUDENT_COPY').map(material=>material.driveFile?.id);
      if(!templateIds.length&&!includeUnattached)continue;
      requireSource(templateIds.every(id=>typeof id==='string'&&/^[A-Za-z0-9_-]{20,200}$/.test(id))&&
        new Set(templateIds).size===templateIds.length,'CLASSROOM_COPY_TEMPLATE_INVALID');
      requireSource(work.scheduledTime==null||versioned(work.scheduledTime),'CTA_PRACTICE_CLASSROOM_RELEASE_INVALID');
      yield {courseId,courseWorkId:work.id,sourceVersion:work.updateTime,scheduledAt:work.scheduledTime??null,templateIds};
    }
  }

  async function copySignal(courseId,courseWorkId,withStatus=false) {
    requireSource(numericId(courseId)&&numericId(courseWorkId),'CLASSROOM_SCOPE_INVALID');
    const path='courses/'+courseId+'/courseWork/'+courseWorkId+'/studentSubmissions';
    const members=[],states=[],seen=new Set();
    for await(const row of pages(get,maxPages,path,'studentSubmissions',{fields:submissionFields})){
      requireSource(row?.courseId===courseId&&row.courseWorkId===courseWorkId&&
        typeof row.id==='string'&&row.id&&typeof row.userId==='string'&&row.userId,'CLASSROOM_SUBMISSION_IDENTITY');
      requireSource(!seen.has(row.id),'CLASSROOM_SUBMISSION_DUPLICATE');
      seen.add(row.id);members.push(copyMember(row));
      if(withStatus)states.push(JSON.stringify([row.id,row.state??'']));
    }
    return {digest:copyDigest(members),count:members.length,...(withStatus?{statusDigest:copyDigest(states)}:{})};
  }
  return { managedCourses, copyAssignments, draftSchedules, copySignal };
}

// A scan is scoped to one Classroom course and one verified Google account.
// This reader has no state store, queue or product registrar.
export function createClassroomCtaDiscovery({ get, maxPages = 100 }) {
  requireSource(typeof get === 'function' && Number.isSafeInteger(maxPages) && maxPages > 0,
    'CLASSROOM_READER_CONFIGURATION_INVALID');

  return async ({ courseId, classCode, classroomName, shared, speaking = [], courseWorkId, templateIds, trackCopies=false, trackState=false }) => {
    requireSource(numericId(courseId) && typeof shared === 'boolean'
      && typeof classCode === 'string' && classCode.length > 0
      && (!courseWorkId || numericId(courseWorkId)), 'CLASSROOM_SCOPE_INVALID');
    const path = 'courses/' + courseId + '/courseWork';
    const selected = id => !courseWorkId || id === courseWorkId;
    const work = new Map();
    const scopes = new Map();
    const sources = new Map();
    const speakingResults = [];
    const copyInventory = templateIds
      ? { submissions: 0, waitingForDocs: 0, attachedTemplateOnly: 0 }
      : undefined;
    const templates = new Set(templateIds);
    const seenSubmissions = new Set();
    const members=trackCopies&&templateIds?[]:null;
    const states=members&&trackState?[]:null;
    const counts = { courseworkPages: 0, courseworkReads: 0, submissionPages: 0 };

    for (const scope of speaking) {
      requireSource(scope?.courseId === courseId && numericId(scope.courseWorkId)
        && ['direct', 'docs_cta'].includes(scope.deliveryMode)
        && typeof scope.assignmentCode === 'string' && scope.assignmentCode.length > 0
        && !scopes.has(scope.courseWorkId), 'CLASSROOM_SPEAKING_SCOPE_INVALID');
      if (selected(scope.courseWorkId)) scopes.set(scope.courseWorkId, scope);
    }
    if (shared && !courseWorkId) {
      for await (const row of pages(get, maxPages, path, 'courseWork', {
        courseWorkStates: 'PUBLISHED', orderBy: 'updateTime desc', fields: courseworkFields,
      }, () => counts.courseworkPages++)) {
        requireSource(row?.courseId === courseId && numericId(row.id)
          && row.state === 'PUBLISHED' && !work.has(row.id), 'CLASSROOM_COURSEWORK_INVALID');
        work.set(row.id, row);
      }
    }

    for (const id of new Set([...work.keys(), ...(shared && courseWorkId ? [courseWorkId] : []), ...scopes.keys()])) {
      let assignment = work.get(id);
      if (!assignment) {
        counts.courseworkReads++;
        assignment = await get(path + '/' + id, { fields: 'id,courseId,title,state,updateTime' });
      }
      requireSource(assignment?.id === id && assignment.courseId === courseId
        && ['PUBLISHED', 'DRAFT', 'DELETED'].includes(assignment.state), 'CLASSROOM_COURSEWORK_INVALID');
      const scope = scopes.get(id);
      const collectShared = shared && assignment.state === 'PUBLISHED';
      const collectSpeaking = scope?.deliveryMode === 'docs_cta' && assignment.state === 'PUBLISHED';
      let result;
      if (scope) {
        result = {
          courseId, courseWorkId: id, assignmentCode: scope.assignmentCode, classroomState: assignment.state,
          status: collectSpeaking ? 'snapshot' : assignment.state === 'PUBLISHED' ? 'direct' : 'not_published',
        };
        speakingResults.push(result);
      }
      if (!collectShared && !collectSpeaking) continue;
      if (collectShared) requireSource(versioned(assignment.updateTime), 'CLASSROOM_COURSEWORK_VERSION_INVALID');
      const speakingSubmissions = new Map();
      const speakingDocuments = new Set();
      const beforePages = counts.submissionPages;
      let speakingError;
      for await (const row of pages(get, maxPages, path + '/' + id + '/studentSubmissions', 'studentSubmissions', {
        fields: submissionFields,
      }, page => {
        counts.submissionPages++;
        if (collectSpeaking && !Array.isArray(page.studentSubmissions)) {
          speakingError = 'CLASSROOM_SNAPSHOT_INCOMPLETE';
        }
      })) {
        requireSource(row?.courseId === courseId && row.courseWorkId === id
          && typeof row.id === 'string' && row.id && typeof row.userId === 'string' && row.userId,
        'CLASSROOM_SUBMISSION_IDENTITY');
        const files = (row.assignmentSubmission?.attachments || []).map(value => value.driveFile).filter(Boolean);
        if (collectShared) {
          let personalDocs = 0;
          let attachedTemplate = false;
          for (const file of files) {
            const documentId = String(file.alternateLink || '').match(documentUrl)?.[1];
            if (!documentId) continue;
            requireSource(!file.id || file.id === documentId, 'CLASSROOM_ATTACHMENT_IDENTITY');
            if (templates.has(documentId)) {
              attachedTemplate = true;
              continue;
            }
            personalDocs++;
            const source = { documentId, ...(copyInventory&&row.state?{submissionState:row.state}:{}), classroom: {
              courseId, courseworkId: id, submissionId: row.id, studentId: row.userId, classCode, classroomName,
              homeworkTitle: String(assignment.title || '').slice(0, 300),
              sourceVersion: assignment.updateTime, sourceEventId: ['google', courseId, id, row.id, documentId].join(':'),
            } };
            const key = classroomSourceKey(source);
            const prior = sources.get(key);
            requireSource(!prior || prior.classroom.studentId === row.userId, 'CLASSROOM_SOURCE_OWNER_CONFLICT');
            sources.set(key, source);
          }
          if (copyInventory) {
            requireSource(!seenSubmissions.has(row.id), 'CLASSROOM_SUBMISSION_DUPLICATE');
            seenSubmissions.add(row.id);
            if(members)members.push(copyMember(row));
            if(states)states.push(JSON.stringify([row.id,row.state??'']));
            copyInventory.submissions++;
            if (!personalDocs) {
              if (attachedTemplate) copyInventory.attachedTemplateOnly++;
              else copyInventory.waitingForDocs++;
            }
          }
        }
        if (collectSpeaking && !speakingError) {
          const documents = files.map(file => file.id).filter(Boolean);
          const documentId = documents[0] ?? null;
          if (speakingSubmissions.has(row.id)) speakingError = 'CLASSROOM_SUBMISSION_DUPLICATE';
          else if (documents.length > 1) speakingError = 'CLASSROOM_COPY_AMBIGUOUS';
          else if (documentId && speakingDocuments.has(documentId)) speakingError = 'CLASSROOM_DOCUMENT_DUPLICATE';
          speakingSubmissions.set(row.id, { id: row.id, userId: row.userId, documentId });
          if (documentId) speakingDocuments.add(documentId);
        }
      }
      if (collectSpeaking) {
        // Preserve Speaking's prior one-page contract until its registrar supports larger scopes.
        if (counts.submissionPages - beforePages > 1 || speakingSubmissions.size > 100) {
          speakingError = 'CLASSROOM_SNAPSHOT_INCOMPLETE';
        }
        if (speakingError) Object.assign(result, { status: 'review', reason: speakingError });
        else result.submissions = [...speakingSubmissions.values()];
      }
    }
    return { courseId, sources: [...sources.values()], speaking: speakingResults, counts, ...(copyInventory ? { copyInventory } : {}),
      ...(members?{copySignal:copyDigest(members)}:{}),...(states?{statusDigest:copyDigest(states)}:{}) };
  };
}

// An exclusion from delivery, never an authorization to register or revoke a learner.
// Read a new course snapshot for each scan. An absent or ambiguous row changes nothing.
// Private, operator-confirmed withdrawals only. Never create an identity binding.
// The registration timestamp pins the confirmation to a single enrollment event.
export function createPausedLearnerReader(pool, withdrawals = JSON.parse(process.env.K67_CTA_CONFIRMED_WITHDRAWALS || '[]'),
  teacherAccounts = JSON.parse(process.env.K67_CTA_CONFIRMED_TEACHER_ACCOUNTS || '[]')) {
  // Explicit, course-scoped delivery exclusions only. No name/email matching,
  // Google role changes or ERP grants. Keep the full inventory for audit.
  requireSource(Array.isArray(teacherAccounts), 'CTA_TEACHER_ACCOUNT_CONFIG_INVALID');
  const teachersByCourse = new Map();
  for (const item of teacherAccounts) {
    requireSource(item && numericId(item.course) && typeof item.student==='string' &&
      /^[1-9][0-9]{0,24}$/.test(item.student), 'CTA_TEACHER_ACCOUNT_CONFIG_INVALID');
    const ids=teachersByCourse.get(item.course)??new Set();
    requireSource(!ids.has(item.student),'CTA_TEACHER_ACCOUNT_CONFLICT');
    ids.add(item.student);
    teachersByCourse.set(item.course,ids);
  }
  requireSource(Array.isArray(withdrawals) && withdrawals.every(x => x &&
    [x.course,x.class,x.contact].every(numericId) && typeof x.student==='string' && /^[1-9][0-9]{0,24}$/.test(x.student) && typeof x.stamp==='string' && x.stamp.length>0),
    'CTA_WITHDRAWAL_CONFIG_INVALID');
  for (const field of ['student','contact']) {
    requireSource(new Set(withdrawals.map(x=>x.course+'/'+x[field])).size===withdrawals.length,
      'CTA_WITHDRAWAL_CONFLICT');
  }
  return async courseId => {
    const { rows } = await pool.query(`SELECT m.classroom_user_id AS student, min(lower(trim(e.registration_status))) AS registration
 FROM mapping.classroom_course_mapping c
 JOIN mapping.student_mapping_review m ON m.erp_course_class_id=c.erp_course_class_id
   AND m.classroom_course_id=c.classroom_course_id
 LEFT JOIN mapping.student_identity_mapping i ON i.erp_student_contact_id=m.erp_student_contact_id
 LEFT JOIN mapping.erp_class_membership_snapshot e ON e.erp_course_class_id=c.erp_course_class_id
   AND e.erp_student_contact_id=m.erp_student_contact_id
 WHERE c.classroom_course_id=$1 AND c.status='approved'
   AND (SELECT count(*) FROM mapping.classroom_course_mapping x WHERE x.classroom_course_id=$1)=1
   AND (SELECT count(*) FROM mapping.classroom_course_mapping x WHERE x.erp_course_class_id=c.erp_course_class_id
        AND x.status='approved' AND x.classroom_course_id IS NOT NULL)=1
 GROUP BY m.classroom_user_id
 HAVING count(*)=1 AND bool_and((m.status='approved' AND i.status='approved'
   AND i.google_user_id=m.classroom_user_id AND trim(i.google_email_snapshot)<>''
   AND lower(trim(m.classroom_email_snapshot))=lower(trim(i.google_email_snapshot))
   AND e.source_state='active' AND e.last_seen_at BETWEEN now()-interval '24 hours' AND now()
   AND lower(trim(e.registration_status)) IN ('on_hold','transferred')) IS TRUE)`, [courseId]);
    // Transfers are local to this enrollment. Never carry a dismissal across courses.
    const excluded = new Set();
    const transferred = new Set();
    for (const {student, registration} of rows) {
      if (registration === 'transferred') transferred.add(student);
      if (registration === 'on_hold' || registration === 'transferred') excluded.add(student);
    }
    const dropped = new Set();
    for (const item of withdrawals.filter(x => x.course === courseId)) {
      const check = await pool.query(`SELECT 1 FROM mapping.classroom_course_mapping c
 JOIN mapping.erp_class_membership_snapshot e USING(erp_course_class_id)
 WHERE c.classroom_course_id=$1 AND c.status='approved' AND c.erp_course_class_id::text=$2
   AND e.erp_student_contact_id::text=$3 AND e.registration_updated_at::text=$4
   AND e.source_state='active' AND e.last_seen_at BETWEEN now()-interval '24 hours' AND now()
   AND lower(trim(e.registration_status))='dropped'
   AND (SELECT count(*) FROM mapping.classroom_course_mapping a WHERE a.classroom_course_id=$1)=1
   AND (SELECT count(*) FROM mapping.classroom_course_mapping a WHERE a.erp_course_class_id=c.erp_course_class_id
        AND a.status='approved' AND a.classroom_course_id IS NOT NULL)=1
   AND NOT EXISTS (SELECT 1 FROM mapping.student_identity_mapping i
        WHERE i.google_user_id=$5 OR i.erp_student_contact_id=e.erp_student_contact_id)
   AND NOT EXISTS (SELECT 1 FROM mapping.student_mapping_review r WHERE r.classroom_course_id=$1
        AND (r.classroom_user_id=$5 OR r.erp_student_contact_id=e.erp_student_contact_id)
        AND r.status IS DISTINCT FROM 'superseded')`, [courseId,item.class,item.contact,item.stamp,item.student]);
      if (check.rows.length===1 && !excluded.has(item.student)) {
        dropped.add(item.student);
        excluded.add(item.student);
      }
    }
    const teachers=new Set();
    for(const id of teachersByCourse.get(courseId)??[]){
      if(excluded.has(id))continue;
      excluded.add(id);
      teachers.add(id);
    }
    return Object.assign(excluded, { transferred, dropped, teachers });
  };
}
