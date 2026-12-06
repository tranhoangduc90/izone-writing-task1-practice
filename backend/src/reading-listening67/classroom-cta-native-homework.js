import { findK67ListeningHomeworkCode, findReadingHomeworkCode, standaloneHomeworkCodes } from './classroom-cta-adapters.js';
import { hasHomeworkCtaLabel } from './web-homework-docs.js';

const listeningLabel = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING';
const legacyReading = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const routes = {
  reading_homework: '/api/reading-skills67',
  listening_homework: '/api/listening-homework67',
};

function requireReceipt(verified, code) {
  if (!verified) throw Object.assign(Error(code), {code});
}

export function createNativeHomeworkCtaAdapter({name, request, settings}) {
  const {readOnly = true, writeNotBefore, scopes = [], excludedCourseIds = [], lessons} = settings;
  const base = routes[name], reading = name === 'reading_homework';
  const findCode = reading ? findReadingHomeworkCode : findK67ListeningHomeworkCode;
  if (!base || !Array.isArray(lessons) || !lessons.length || new Set(lessons.map(row=>row?.code)).size!==lessons.length ||
      lessons.some(row=>!(reading ? /^67-reading-[a-z0-9-]+$/ : /^67-listening-[a-z0-9-]+$/).test(row?.code || '') ||
        (reading && !/^\/(?:[a-z0-9-]+)?$/.test(row.route || 'invalid')) ||
        (!reading && row.route!==undefined) ||
        (row.code===legacyReading && !/^[A-Za-z0-9_-]{20,200}$/.test(row.templateDocumentId || ''))) ||
      (!readOnly && !scopes.length && settings.writeAllScopes!==true))
    throw Error('CTA_NATIVE_HOMEWORK_CONFIG_INVALID');
  const lessonByCode = new Map(lessons.map(row=>[row.code,row]));
  const endpoint = (code,action)=>{
    const lesson=lessonByCode.get(code);
    const mount=reading && lesson.route!=='/' ? lesson.route : '';
    return {path:base+mount+'/admin/classroom-'+action,search:reading ? undefined : {assignmentCode:code}};
  };

  async function requestCopy(event, assignmentCode, assignment, checking = false) {
    const {path,search}=endpoint(assignmentCode,'copy');
    const {class_name: _className,...body}=event;
    const receipt=await request(path,checking ? {...body,check_only:true} : body,search);
    requireReceipt(receipt?.ok===true && receipt.documentId===event.doc_id && receipt.assignmentCode===assignmentCode &&
      receipt.version===assignment.version, 'CTA_NATIVE_HOMEWORK_COPY_RECEIPT_INVALID');
    if (checking) {
      requireReceipt(receipt.status==='eligible' && receipt.entryUrl===undefined, 'CTA_NATIVE_HOMEWORK_COPY_RECEIPT_INVALID');
      return receipt;
    }
    const entry = URL.canParse(receipt.entryUrl) ? new URL(receipt.entryUrl) : null;
    requireReceipt(receipt.status==='verified' && entry?.protocol==='https:' &&
      entry.searchParams.get('documentId')===event.doc_id && entry.searchParams.get('assignmentCode')===assignmentCode &&
      entry.searchParams.get('contentVersion')===assignment.version && entry.searchParams.get('classroomHomework')==='1',
    'CTA_NATIVE_HOMEWORK_COPY_RECEIPT_INVALID');
    return receipt;
  }

  return {
    name, findCode, readOnly, writeNotBefore, scopes, excludedCourseIds,
    findCodes(document) {
      if (!reading && !hasHomeworkCtaLabel(document,listeningLabel)) return [];
      // Per-lesson source verification checks occurrence count, exact CTA and
      // status cell. A duplicate of one code cannot suppress other cards.
      return standaloneHomeworkCodes(document,lessonByCode);
    },
    accepts(code) { return lessonByCode.has(code); },
    async registerAssignment({courseId,courseWorkId,assignmentCode,templateDocumentId,sourceVersion,readOnly}) {
      const lesson=lessonByCode.get(assignmentCode);
      if(lesson.templateDocumentId && lesson.templateDocumentId!==templateDocumentId)
        requireReceipt(false,'CTA_LEGACY_TEMPLATE_REVIEW_REQUIRED');
      const {path,search}=endpoint(assignmentCode,'assignment');
      const result=await request(path,{classroom_course_id:courseId,coursework_id:courseWorkId,
        source_version:sourceVersion,...(readOnly ? {check_only:true} : {})},search);
      requireReceipt(result?.ok===true && result.courseId===courseId && result.courseWorkId===courseWorkId &&
        result.code===assignmentCode && result.templateDocumentId===templateDocumentId &&
        typeof result.version==='string' && result.version.length>0 && (!readOnly || result.created===false),
      'CTA_NATIVE_HOMEWORK_ASSIGNMENT_RECEIPT_INVALID');
      return result;
    },
    registerCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment),
    inspectCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment, true),
  };
}
