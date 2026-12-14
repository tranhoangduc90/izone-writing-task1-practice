import { classroomWritingCodes, findWritingHomeworkCode, standaloneHomeworkCodes, writingIdeasCodes } from './classroom-cta-adapters.js';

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

export function createWritingHomeworkCtaAdapter({
  submit, readOnly = true, scopes = [], excludedCourseIds, writeAllScopes, writeNotBefore,
  assignmentCodes = readOnly ? classroomWritingCodes : writingIdeasCodes,
}) {
  if (typeof submit !== 'function' || typeof readOnly !== 'boolean' || !Array.isArray(scopes) ||
      (!readOnly && !scopes.length && writeAllScopes !== true) ||
      !Array.isArray(assignmentCodes) || !assignmentCodes.length ||
      new Set(assignmentCodes).size !== assignmentCodes.length ||
      !assignmentCodes.every(code => classroomWritingCodes.includes(code))) {
    invalid('CTA_WRITING_HOMEWORK_CONFIGURATION_INVALID');
  }
  const allowed = new Set(assignmentCodes);
  return {
    name:'writing_homework', findCode:findWritingHomeworkCode, accepts:code=>allowed.has(code),
    findCodes(document) {
      const codes=standaloneHomeworkCodes(document,allowed);
      if (!codes.length) findWritingHomeworkCode(document);
      return codes;
    },
    readOnly, writeNotBefore, scopes, excludedCourseIds, invalidScope:'CTA_WRITING_HOMEWORK_SCOPE_INVALID',
    async registerAssignment({courseId,courseWorkId,assignmentCode,templateDocumentId,sourceVersion,readOnly}) {
      const receipt = await submit({operation:'register_writing',courseId,courseWorkId,assignmentCode,
        templateDocumentId,sourceVersion,readOnly});
      if(typeof receipt?.assignmentId !== 'string' || !receipt.assignmentId ||
        !Number.isSafeInteger(receipt.contentVersion) || receipt.contentVersion<1) {
        invalid('CTA_WRITING_REGISTRATION_UNVERIFIED');
      }
      return receipt;
    },
    inspectCopy:createWritingCopyInspector(submit),
    async registerCopy(event,assignmentCode,receipt) {
      if(readOnly || receipt.status!=='registered') invalid('CTA_WRITING_REGISTRATION_UNVERIFIED');
      const {assignmentId,contentVersion}=receipt;
      const result=await submit({operation:'register_writing_copy',assignmentId,assignmentCode,contentVersion,event});
      const matches=result?.registrations?.filter(row=>row.assignmentCode===assignmentCode);
      if(result?.ok!==true || result.documentId!==event.doc_id || result.registrations?.length!==1 ||
        matches?.length!==1 || matches[0].status!==result.status) invalid('CTA_WRITING_COPY_RECEIPT_MISMATCH');
      return result;
    },
  };
}
