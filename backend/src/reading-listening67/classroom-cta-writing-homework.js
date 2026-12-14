import { createHash } from 'node:crypto';
import { classroomWritingCodes, fastFoodWritingCode, findFastFoodHomeworkCode, findWritingHomeworkCode,
  standaloneHomeworkCodes, writingIdeasCodes, writingHomeworkCatalog } from './classroom-cta-adapters.js';

const invalid = code => { throw Object.assign(Error(code), { code }); };

export function createWritingCopyInspector(submit) {
  return async (event, assignmentCode, {assignmentId,contentVersion}, {templateDocumentId}) => {
    const receipt = await submit({operation:'inspect_writing_copy',event,assignmentId,assignmentCode,
      contentVersion,templateDocumentId});
    if(receipt?.ok!==true || !['eligible','review'].includes(receipt.status) || receipt.documentId!==event.doc_id ||
      receipt.assignmentId!==assignmentId || receipt.assignmentCode!==assignmentCode ||
      receipt.contentVersion!==contentVersion ||
      (receipt.readOnlyVerified!==undefined&&(receipt.readOnlyVerified!==true||receipt.status!=='review'||receipt.linkStatus!=='current')) ||
      !['current','missing','conflict'].includes(receipt.linkStatus)) {
      invalid('CTA_WRITING_COPY_RECEIPT_MISMATCH');
    }
    return receipt;
  };
}

// A single catalog, registration and inspection contract. Retain the historical
// storage namespace for activation pins, receipts, retries, locks and cursors.
// A rollout selects ONE protocol per class. Never resend on transport failure.
export function writingHomeworkRollout(value='legacy') {
  if(typeof value!=='string'||!/^(legacy|pilot:[1-9][0-9]{0,19}|group:(25|50)|all)$/.test(value))
    invalid('CTA_WRITING_ROLLOUT_INVALID');
  const [mode,option]=value.split(':');
  return id=>mode==='all'||(mode==='pilot'?id===option:
    mode==='group'&&createHash('sha256').update(id).digest().readUInt32BE(0)%100<Number(option));
}

function writingPolicy({submit,readOnly=true,scopes=[],excludedCourseIds,writeNotBefore},
    codes,useWriting,legacyName=false) {
  const allowed=new Set(codes);
  const policy=writingHomeworkCatalog[codes[0]];
  if(!policy||allowed.size!==codes.length||codes.some(code=>writingHomeworkCatalog[code]?.namespace!==policy.namespace))
    invalid('CTA_WRITING_HOMEWORK_CONFIGURATION_INVALID');
  const legacy=policy.namespace==='writing_fast_food';
  const useLegacy=id=>legacy&&!useWriting(id);
  const markers=legacy?{findCode:findFastFoodHomeworkCode}:{
    findCode:findWritingHomeworkCode,
    findCodes(document){
      const found=standaloneHomeworkCodes(document,allowed);
      if(!found.length)findWritingHomeworkCode(document);
      return found;
    },
  };
  return {
    name:policy.namespace, family:'writing_homework', ...markers, accepts:code=>allowed.has(code),
    readOnly,writeNotBefore,scopes,excludedCourseIds,
    invalidScope:legacy?'CTA_FAST_FOOD_SCOPE_INVALID':'CTA_WRITING_HOMEWORK_SCOPE_INVALID',
    async registerAssignment({courseId,courseWorkId,assignmentCode,templateDocumentId,sourceVersion,readOnly:preview}){
      const old=useLegacy(courseId);
      if(!(legacyName&&old&&assignmentCode===undefined)&&!allowed.has(assignmentCode))
        invalid('CTA_WRITING_CODE_OUT_OF_SCOPE');
      const body={courseId,courseWorkId,sourceVersion,readOnly:preview};
      if(!old&&legacy&&(!templateDocumentId||typeof templateDocumentId!=='string'))
        invalid('CTA_COURSEWORK_SOURCE_INVALID');
      const receipt=await submit(old?{operation:'register_fast_food',...body}:
        {operation:'register_writing',...body,assignmentCode,templateDocumentId});
      if(!receipt?.assignmentId||(!old&&typeof receipt.assignmentId!=='string')||
          ((!old||preview)&&(!Number.isSafeInteger(receipt.contentVersion)||receipt.contentVersion<1)))
        invalid(old?'CTA_FAST_FOOD_REGISTRATION_UNVERIFIED':'CTA_WRITING_REGISTRATION_UNVERIFIED');
      return receipt;
    },
    inspectCopy:createWritingCopyInspector(submit),
    async registerCopy(event,assignmentCode,receipt){
      if(readOnly)invalid('CTA_WRITING_REGISTRATION_UNVERIFIED');
      const old=useLegacy(event.classroom_course_id);
      if(!(legacyName&&old&&assignmentCode===undefined)&&!allowed.has(assignmentCode))
        invalid('CTA_WRITING_CODE_OUT_OF_SCOPE');
      if(old)return submit(event);
      if(receipt?.status!=='registered'||typeof receipt.assignmentId!=='string'||!receipt.assignmentId||
          !Number.isSafeInteger(receipt.contentVersion)||receipt.contentVersion<1)
        invalid('CTA_WRITING_REGISTRATION_UNVERIFIED');
      const {assignmentId,contentVersion}=receipt;
      const result=await submit({operation:'register_writing_copy',assignmentId,assignmentCode,contentVersion,event});
      const matches=result?.registrations?.filter(row=>row.assignmentCode===assignmentCode);
      if(result?.ok!==true||result.documentId!==event.doc_id||result.registrations?.length!==1||
        matches?.length!==1||matches[0].status!==result.status)invalid('CTA_WRITING_COPY_RECEIPT_MISMATCH');
      return result;
    },
  };
}

export function createWritingHomeworkCtaAdapter(settings){
  const {submit,readOnly=true,scopes=[],writeAllScopes,
    assignmentCodes=readOnly?classroomWritingCodes:writingIdeasCodes}=settings;
  if(typeof submit!=='function'||typeof readOnly!=='boolean'||!Array.isArray(scopes)||
     (!readOnly&&!scopes.length&&writeAllScopes!==true)||!Array.isArray(assignmentCodes)||
     !assignmentCodes.length||!assignmentCodes.every(code=>classroomWritingCodes.includes(code)))
    invalid('CTA_WRITING_HOMEWORK_CONFIGURATION_INVALID');
  return writingPolicy(settings,assignmentCodes,()=>true);
}

// Compatibility for old imports. No separate discovery or document writer.
export const legacyFastFoodPolicy=settings=>writingPolicy(settings,[fastFoodWritingCode],()=>false,true);

export function createWritingHomeworkCatalog({submit,homework,fastFood,rollout}){
  const useWriting=writingHomeworkRollout(rollout);
  const policies=[];
  if(fastFood){
    if(typeof submit!=='function'||!Array.isArray(fastFood.scopes)||
        typeof fastFood.readOnly!=='boolean'||(!fastFood.readOnly&&!fastFood.scopes.length&&fastFood.writeAllScopes!==true))
      invalid('CTA_FAST_FOOD_CONFIGURATION_INVALID');
    policies.push(writingPolicy({...fastFood,submit},[fastFoodWritingCode],useWriting));
  }
  if(homework)policies.push(createWritingHomeworkCtaAdapter({...homework,submit}));
  if(!policies.length)invalid('CTA_WRITING_HOMEWORK_CONFIGURATION_INVALID');
  return {name:'writing_homework',policies};
}
