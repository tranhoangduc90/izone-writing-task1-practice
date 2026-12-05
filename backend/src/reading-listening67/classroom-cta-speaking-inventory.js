import { findK67SpeakingCode } from './classroom-cta-adapters.js';

const prefix = '/api/speaking-homework-independent/internal/classroom-native/';
const speakingCode = /^67-speaking-[a-z0-9_-]+$/;
const digest = /^[a-f0-9]{64}$/;

function check(condition, code) {
  if (!condition) throw Object.assign(Error(code), {code});
}

export function createSpeakingCtaInventoryAdapter({ request, scopes = [], excludedCourseIds = [], readOnly = true }) {
  check(readOnly === true, 'SPEAKING_CLASSROOM_WRITER_UNAVAILABLE');
  check(typeof request === 'function', 'SPEAKING_CLASSROOM_READ_CONFIGURATION_INVALID');
  return {
    name: 'speaking_homework', readOnly, scopes, excludedCourseIds,
    findCode: findK67SpeakingCode,
    accepts: code => speakingCode.test(code),
    async registerAssignment({ courseId, courseWorkId, assignmentCode, templateDocumentId, sourceVersion }) {
      const { ok, result } = await request(prefix + 'assignment', {
        courseId, courseWorkId, assignmentCode, templateDocumentId, sourceVersion, checkOnly: true,
      });
      check(ok === true && ['eligible','registered'].includes(result?.status) && result.created === false &&
        result.courseId === courseId && result.courseWorkId === courseWorkId && result.assignmentCode === assignmentCode &&
        result.templateDocumentId === templateDocumentId && digest.test(result.version) &&
        (result.status === 'registered' || result.sourceVersion === sourceVersion),
      'SPEAKING_CLASSROOM_ASSIGNMENT_RECEIPT_INVALID');
      return {ok, ...result};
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
