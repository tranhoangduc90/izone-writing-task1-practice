import {isConfirmationUrl} from './classroom-cta-confirmation.js';
import { findK67ListeningHomeworkCode, findReadingHomeworkCode, standaloneHomeworkCodes } from './classroom-cta-adapters.js';
import { hasHomeworkCtaLabel, hasStructuredHomeworkCta, pairedHomeworkCtaFragments } from './web-homework-docs.js';

const listeningLabel = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING';
const routes = {
  reading_homework: '/api/reading-skills67',
  listening_homework: '/api/listening-homework67',
};

function requireReceipt(verified, code) {
  if (!verified) throw Object.assign(Error(code), {code});
}

export function createNativeHomeworkCtaAdapter({name, request, settings, resolveLegacyOwner, inspectConfirmation}) {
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

  // The original lesson and lesson 12 have public page names different from their API routes.
  function page(code) {
    const lesson=lessonByCode.get(code);
    if(!lesson)return null;
    if(!reading)return '/izone-ai-team-pages/listening-homework/'+code.slice('67-listening-'.length)+'.html';
    const slug=lesson.route==='/'?'materials-beyond-concrete':
      lesson.route==='/lesson12'?'butterflies-britain-tfng':lesson.route.slice(1);
    return '/izone-ai-team-pages/reading-skills67/'+slug+'/';
  }

  async function readLegacy(event,code,assignment,entry){
    // This is a one-way read. Never reinterpret a failed native check as permission to write.
    requireReceipt(entry.searchParams.size===5 && entry.searchParams.get('class')===event.class_name &&
      assignment.className===event.class_name && event.class_name && event.student_id && resolveLegacyOwner,
      'CTA_LINK_CONFLICT');
    const owner=await resolveLegacyOwner({courseId:event.classroom_course_id,googleUserId:event.student_id});
    requireReceipt(owner?.state==='mapped'&&owner.classCode===event.class_name&&owner.classId&&owner.studentRef,
      'CTA_LEGACY_OWNER_REVIEW_REQUIRED');
    const {path,search}=endpoint(code,'copy');
    const eligible=await request(path.replace('/admin/classroom-copy','/admin/register-cta'),
      {...event,check_only:true},search);
    requireReceipt(eligible?.ok===true&&eligible.status==='eligible'&&eligible.assignmentCode===code&&
      eligible.documentId===event.doc_id&&eligible.entryUrl===undefined,'CTA_ENTRY_MISMATCH');
    const response=await request(path.replace('/admin/classroom-copy','/entry'),undefined,
      {...search,documentId:event.doc_id},{sendCredential:false});
    const binding=response?.entry;
    requireReceipt(response?.ok===true&&binding?.documentId===event.doc_id&&binding.code===code&&
      binding.version===assignment.version&&binding.classCode===owner.classCode&&binding.classId===owner.classId&&
      binding.studentRef===owner.studentRef&&!binding.classroomHomework,'CTA_ENTRY_MISMATCH');
    return {ok:true,status:'verified',assignmentCode:code,documentId:event.doc_id,version:binding.version};
  }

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
    async readVerified(event,code,assignment,url) {
      if(isConfirmationUrl(url)) {
        requireReceipt(inspectConfirmation,'CTA_CONFIRMATION_UNAVAILABLE');
        return inspectConfirmation(event,code,assignment,url);
      }
      const entry=URL.canParse(url)?new URL(url):null;
      requireReceipt(entry?.origin==='https://tranhoangduc90.github.io' &&
        !entry.username&&!entry.password&&!entry.hash&&entry.pathname===page(code)&&
        entry.searchParams.get('server')==='1'&&entry.searchParams.get('mode')==='student'&&
        entry.searchParams.get('documentId')===event.doc_id && entry.searchParams.get('assignmentCode')===code,
        'CTA_LINK_CONFLICT');
      if(!entry.searchParams.has('classroomHomework'))return readLegacy(event,code,assignment,entry);
      requireReceipt(entry.searchParams.size===6 && entry.searchParams.get('contentVersion')===assignment.version &&
        entry.searchParams.get('classroomHomework')==='1',
        'CTA_LINK_CONFLICT');
      await requestCopy(event,code,assignment,true);
      const {path,search}=endpoint(code,'copy');
      const response=await request(path.replace('/admin/classroom-copy','/entry'),undefined,
        {...search,documentId:event.doc_id},{sendCredential:false});
      const binding=response?.entry;
      requireReceipt(response?.ok===true&&binding?.documentId===event.doc_id&&binding.assignmentCode===code&&
        binding.version===assignment.version&&binding.classroomHomework===true,'CTA_ENTRY_MISMATCH');
      return {ok:true,status:'verified',assignmentCode:code,documentId:event.doc_id,version:binding.version,entryUrl:url};
    },
    // A historical assignment can already point at a legacy binding, Classroom or
    // a confirmation card. Choose from the actual button, never from a failed write.
    async inspectIssuedCopy(event,code,assignment,{readDocument}) {
      const document=await readDocument();
      requireReceipt(document?.documentId===event.doc_id&&document.revisionId,'CTA_DOC_IDENTITY_MISMATCH');
      const label=reading?'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING':listeningLabel;
      const parts=pairedHomeworkCtaFragments(document,code,label);
      const links=parts.flatMap(p=>p.chars.map(c=>c.style.link?.url));
      requireReceipt(links[0]&&links.every(url=>url===links[0]),'CTA_LINK_CONFLICT');
      const proof=await this.readVerified(event,code,assignment,links[0]);
      requireReceipt(proof?.ok===true&&proof.status==='verified'&&proof.documentId===event.doc_id&&
        proof.assignmentCode===code&&proof.version===assignment.version,'CTA_ENTRY_MISMATCH');
      if(proof.confirmationState!==undefined)requireReceipt(['ready','awaiting_student'].includes(proof.confirmationState),
        'CTA_CONFIRMATION_RECEIPT_MISMATCH');
      return {documentId:event.doc_id,status:'eligible',issuedLinkVerified:true,
        ...(proof.confirmationState?{confirmationState:proof.confirmationState}:{})};
    },
    registerCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment),
    inspectCopy: (event, assignmentCode, assignment) => requestCopy(event, assignmentCode, assignment, true),
  };
}

// The 15-minute worker and automatic scan must register the same Classroom
// assignment. Never retry a failed native write through a second publisher.
export function createScheduledHomeworkRegistrar({name,adapter, request, activation, log = () => {}}) {
  const reading=name==='reading_homework';
  if(!routes[name]||(adapter&&adapter.name!==name))throw Error('CTA_NATIVE_HOMEWORK_CONFIG_INVALID');
  return async (event, assignmentCode, _document, context) => {
    const {classroom_course_id: courseId, coursework_id: courseWorkId, class_name: className,
      doc_id, submission_id, student_id} = event;
    const sourceVersion = context.source.classroom.sourceVersion;
    const native = adapter && !adapter.readOnly && adapter.accepts(assignmentCode)
      && !adapter.excludedCourseIds.includes(courseId)
      && (!adapter.scopes.length || adapter.scopes.some(s => s.courseId === courseId && s.courseWorkId === courseWorkId))
      && Number.isFinite(Date.parse(sourceVersion))
      && (!adapter.writeNotBefore || Date.parse(sourceVersion) >= Date.parse(adapter.writeNotBefore));
    if (!native) return reading?request('/api/reading-skills67/admin/register-cta',event):
      request('/api/listening-homework67/admin/register-cta',event,{assignmentCode});
    const scope = {courseId, courseWorkId, assignmentCode, sourceVersion};
    const trace = {stage:'scheduled_'+name, runId:context.runId, ...scope};
    let step = 'assignment';
    try {
      const register=()=>adapter.registerAssignment({...scope,readOnly:false});
      if(activation){
        const result=await activation.scheduled({row:{...scope,runId:context.runId,product:name},register,
          source:context.source,product:adapter,event:{doc_id,submission_id,student_id,
            classroom_course_id:courseId,coursework_id:courseWorkId,class_name:className},
          document:_document,assertOwnership:context.assertOwnership});
        if(result){log({...trace,step:'copy',status:result.status});return result;}
      }
      const assignment = await register();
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

export const createScheduledReadingRegistrar=options=>
  createScheduledHomeworkRegistrar({...options,name:'reading_homework'});
