import {createHash} from 'node:crypto';
import {verifyClassroomCopy} from './cta-confirmation-client.js';
import {WebGradingError} from './web-grader.js';
import {homeworkMarkerTabs} from './web-homework-docs.js';

const decimalId = /^[1-9][0-9]{0,19}$/;
const subjectId = /^[1-9][0-9]{0,39}$/;
const fileId = /^[A-Za-z0-9_-]{20,200}$/;
const submissionId = /^[A-Za-z0-9_-]{1,200}$/;
const workspacePattern = /^classroom-([1-9][0-9]{0,19})-([1-9][0-9]{0,19})$/;
const docsMime = 'application/vnd.google-apps.document';
const fail = (code, status = 409) => { throw new WebGradingError(code, status); };

export const isClassroomHomeworkScope = value => typeof value === 'string' && workspacePattern.test(value);

export function classroomHomeworkScope(courseId, courseWorkId, googleUserId) {
  if (![courseId, courseWorkId].every(id => typeof id === 'string' && decimalId.test(id)) ||
      typeof googleUserId !== 'string' || !subjectId.test(googleUserId))
    fail('DOC_IDENTITY_MISMATCH');
  // The synthetic learner key has no ERP meaning and stays stable across work in this Classroom.
  const digest = createHash('sha256').update(JSON.stringify(['classroom-homework-learner', courseId, googleUserId])).digest('hex');
  const ownerId = [digest.slice(0, 8), digest.slice(8, 12), '8' + digest.slice(13, 16),
    'a' + digest.slice(17, 20), digest.slice(20, 32)].join('-');
  return {ownerId, courseId: ['classroom', courseId, courseWorkId].join('-')};
}

export function createClassroomHomeworkSource({auth, docs, locate, metadata, authority,
  allowReadOnlyCopy = false, fetcher = fetch, submittedReopenCourseIds = [], submittedOwnerEmails = []}) {
  const allRegisteredCourses = Array.isArray(submittedReopenCourseIds) &&
    submittedReopenCourseIds.length === 1 && submittedReopenCourseIds[0] === '*';
  if (!Array.isArray(submittedReopenCourseIds) || !allRegisteredCourses &&
      submittedReopenCourseIds.some(id => typeof id !== 'string' || !decimalId.test(id)))
    throw Error('CLASSROOM_HOMEWORK_SUBMITTED_SCOPES_INVALID');
  if (typeof authority?.course !== 'function' || typeof authority?.learner !== 'function')
    throw Error('CLASSROOM_HOMEWORK_MAPPING_AUTHORITY_REQUIRED');
  const verifyCopy = verifyClassroomCopy(auth, {fetcher});

  async function google(url) {
    const credential = await auth.getAccessToken();
    const token = typeof credential === 'string' ? credential : credential?.token;
    if (!token) fail('DOC_GOOGLE_AUTH_UNAVAILABLE', 503);
    let response;
    try {
      response = await fetcher(url, {
        redirect: 'error', signal: AbortSignal.timeout(5000), headers: {authorization: 'Bearer ' + token},
      });
    } catch {
      fail('DOC_TRANSPORT_UNAVAILABLE', 503);
    }
    if (!response.ok) fail('DOC_HTTP_' + response.status, response.status === 404 ? 404 : 503);
    return response.json();
  }

  async function readFile(documentId) {
    if (typeof documentId !== 'string' || !fileId.test(documentId)) fail('DOC_IDENTITY_MISMATCH');
    const query = new URLSearchParams({fields: 'id,mimeType,trashed,owners(emailAddress)', supportsAllDrives: 'true'});
    const file = await google('https://www.googleapis.com/drive/v3/files/' + documentId + '?' + query);
    if (file.id !== documentId || file.trashed === true) fail('DOC_IDENTITY_MISMATCH');
    return file;
  }

  async function learnerCanRead(documentId,email) {
    let pageToken;
    for(let page=0;page<5;page++){
      const query=new URLSearchParams({
        supportsAllDrives:'true',pageSize:'100',
        fields:'nextPageToken,permissions(type,role,emailAddress,deleted,pendingOwner,expirationTime)',
        ...(pageToken?{pageToken}:{}),
      });
      const list=await google('https://www.googleapis.com/drive/v3/files/'+documentId+'/permissions?'+query);
      if(list.permissions?.some(p=>p.type==='user'&&['reader','commenter','writer'].includes(p.role)&&
        p.emailAddress?.toLowerCase()===email&&!p.deleted&&!p.pendingOwner&&
        (!p.expirationTime||Date.parse(p.expirationTime)>Date.now())))return true;
      if(!list.nextPageToken||list.nextPageToken===pageToken)return false;
      pageToken=list.nextPageToken;
    }
    return false;
  }

  function readMarker(document, documentId, {template = false} = {}) {
    if (document?.documentId !== documentId || !Array.isArray(document.tabs) || !document.tabs.length ||
        (!template && !allowReadOnlyCopy && !document.revisionId)) fail('DOC_IDENTITY_MISMATCH');
    const tabs = homeworkMarkerTabs(document, metadata.code);
    if (tabs.length > 1) fail('DOC_CODE_MISMATCH');
    if (tabs.length) locate(document, {document_id: documentId, tab_id: tabs[0], code: metadata.code});
    return tabs[0];
  }

  async function selectTemplate(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length)
      fail('DOC_CODE_MISMATCH');
    const candidates = [];
    for (const id of ids) {
      if ((await readFile(id)).mimeType === docsMime &&
          readMarker(await docs.read(id, {publishedOnly: true}), id, {template: true})) candidates.push(id);
    }
    if (candidates.length !== 1) fail('DOC_CODE_MISMATCH');
    return candidates[0];
  }

  async function resolveAuthority(read) {
    let result;
    try { result = await read(); }
    catch { fail('OWNER_SOURCE_UNAVAILABLE', 503); }
    if (!['mapped','unmapped'].includes(result?.state)) fail('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW');
    return result;
  }

  function assertSameAuthority(previous, current) {
    if (previous.authorityClassId!==current.authorityClassId ||
        previous.authorityStudentRef!==current.authorityStudentRef) fail('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW');
  }

  async function resolvedLearner(courseId, googleUserId, email) {
    const selected = await resolveAuthority(() => authority.learner({courseId,googleUserId,email}));
    if (selected.state==='mapped' && (!selected.classId || !selected.studentRef)) fail('CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW');
    return selected;
  }

  function learnerAuthority(learner) {
    return learner.state==='mapped'?{authorityClassId:learner.classId,authorityStudentRef:learner.studentRef}:{};
  }

  async function assertTargetAuthority(target) {
    assertSameAuthority(target, learnerAuthority(await resolvedLearner(target.courseId,target.googleUserId,null)));
  }

  async function inspectAssignment({classroom_course_id: courseId, coursework_id: courseWorkId, source_version: sourceVersion}) {
    if (![courseId, courseWorkId].every(id => typeof id === 'string' && decimalId.test(id)) ||
        typeof sourceVersion !== 'string' || !Number.isFinite(Date.parse(sourceVersion))) fail('DOC_IDENTITY_MISMATCH');
    await resolveAuthority(() => authority.course(courseId));
    const base = 'https://classroom.googleapis.com/v1/courses/' + courseId;
    const [course, work] = await Promise.all([
      google(base + '?fields=id,name,courseState'),
      google(base + '/courseWork/' + courseWorkId),
    ]);
    if (course.id !== courseId || course.courseState !== 'ACTIVE' || !course.name?.trim() ||
        work.id !== courseWorkId || work.courseId !== courseId || work.state !== 'PUBLISHED' ||
        work.workType !== 'ASSIGNMENT' || work.updateTime !== sourceVersion || !Array.isArray(work.materials))
      fail('DOC_TARGET_CHANGED');
    const ids = work.materials.filter(row => row.driveFile?.shareMode === 'STUDENT_COPY').map(row => row.driveFile.driveFile?.id);
    return {courseId, courseWorkId, className: course.name, code: metadata.code, version: metadata.version,
      templateDocumentId: await selectTemplate(ids)};
  }

  async function verifyCustody(event, previous = null, account = null, readIssuedLink = null) {
    const {classroom_course_id: courseId, coursework_id: courseWorkId, submission_id: submission,
      student_id: googleUserId, doc_id: documentId} = event;
    const scope = classroomHomeworkScope(courseId, courseWorkId, googleUserId);
    if (typeof submission !== 'string' || !submissionId.test(submission) ||
        typeof documentId !== 'string' || !fileId.test(documentId)) fail('DOC_IDENTITY_MISMATCH');
    if (account && (account.sub !== googleUserId || account.email_verified !== true))
      fail('DOCUMENT_OWNER_MISMATCH', 403);

    const courseUrl = 'https://classroom.googleapis.com/v1/courses/' + courseId;
    const checkSubmitted = Boolean(previous && readIssuedLink &&
      (allRegisteredCourses || submittedReopenCourseIds.includes(courseId)));
    const courseFields = new URLSearchParams({fields: checkSubmitted?'id,name,courseState,ownerId':'id,name,courseState'});
    const rosterFields = new URLSearchParams({fields: 'courseId,userId,profile(id,name(fullName),emailAddress)'});
    const [source, course, student, file] = await Promise.all([
      verifyCopy(event, {nativeHomework: true}).catch(error => {
        if (error.code === 'CLASSROOM_COPY_NOT_VERIFIED') fail('DOCUMENT_OWNER_MISMATCH', 403);
        if (error.code === 'CLASSROOM_SOURCE_FORBIDDEN') fail('CLASSROOM_SOURCE_FORBIDDEN', 403);
        fail('DOC_TRANSPORT_UNAVAILABLE', 503);
      }),
      google(courseUrl + '?' + courseFields),
      google(courseUrl + '/students/' + googleUserId + '?' + rosterFields),
      readFile(documentId),
    ]);
    const email = student.profile?.emailAddress?.toLowerCase();
    if (course.id !== courseId || course.courseState !== 'ACTIVE' || !course.name?.trim() ||
        student.courseId !== courseId || student.userId !== googleUserId || student.profile?.id !== googleUserId ||
        !student.profile.name?.fullName?.trim() || !email || file.mimeType !== docsMime ||
        file.owners?.length !== 1 || !file.owners[0].emailAddress ||
        (account && account.email?.toLowerCase() !== email))
      fail('DOCUMENT_OWNER_MISMATCH', 403);

    const owner=file.owners[0].emailAddress.toLowerCase();
    const transferred=owner!==email;
    if(transferred) {
      if(!checkSubmitted||source.submissionState!=='TURNED_IN'||!subjectId.test(course.ownerId||'')||!submittedOwnerEmails.includes(owner))
        fail('DOCUMENT_OWNER_MISMATCH',403);
      const teacher=await google(courseUrl+'/teachers/'+course.ownerId+'?fields=courseId,userId,profile(id,emailAddress)');
      if(teacher?.courseId!==courseId||teacher.userId!==course.ownerId||teacher.profile?.id!==course.ownerId||
        teacher.profile.emailAddress?.toLowerCase()!==owner)fail('CLASSROOM_HOMEWORK_SUBMITTED_OWNER_UNVERIFIED',403);
      if(!await learnerCanRead(documentId,email))fail('CLASSROOM_HOMEWORK_SUBMITTED_LEARNER_ACCESS_MISSING',403);
    }

    return {courseId,courseWorkId,submission,googleUserId,documentId,scope,source,course,student,email,transferred};
  }

  async function checkLegacyOwner(target, readIssuedLink) {
    const {transferred}=await verifyCustody({
      classroom_course_id:target.courseId,coursework_id:target.courseWorkId,
      submission_id:target.submissionId,student_id:target.googleUserId,doc_id:target.documentId,
    },target,null,readIssuedLink);
    if(!transferred)return;
    const link=await readIssuedLink(target);
    if(typeof link!=='string'||!link.startsWith('https://'))fail('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED',403);
    const document=await docs.read(target.documentId);
    const tabId=readMarker(document,target.documentId);
    if(!tabId||tabId!==target.tabId)fail('DOC_TARGET_CHANGED');
    const assertCurrent=doc=>{
      if(doc.documentId!==target.documentId||readMarker(doc,target.documentId)!==tabId)fail('DOC_TARGET_CHANGED');
      checkIssuedLink(doc,target.documentId,tabId,link);
    };
    checkIssuedLink(document,target.documentId,tabId,link);
    return assertCurrent;
  }

  function checkIssuedLink(document, documentId, tabId, link, sourceMode) {
    const {cta}=locate(document,{document_id:documentId,tab_id:tabId,code:metadata.code,...(sourceMode?{sourceMode}:{})});
    if(!cta.fragments.length||!cta.fragments.every(f=>f.chars.length&&f.chars.every(c=>c.style.link?.url===link)))
      fail('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED',403);
  }

  async function attest(event, previous = null, account = null, readIssuedLink = null, requireIssuedLink = false, observeIssuedLink = false) {
    const {courseId,courseWorkId,submission,googleUserId,documentId,scope,source,course,student,email,transferred}=
      await verifyCustody(event,previous,account,readIssuedLink);
    let issuedLink;
    const learner = await resolvedLearner(courseId,googleUserId,email);
    const matchedAuthority = learnerAuthority(learner);
    if (previous) assertSameAuthority(previous,matchedAuthority);
    const templateDocumentId = await selectTemplate(source.templates);
    const document=await docs.read(documentId);
    const tabId = readMarker(document, documentId);
    if (!tabId) fail('DOC_CODE_MISMATCH');
    if(transferred||requireIssuedLink) {
      issuedLink=await readIssuedLink?.(previous);
      if(typeof issuedLink!=='string'||!issuedLink.startsWith('https://'))
        fail('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED',403);
      if(tabId!==previous.tabId)fail('CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED',403);
      checkIssuedLink(document,documentId,tabId,issuedLink,'classroom_homework');
    }

    const target = {
      sourceMode: 'classroom_homework', classId: scope.courseId, studentRef: scope.ownerId,
      code: metadata.code, version: metadata.version, courseId, courseWorkId, submissionId: submission,
      documentId, tabId, googleUserId, templateDocumentId, ...matchedAuthority,
    };
    if (previous && Object.entries(target).some(([key, value]) => previous[key] !== value)) fail('DOC_TARGET_CHANGED');
    if(issuedLink)Object.defineProperty(target,'checkIssued',{value:doc=>{
      if(doc.documentId!==documentId||readMarker(doc,documentId)!==tabId)fail('DOC_TARGET_CHANGED');
      checkIssuedLink(doc,documentId,tabId,issuedLink,'classroom_homework');
    }});
    // The source and owner have passed the original checks. Reuse this document,
    // and defer the extra query until a new support decision is actually needed.
    const verifyEntryLink=async()=>{
      if(issuedLink)return true;
      if(!previous)return false;
      const link=await readIssuedLink(previous);
      if(typeof link!=='string'||!link.startsWith('https://'))return false;
      try{
        checkIssuedLink(document,documentId,tabId,link,'classroom_homework');
        return true;
      }catch(error){
        if(error.code==='CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED')return false;
        throw error;
      }
    };
    return {...(observeIssuedLink?{verifyEntryLink,observedVersion:source.observedVersion}:{}),target, scope: {...scope, code: metadata.code, version: metadata.version},
      ...(requireIssuedLink&&learner.state==='mapped'?{erpSelection:{classId:learner.classId,studentRef:learner.studentRef,
        classCode:learner.classCode,name:student.profile.name.fullName}}:{}),
      student: {ownerId: scope.ownerId, courseId: scope.courseId, erpId: null,
        name: student.profile.name.fullName, className: course.name}};
  }

  return {
    checkLegacyOwner, attest, inspectAssignment, assertTargetAuthority,
    async verify(target, account, readIssuedLink, {requireIssuedLink = false, observeIssuedLink = false} = {}) {
      if (target?.sourceMode !== 'classroom_homework') fail('DOC_IDENTITY_MISMATCH');
      return attest({
        classroom_course_id: target.courseId, coursework_id: target.courseWorkId, submission_id: target.submissionId,
        student_id: target.googleUserId, doc_id: target.documentId,
      }, target, account, readIssuedLink, requireIssuedLink, observeIssuedLink);
    },
  };
}

const sourceAccessErrors = new Set(['CLASSROOM_SOURCE_FORBIDDEN','DOC_HTTP_403','DOC_HTTP_404']);

// Repeat the full Classroom check with one identity. Never join facts from two grants.
export function withClassroomHomeworkFallback(primary, fallback, log = () => {}) {
  if (!fallback) return primary;
  function read(operation) {
    return async (...args) => {
      try {
        return await primary[operation](...args);
      } catch(error) {
        if (!sourceAccessErrors.has(error.code)) throw error;
        const target=args[0];
        log({event:'classroom_homework_source_fallback',operation,
          courseId:target.courseId??target.classroom_course_id,
          courseWorkId:target.courseWorkId??target.coursework_id});
        return fallback[operation](...args);
      }
    };
  }
  return {
    inspectAssignment:read('inspectAssignment'),
    checkLegacyOwner:read('checkLegacyOwner'),
    attest:read('attest'),
    verify:read('verify'),
    assertTargetAuthority:primary.assertTargetAuthority,
  };
}

export function classroomHomeworkDocs(primary, fallback) {
  if (!fallback) return primary;
  return {async read(id,options) {
    try {
      return await primary.read(id,options);
    } catch(error) {
      if (!sourceAccessErrors.has(error.code)) throw error;
      return fallback.read(id,options);
    }
  }};
}
