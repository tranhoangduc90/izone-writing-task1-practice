import {createHmac} from 'node:crypto';
import {createK67InternalClient} from './classroom-cta-clients.js';

const root='https://tranhoangduc90.github.io/izone-ai-team-pages/classroom-confirmation/';
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const known=new Set(['NO_ELIGIBLE_PROFILE','TOO_MANY_PROFILES','OWNER_UNRESOLVED','CLASS_MISMATCH','MAPPING_CONFLICT']);
const fail=code=>{throw Object.assign(Error(code),{code});};

// Only a literal, fully linked personal confirmation card can use this path.
// Never treat a shared product URL, native Google entry or broken link as a token.
export function isConfirmationUrl(url) {
  return typeof url==='string' && url.startsWith(root);
}

export function createConfirmationInspector({name,token,fetcher,onRequest}) {
  if (!/^(reading|listening)_(homework|practice)$/.test(name)||typeof token!=='string'||token.length<32)
    fail('CTA_CONFIRMATION_CONFIGURATION_INVALID');
  const product=name.replace('_','-');
  const client=createK67InternalClient({origin:'http://izone-rl67-cta-confirmation:4341',
    token:createHmac('sha256',token).update('k67-confirmation-inspect-v1:'+product).digest('hex'),fetcher,onRequest});
  return async function inspectConfirmation(event,assignmentCode,assignment,url) {
    const id=typeof url==='string'?url.slice(root.length+1):'';
    if(!idPattern.test(id)||url!==root+'#'+id||!event?.class_name||event.class_name!==assignment?.className||
        !assignment.version||assignment.courseId!==event.classroom_course_id||assignment.courseWorkId!==event.coursework_id||
        assignment.code!==assignmentCode)fail('CTA_CONFIRMATION_SOURCE_MISMATCH');
    const {doc_id:documentId,coursework_id:courseWorkId,classroom_course_id:courseId,
      submission_id:submissionId,student_id:googleUserId,class_name:classCode}=event;
    const result=await client('/internal/inspect',{id,product,assignmentCode,documentId,courseId,
      courseWorkId,submissionId,googleUserId,classCode});
    if(result.ok===true&&result.state==='blocked'&&known.has(result.reason))
      fail('CTA_CONFIRMATION_'+result.reason+'_REVIEW_REQUIRED');
    if(result.ok!==true||!['ready','awaiting_student'].includes(result.state)||
        result.entryUrl!==undefined||result.token!==undefined)fail('CTA_CONFIRMATION_RECEIPT_MISMATCH');
    return {ok:true,documentId,status:'verified',assignmentCode,version:assignment.version,
      confirmationState:result.state,readbackOnly:true};
  };
}
