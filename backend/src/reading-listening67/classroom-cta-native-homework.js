import crypto from 'node:crypto';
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

const athletesCode='67-reading-athletes-and-stress';
// Pin the exact Classroom issue without publishing course, material or work IDs.
const athletesIssue='ecda7b70b9e1969bf7b2dbcfbadc06c28338c371d936583954dc4ca74da16e6a';

function matchesArchivedSubmission(event,copy,owner){
  return Boolean(copy?.courseId===event.classroom_course_id && copy.courseWorkId===event.coursework_id &&
    copy.id===event.submission_id && copy.userId===event.student_id &&
    ['RETURNED','CREATED'].includes(copy.state) &&
    copy.assignmentSubmission?.attachments?.length===1 &&
    copy.assignmentSubmission.attachments[0].driveFile?.id===event.doc_id &&
    owner?.state==='mapped' && owner.classCode===event.class_name && owner.classId && owner.studentRef);
}

// Pin the inspected snapshots, including the submission version and both identities.
const desolenator='67-reading-the-desolenator';
const mixedSnapshots=new Set(`8a769a1d657150bc7e885335ba315c25209d41bf43f7817c1b4d0938c7f76562
39e7d72615b5aa06efa3880210c9852ea290fe46e20e92f20a7decbdf939a7fc
e41847863b0483da4edb0fe9e2eb237c3b635a84432d0c66972accf8e26213f3
1afe4aba87fb6ec5051dd05e171d1a5d21bcf9dab059411d2ce87b925ef072f3
7639975f0b29d33143d46d712438541887d638545105d90773c0d908389dfb1c
aaf2877155c04a5de9b7b1671be7faa2b90127a78f902b8b1855f983e74c5ced
08b573c693c5322bf6d39b80d0c08470d8b6d27e535aef9100a6fd7fd2902c5b
1dda71a8fdd58a4e48eeb1fdcbb117b59b91fb6367578698999b7b57018e4879
1210440ae123fc5896ccdb7b8af7624408836dc3e11f98eb4199753100b6e90f
cda136b05faf23f544b5bb65a21409febde7b8709f4052704c99cdef61fd250e
fa46e5fff1f454040aedd7fb159fbe8de5bc4774bc43036bfe3cc205a2a0e989
c2c9327bb8ae2da1e2d4780db9903b296969233726c32d68dd77f6796f0402ed
ee8c2736bd68abfe1f85d573873566c74857fa6aa238cdf2786b893613311f69
b1e6b35693805831341b9ebfc6637f99099a5acec9a5d58db32086257605e4df
f466f73f9ce68b17b122b36a0dcb23a801b07528e30483dd92f8c780a6a44635`.split('\n'));

async function checkMixedSnapshot(event,version,template,readClassroom,readFile,learnerCanRead,resolveOwner){
  const {classroom_course_id:courseId,coursework_id:work,submission_id:id,student_id:googleUserId}=event;
  const base='courses/'+courseId;
  const copy=await readClassroom(base+'/courseWork/'+work+'/studentSubmissions/'+id);
  const files=copy.assignmentSubmission.attachments;
  requireReceipt(copy.courseId===courseId&&copy.courseWorkId===work&&copy.id===id&&copy.userId===googleUserId&&
    files.length===1&&files[0].driveFile?.id===event.doc_id,'DOC_CODE_MISMATCH');
  const student=await readClassroom(base+'/students/'+googleUserId,{fields:'profile(emailAddress)'});
  const email=student.profile.emailAddress.toLowerCase();
  const {owners}=await readFile();
  requireReceipt(owners.length===1,'DOC_CODE_MISMATCH');
  const key=JSON.stringify([courseId,work,version,template,id,googleUserId,event.doc_id,
    copy.updateTime,copy.state,email,owners[0].emailAddress.toLowerCase()]);
  requireReceipt(mixedSnapshots.has(crypto.hash('sha256',key)),'DOC_CODE_MISMATCH');
  if(copy.state==='TURNED_IN')requireReceipt(await learnerCanRead(email)===true,'DOC_CODE_MISMATCH');
  const owner=await resolveOwner({courseId,googleUserId,email});
  requireReceipt(owner?.state==='mapped'&&owner.classCode===event.class_name&&owner.studentRef&&owner.classId,
    'CLASSROOM_HOMEWORK_REQUIRES_ERP_REVIEW');
}

// Only these original Classroom snapshots were compared with the old layouts.
// A newer assignment, even for the same lesson, must pass normal verification.
const priorHomeworkVersions=new Map([
  [desolenator,'2026-10-07T01:50:27.870Z'],
  [athletesCode,'2026-10-09T03:11:24.752Z'],
  ['67-listening-natural-dyes','2026-10-18T06:18:20.556Z'],
  ['67-listening-horton-castle','2026-10-10T11:24:32.542Z'],
  ['67-reading-green-roofs','2026-10-02T00:25:41.186Z'],
]);

function historicalHomework(document,code,sourceVersion){
  if(!sourceVersion||priorHomeworkVersions.get(code)!==sourceVersion)return false;
  const lines=[],links=new Set();
  function collect(content){
    for(const node of content||[]){
      if(node.paragraph){
        const runs=node.paragraph.elements.map(e=>e.textRun).filter(Boolean);
        lines.push(runs.map(r=>r.content).join('').trim().replace(/\s+/gu,' '));
        for(const run of runs)if(run.textStyle?.link?.url)links.add(run.textStyle.link.url);
      }
      for(const row of node.table?.tableRows||[])for(const cell of row.tableCells||[])collect(cell.content);
    }
  }
  function visit(tabs){
    for(const tab of tabs||[]){collect(tab.documentTab?.body?.content);visit(tab.childTabs);}
  }
  visit(document.tabs);
  const athletes=code===athletesCode;
  const legacyReading=athletes||code==='67-reading-green-roofs',oldCode=athletes?'67-reading-03':'67-reading-02';
  const markers=lines.filter(s=>/67-(?:reading|listening)-/i.test(s));
  if(legacyReading?(markers.length!==1||markers[0]!==oldCode):markers.length!==0)return false;
  if(lines.some(s=>/NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP (READING|LISTENING)/iu.test(s)))return false;
  const related=[...links].filter(url=>/reading-skills67\/|listening-homework\/|67-(reading|listening)-/i.test(url));
  if(!legacyReading&&related.length)return false;
  if(code===desolenator){
    const text=lines.join('\n').toLowerCase();
    return !text.includes('reading')&&!text.includes('desolenator')&&
      ['WRITING - Phân tích đề bài','Writing Lesson 4','CHÈN ĐIỂM GIỮA TRONG SPEAKING',
        'LISTENING - DICTATION','LISTENING SKILL-BUILDING EXERCISE'].every(label=>text.includes(label.toLowerCase()));
  }
  if(code==='67-listening-natural-dyes')return lines.includes('LISTENING - DICTATION')&&
    lines.includes('LISTENING SKILL-BUILDING EXERCISE')&&lines.includes('TUTOR: So what natural dyes did you look at?');
  if(code==='67-listening-horton-castle')return lines.includes('Reading')&&
    links.has('https://e-learning.youpass.vn/practice/reading/7367')&&
    links.has('https://ducizone.short.gy/writing_lesson_5_dong_y_tuong');
  if(athletes){
    if(!lines.includes('Athletes and stress')||!lines.some(s=>s.startsWith('It isn’t easy being a professional athlete.')))return false;
  }else if(!legacyReading||!lines.includes('Green roofs')||!lines.some(s=>s.startsWith('Rooftops covered with grass')))return false;
  const parts=pairedHomeworkCtaFragments(document,oldCode,'NHẤN VÀO ĐÂY ĐỂ CHẤM BÀI NGAY');
  const href=related[0];
  if(related.length!==1||!URL.canParse(href))return false;
  const url=new URL(href);
  return url.origin==='https://tranhoangduc90.github.io'&&url.pathname==='/izone-ai-team-pages/check-now.html'&&
    !url.username&&!url.password&&!url.hash&&url.searchParams.size===2&&
    url.searchParams.get('documentId')===document.documentId&&url.searchParams.get('assignmentCode')===oldCode&&
    parts.length>0&&parts.every(p=>p.chars.length&&p.chars.every(c=>c.style.link?.url===href));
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
    async inspectIssuedCopy(event,code,assignment,{readDocument,beforeRollout,sourceVersion,templateDocumentId,readClassroom,readFile,learnerCanRead}) {
      const document=await readDocument();
      requireReceipt(document?.documentId===event.doc_id&&document.revisionId,'CTA_DOC_IDENTITY_MISMATCH');
      const label=reading?'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING':listeningLabel;
      let parts;
      try{parts=pairedHomeworkCtaFragments(document,code,label);}
      catch(error){
        if(error.code!=='DOC_CODE_MISMATCH'||beforeRollout!==true||!lessonByCode.has(code)||
          !(Date.parse(sourceVersion)<Date.parse(writeNotBefore))||assignment.code!==code||
          assignment.courseId!==event.classroom_course_id||assignment.courseWorkId!==event.coursework_id||
          assignment.created!==false||!historicalHomework(document,code,sourceVersion))throw error;
        if(code===desolenator)await checkMixedSnapshot(event,sourceVersion,templateDocumentId,
          readClassroom,readFile,learnerCanRead,resolveLegacyOwner);
        if(code===athletesCode){
          const {classroom_course_id:course,coursework_id:work,class_name:group,submission_id:id}=event;
          const issue=JSON.stringify([course,work,group,templateDocumentId,sourceVersion]);
          if(!event.student_id||!id||crypto.hash('sha256',issue)!==athletesIssue)throw error;
          const copy=await readClassroom('courses/'+course+'/courseWork/'+work+'/studentSubmissions/'+id);
          const owner=await resolveLegacyOwner({courseId:course,googleUserId:event.student_id});
          if(!matchesArchivedSubmission(event,copy,owner))throw error;
        }
        // No eligibility, link proof, owner proof or permission to write is implied.
        return {documentId:event.doc_id,status:'historical',assignmentCode:code};
      }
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
