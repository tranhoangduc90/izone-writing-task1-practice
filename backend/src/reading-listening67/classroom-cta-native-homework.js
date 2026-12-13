import { findK67ListeningHomeworkCode, findReadingHomeworkCode, standaloneHomeworkCodes } from './classroom-cta-adapters.js';
import { hasHomeworkCtaLabel, hasStructuredHomeworkCta } from './web-homework-docs.js';

const listeningLabel = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING';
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
        (!reading && row.route!==undefined)) ||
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
      // Verify each card independently after discovering its code.
      const codes=standaloneHomeworkCodes(document,lessonByCode);
      if (reading || hasHomeworkCtaLabel(document,listeningLabel)) return codes;
      return codes.filter(code=>hasStructuredHomeworkCta(document,code));
    },
    accepts(code) { return lessonByCode.has(code); },
    async registerAssignment({courseId,courseWorkId,assignmentCode,sourceVersion,readOnly}) {
      const {path,search}=endpoint(assignmentCode,'assignment');
      const result=await request(path,{classroom_course_id:courseId,coursework_id:courseWorkId,
        source_version:sourceVersion,...(readOnly ? {check_only:true} : {})},search);
      requireReceipt(result?.ok===true && result.courseId===courseId && result.courseWorkId===courseWorkId &&
        result.code===assignmentCode &&
        typeof result.version==='string' && result.version.length>0 && (!readOnly || result.created===false),
      'CTA_NATIVE_HOMEWORK_ASSIGNMENT_RECEIPT_INVALID');
      return result;
    },
    registerCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment),
    inspectCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment, true),
  };
}

// The 15-minute worker and automatic scan must register the same Classroom
// assignment. Never retry a failed native write through a second publisher.
export function createScheduledReadingRegistrar({adapter, request, log = () => {}}) {
  return async (event, assignmentCode, _document, context) => {
    const {classroom_course_id: courseId, coursework_id: courseWorkId, class_name: className,
      doc_id, submission_id, student_id} = event;
    const sourceVersion = context.source.classroom.sourceVersion;
    const native = adapter && !adapter.readOnly && adapter.accepts(assignmentCode)
      && !adapter.excludedCourseIds.includes(courseId)
      && (!adapter.scopes.length || adapter.scopes.some(s => s.courseId === courseId && s.courseWorkId === courseWorkId))
      && Number.isFinite(Date.parse(sourceVersion))
      && (!adapter.writeNotBefore || Date.parse(sourceVersion) >= Date.parse(adapter.writeNotBefore));
    if (!native) return request('/api/reading-skills67/admin/register-cta', event);
    const scope = {courseId, courseWorkId, assignmentCode, sourceVersion};
    const trace = {stage:'scheduled_reading_homework', runId:context.runId, ...scope};
    let step = 'assignment';
    try {
      const assignment = await adapter.registerAssignment({...scope, readOnly:false});
      requireReceipt(assignment.status === 'registered' && assignment.className === className,
        'CTA_CLASS_MISMATCH');
      step = 'ownership';
      await context.assertOwnership();
      step = 'copy';
      const result = await adapter.registerCopy({doc_id, submission_id, student_id,
        classroom_course_id:courseId, coursework_id:courseWorkId}, assignmentCode, assignment);
      log({...trace, step, status:result.status});
      return result;
    } catch (error) {
      log({...trace, step, status:'error', errorCode:/^[A-Z0-9_]{1,100}$/.test(error?.code) ? error.code : 'CTA_UNKNOWN'});
      throw error;
    }
  };
}
