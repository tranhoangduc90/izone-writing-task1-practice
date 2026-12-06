import { findK67SpeakingCodes } from './classroom-cta-adapters.js';

const prefix = '/api/speaking-homework-independent/internal/classroom-native/';
const speakingCode = /^67-speaking-[a-z0-9_-]+$/;
const digest = /^[a-f0-9]{64}$/;

function check(condition, code) {
  if (!condition) throw Object.assign(Error(code), {code});
}

export function createSpeakingCtaInventoryAdapter({ request, scopes = [], excludedCourseIds = [], readOnly = true, writeAllScopes = false, writeNotBefore, multiCardScopes = [] }) {
  check(readOnly === true || scopes.length || writeAllScopes === true, 'SPEAKING_CLASSROOM_WRITE_SCOPE_REQUIRED');
  check(typeof request === 'function', 'SPEAKING_CLASSROOM_READ_CONFIGURATION_INVALID');
  const key = (courseId,courseWorkId) => courseId+'/'+courseWorkId;
  const scopeId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
  check(multiCardScopes==='all' || Array.isArray(multiCardScopes) &&
    multiCardScopes.every(scope=>scopeId(scope?.courseId)&&scopeId(scope.courseWorkId)),
  'SPEAKING_CLASSROOM_MULTI_SCOPE_INVALID');
  const multi = new Set(multiCardScopes==='all' ? [] : multiCardScopes.map(scope=>key(scope.courseId,scope.courseWorkId)));
  const multiInScope = (courseId,courseWorkId) => multiCardScopes==='all' || multi.has(key(courseId,courseWorkId));
  const cutoff = writeNotBefore === undefined ? -Infinity : Date.parse(writeNotBefore);
  const limited = new Set(scopes.map(scope=>key(scope.courseId,scope.courseWorkId)));
  const excluded = new Set(excludedCourseIds);
  const verifyCopyReceipt = async (operation,event,assignmentCode,version) => {
    check(digest.test(version), 'SPEAKING_CLASSROOM_COPY_RECEIPT_INVALID');
    const {ok,result}=await request(prefix+'copy/'+operation,{
      courseId:event.classroom_course_id,courseWorkId:event.coursework_id,
      documentId:event.doc_id,submissionId:event.submission_id,googleUserId:event.student_id,
      assignmentCode,version,
    });
    const url=URL.canParse(result?.url)?new URL(result.url):null;
    check(ok===true && result?.status==='verified' && result.documentId===event.doc_id &&
      result.assignmentCode===assignmentCode && result.version===version &&
      typeof result.revisionId==='string' && result.revisionId && typeof result.wrote==='boolean' &&
      (operation==='write' || result.wrote===false) && url?.origin==='https://tranhoangduc90.github.io' &&
      /^[/]izone-ai-team-pages[/]speaking-homework[/](?:lesson-[0-9]+[.]html)?$/.test(url.pathname) &&
      url.searchParams.get('documentId')===event.doc_id && url.searchParams.get('assignmentCode')===assignmentCode &&
      url.searchParams.get('contentVersion')===version && url.searchParams.get('classroomHomework')==='1',
    'SPEAKING_CLASSROOM_COPY_RECEIPT_INVALID');
    return result;
  };
  return {
    name: 'speaking_homework', readOnly, writeNotBefore, scopes, excludedCourseIds,
    priorityCourseIds: multiCardScopes==='all' ? [] : multiCardScopes.map(scope=>scope.courseId),
    findCodes: findK67SpeakingCodes,
    accepts: (code,coursework,codes) => speakingCode.test(code) &&
      (codes.length===1 || multiInScope(coursework.courseId,coursework.courseworkId??coursework.courseWorkId)),
    async registerAssignment({ courseId, courseWorkId, assignmentCode, templateDocumentId, sourceVersion, readOnly: checkOnly = readOnly }) {
      const { ok, result } = await request(prefix + 'assignment', {
        courseId, courseWorkId, assignmentCode, templateDocumentId, sourceVersion, checkOnly,
      });
      check(ok === true && (checkOnly ? ['eligible','registered'].includes(result?.status) && result.created === false : result?.status === 'registered') &&
        result.courseId === courseId && result.courseWorkId === courseWorkId && result.assignmentCode === assignmentCode &&
        result.templateDocumentId === templateDocumentId && digest.test(result.version) &&
        (result.status === 'registered' || result.sourceVersion === sourceVersion),
      'SPEAKING_CLASSROOM_ASSIGNMENT_RECEIPT_INVALID');
      return {ok, ...result};
    },
    writesScope(event,sourceVersion) {
      const courseId=event.classroom_course_id;
      return !readOnly && !excluded.has(courseId) && multiInScope(courseId,event.coursework_id) &&
        (!limited.size || limited.has(key(courseId,event.coursework_id))) &&
        (writeNotBefore === undefined || Date.parse(sourceVersion)>=cutoff);
    },
    async registerCopy(event, assignmentCode, assignment) {
      check(!readOnly, 'SPEAKING_CLASSROOM_WRITER_UNAVAILABLE');
      return verifyCopyReceipt('write',event,assignmentCode,assignment.version);
    },
    verifyCopy(event,assignmentCode,version) {
      return verifyCopyReceipt('verify',event,assignmentCode,version);
    },
    async inspectCopy(event, assignmentCode, assignment) {
      const { ok, result } = await request(prefix + 'copy/check', {
        courseId: event.classroom_course_id, courseWorkId: event.coursework_id,
        documentId: event.doc_id, submissionId: event.submission_id, googleUserId: event.student_id,
        assignmentCode, version: assignment.version, checkOnly: true,
        templateDocumentId: assignment.templateDocumentId, sourceVersion: assignment.sourceVersion,
      });
      check(ok === true && result?.status === 'eligible' && result.documentId === event.doc_id &&
        result.assignmentCode === assignmentCode && result.version === assignment.version &&
        typeof result.tabId === 'string' && result.tabId && typeof result.revisionId === 'string' && result.revisionId,
      'SPEAKING_CLASSROOM_COPY_RECEIPT_INVALID');
      return result;
    },
  };
}
