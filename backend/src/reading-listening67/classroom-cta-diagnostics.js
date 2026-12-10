const reasonStages = new Map([
  ['SOURCE_DOC_ID_MISMATCH', 'read_source'],
  ['DOC_PLAN_TARGET_MISMATCH', 'plan_write'],
  ['EXISTING_HOMEWORK_TARGET_MISMATCH', 'verify_binding'],
  ['DOC_LINKED_TO_OTHER_BINDING', 'verify_binding'],
  ['CTA_DOC_READ_TIMEOUT', 'read_source'],
  ['CTA_CLASSROOM_PROOF_TIMEOUT', 'copy_proof'],
  ['CTA_OWNER_LOOKUP_TIMEOUT', 'verify_owner'],
  ['CTA_BINDING_CHECK_TIMEOUT', 'verify_binding'],
  ['CTA_HOMEWORK_DEPENDENCY_TIMEOUT', 'register'],
  ['CTA_HOMEWORK_READBACK_PENDING', 'readback'],
  ['CTA_HOMEWORK_REGISTRATION_FAILED', 'register'],
]);
const identityFields = ['classId', 'studentRef', 'code', 'documentId', 'tabId', 'courseId', 'courseWorkId', 'submissionId'];

export function ctaErrorDetail(value) {
  const { reason, fields, requestId, httpStatus: status } = value ?? {};
  const detail = {};
  if (Number.isInteger(status) && status >= 400 && status <= 599) detail.httpStatus = status;
  if (typeof requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)) {
    detail.requestId = requestId;
  }
  const stage = reasonStages.get(reason);
  if (stage) {
    detail.reason = reason;
    detail.step = stage;
    if (Array.isArray(fields)) detail.fields = identityFields.filter(field => fields.includes(field));
  }
  return detail;
}

const automaticStages = new Set(['automatic_classroom_copy', 'automatic_classroom_assignment']);
const automaticSteps = new Set(['read_template', 'match_source', 'register_assignment', 'discover_copies', 'register_copy', 'inspect_copy']);
const identifier = /^[1-9][0-9]{0,19}$/;
export function automaticCtaFailureDetail(value) {
  const code = value?.errorCode ?? value?.code;
  if (!value || !automaticStages.has(value.stage) || typeof code!=='string' || !/^[A-Z0-9_]{1,100}$/.test(code)) return null;
  if (!identifier.test(value.courseId || '') || !identifier.test(value.courseWorkId || '')
    || !/^[a-z0-9_]{1,32}$/.test(value.product || '')) return null;
  const assignmentCode = /^[a-z0-9_-]{1,100}$/.test(value.assignmentCode || '') ? value.assignmentCode : undefined;
  const detail = ctaErrorDetail(value.failureDetail ?? value);
  const step = detail.step ?? (automaticSteps.has(value.step) ? value.step : undefined);
  return {
    stage: value.stage, code, courseId: value.courseId, courseWorkId: value.courseWorkId, product: value.product,
    ...(assignmentCode ? {assignmentCode} : {}),
    ...(/^[a-f0-9]{24}$/.test(value.sourceTag || '') ? {sourceTag:value.sourceTag} : {}),
    ...detail, ...(step ? {step} : {}),
  };
}
