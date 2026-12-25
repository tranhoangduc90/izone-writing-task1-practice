/**
 * Nhận một event giao Homework như Reading/Listening, không tin URL CTA cũ.
 * Xác minh mapping và bản sao trước đăng ký. Trả verified sau worker/readback;
 * pending là lỗi có thể thử lại cùng event, không giả đã gắn hoặc đã nộp Classroom.
 */
import {WebGradingError} from './web-grader.js';
import {homeworkMarkerTabs,locateReading67Homework,planReading67HomeworkWrite} from './web-homework-docs.js';
const fail=(code,status=409)=>{throw new WebGradingError(code,status);};
// Chọn đúng bài trước bất kỳ ghi nào; một Docs chứa hai mã được quản lý phải dừng.
export function createReading67CtaDispatcher({docs,registrars}){
 if(!registrars?.length||new Set(registrars.map(r=>r.code)).size!==registrars.length)throw Error('CTA_REGISTRARS_INVALID');
 return async (event,{allowPending=true}={})=>{
  const guards=registrars.filter(r=>typeof r.registerCta.authorize==='function');
  let approved;
  if(guards.length){
   if(guards.length!==registrars.length)fail('DOC_IDENTITY_MISMATCH');
   let verified=false,denied;
   for(const r of guards){
    try{approved=await r.registerCta.authorize(event);verified=true;break;}
    catch(error){if(!['CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED','DOCUMENT_OWNER_MISMATCH'].includes(error.code))throw error;denied=error;}
   }
   if(!verified)throw denied;
  }
  const document=await docs.read(event.doc_id);
  approved?.(document);
  if(document.documentId!==event.doc_id)fail('DOC_IDENTITY_MISMATCH');
  const matching=document=>registrars.filter(r=>homeworkMarkerTabs(document,r.code).length);
  const matches=matching(document);
  if(matches.length>1)fail('DOC_CODE_MISMATCH');
  if(!matches.length)return {documentId:event.doc_id,status:'not_applicable',assignmentCode:registrars[0].code};
  const selected=matches[0];
  const documentGuard=doc=>{const current=matching(doc);if(doc.documentId!==event.doc_id||current.length!==1||current[0].code!==selected.code)fail('DOC_CODE_MISMATCH');};
  return selected.registerCta(event,{documentGuard,allowPending});
 };
}
export function createReading67CtaRegistrar({homework,owner,docs,identity,metadata,ownerEntry,publishPending,verifyClassroomCopy,waitMs=12000,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),locate=locateReading67Homework,planWrite=planReading67HomeworkWrite}){
 async function authorize(event){
  if(!owner.checkLegacyOwner)return;
  const target={courseId:event.classroom_course_id,courseWorkId:event.coursework_id,submissionId:event.submission_id,
   documentId:event.doc_id,googleUserId:event.student_id};
  try{return await owner.checkLegacyOwner(target);}
  catch(error){
   if(error.code!=='CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED')throw error;
   const source=await owner.resolveClassroom({courseId:target.courseId,googleUserId:target.googleUserId});
   return owner.checkLegacyOwner({...target,classId:source.classId,studentRef:source.studentRef,
    code:metadata.code,version:metadata.version,lookupIssuedTab:true});
  }
 }
 const register=async (event,{documentGuard,allowPending=true}={})=>{
  await ownerEntry?.refresh?.();
  const check=await authorize(event);
  const document=await docs.read(event.doc_id);
  check?.(document);
  if(document.documentId!==event.doc_id)fail('DOC_IDENTITY_MISMATCH');
  documentGuard?.(document);
  const found=homeworkMarkerTabs(document,metadata.code);
  if(!found.length)return {documentId:event.doc_id,status:'not_applicable',assignmentCode:metadata.code};
  if(found.length!==1)fail('DOC_CODE_MISMATCH');
  const tabId=found[0];
  locate(document,{document_id:event.doc_id,tab_id:tabId,code:metadata.code});
  const checkOpen=async()=>{
   if(!allowPending||!ownerEntry?.publicPolicy.classes.some(c=>c.classCode===event.class_name)||
      !(await identity.classes()).some(c=>c.classCode===event.class_name))fail('CTA_CLASS_MISMATCH',403);
  };
  if(event.check_only){
   await checkOpen();
   await verifyClassroomCopy(event);
   return {documentId:event.doc_id,status:'eligible',assignmentCode:metadata.code};
  }
  let source;
  try { source=await owner.resolveClassroom({courseId:event.classroom_course_id,googleUserId:event.student_id}); }
  catch(error){
   if(!allowPending||!publishPending||!ownerEntry||error.code!=='OWNER_NOT_MAPPED')throw error;
   await checkOpen();
   const fallback=new URL(homework.entryUrl);
   fallback.searchParams.set('mode','student');fallback.searchParams.set('class',event.class_name);
   return publishPending({event,document,binding:{document_id:event.doc_id,tab_id:tabId,code:metadata.code},
    fallbackUrl:fallback.href,documentGuard});
  }
  const person=await identity.member(source.classId,source.studentRef);
  if(person.className!==event.class_name)fail('CTA_CLASS_MISMATCH',403);
  const scope={ownerId:source.studentRef,courseId:source.classId,code:metadata.code,version:metadata.version};
  const target={classId:source.classId,studentRef:source.studentRef,code:metadata.code,version:metadata.version,courseId:event.classroom_course_id,courseWorkId:event.coursework_id,submissionId:event.submission_id,documentId:event.doc_id,tabId};
  await homework.register(scope,target,{documentGuard});
  return waitForReading67Cta({scope,event,tabId,homework,metadata,docs,planWrite,waitMs,sleep});
 };
 if(owner.checkLegacyOwner)register.authorize=authorize;
 return register;
}

export async function waitForReading67Cta({scope,event,tabId,homework,metadata,docs,planWrite,waitMs=12000,
  sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
  const deadline=Date.now()+waitMs;
  do{
   const state=await homework.status(scope);
   if(state.cta==='blocked')fail('CTA_WRITE_BLOCKED');
   if(state.cta==='verified'){
    const entryUrl=state.entryUrl||homework.entryUrl;
    const readback=planWrite(await docs.read(event.doc_id),{document_id:event.doc_id,tab_id:tabId,code:metadata.code},{kind:'cta',payload:{url:entryUrl}});
    if(!readback.verified)fail('DOC_READBACK_FAILED',503);
    return {documentId:event.doc_id,status:'verified',assignmentCode:metadata.code,entryUrl,studentRef:scope.ownerId};
   }
   if(Date.now()>=deadline)break;
   await sleep(250);
  }while(true);
  fail('CTA_PENDING',503);
}
