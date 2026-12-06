import { findK67SpeakingCode } from './classroom-cta-adapters.js';

const prefix = '/api/speaking-homework-independent/internal/classroom-native/';
const speakingCode = /^67-speaking-[a-z0-9_-]+$/;
const digest = /^[a-f0-9]{64}$/;

function check(condition, code) {
  if (!condition) throw Object.assign(Error(code), {code});
}

export function createSpeakingCtaInventoryAdapter({ request, scopes = [], excludedCourseIds = [], readOnly = true, writeAllScopes = false, writeNotBefore }) {
  check(readOnly === true || scopes.length || writeAllScopes === true, 'SPEAKING_CLASSROOM_WRITE_SCOPE_REQUIRED');
  check(typeof request === 'function', 'SPEAKING_CLASSROOM_READ_CONFIGURATION_INVALID');
  return {
    name: 'speaking_homework', readOnly, writeNotBefore, scopes, excludedCourseIds,
    findCode: findK67SpeakingCode,
    accepts: code => speakingCode.test(code),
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
    async registerCopy(event, assignmentCode, assignment) {
      check(!readOnly, 'SPEAKING_CLASSROOM_WRITER_UNAVAILABLE');
      const {ok,result}=await request(prefix+'copy/write',{
        courseId:event.classroom_course_id,courseWorkId:event.coursework_id,
        documentId:event.doc_id,submissionId:event.submission_id,googleUserId:event.student_id,
        assignmentCode,version:assignment.version,
      });
      const url=URL.canParse(result?.url)?new URL(result.url):null;
      check(ok===true && result?.status==='verified' && result.documentId===event.doc_id &&
        result.assignmentCode===assignmentCode && result.version===assignment.version &&
        typeof result.revisionId==='string' && result.revisionId && typeof result.wrote==='boolean' &&
        url?.origin==='https://tranhoangduc90.github.io' &&
        /^[/]izone-ai-team-pages[/]speaking-homework[/](?:lesson-[0-9]+[.]html)?$/.test(url.pathname) &&
        url.searchParams.get('documentId')===event.doc_id && url.searchParams.get('assignmentCode')===assignmentCode &&
        url.searchParams.get('contentVersion')===assignment.version && url.searchParams.get('classroomHomework')==='1',
      'SPEAKING_CLASSROOM_COPY_RECEIPT_INVALID');
      return result;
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
