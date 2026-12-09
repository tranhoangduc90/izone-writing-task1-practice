const MATERIALS_CODE = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const MINI_TEST = 'mini-test-lesson-5';

export const materialsAuthority = Symbol('materialsAuthority');

export function assertMaterialsSupportScope(content, support) {
  if (support && (content.code !== MATERIALS_CODE || content.version !== support.version)) {
    throw new Error('MATERIALS_SUPPORT_SCOPE_MISMATCH');
  }
}

const isErpId = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);

function isSameSubject(record, subject) {
  return record?.classId === subject.classId &&
    record.contactId === subject.contactId && record.test === MINI_TEST;
}

export function createMaterialsSupport({identity, version, bundle, readClassification, log = () => {}, budgetMs = 900, allowedClassIds}) {
  if (!version || bundle?.version !== version || !bundle.preHomework || !bundle.glossary ||
      typeof readClassification !== 'function' || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 3000) {
    throw new Error('MATERIALS_SUPPORT_CONFIG_INVALID');
  }
  if (allowedClassIds !== undefined &&
      (!Array.isArray(allowedClassIds) || !allowedClassIds.length || !allowedClassIds.every(isErpId))) {
    throw new Error('MATERIALS_SUPPORT_CLASS_SCOPE_INVALID');
  }
  const allowedClasses = allowedClassIds && new Set(allowedClassIds);

  async function decide(person, signal) {
    const authority = person.classroomHomework ? person[materialsAuthority] : {
      classId: person.courseId,
      studentRef: person.ownerId,
    };
    if (!isErpId(authority?.classId) || !authority.studentRef) return 'membership_unresolved';
    if (allowedClasses && !allowedClasses.has(authority.classId)) return 'outside_canary';
    const member = await identity.member(authority.classId, authority.studentRef);
    if (member.ownerId !== authority.studentRef || member.courseId !== authority.classId || !isErpId(member.erpId)) {
      return 'membership_unresolved';
    }
    if (signal.aborted) return 'source_timeout';
    const subject = {classId:member.courseId,contactId:member.erpId,test:MINI_TEST};
    const classification=await readClassification(subject,{signal});
    if (signal.aborted) return 'source_timeout';
    if (!isSameSubject(classification,subject)) return 'subject_mismatch';
    return classification.decision;
  }

  return {
    version,
    async forLearner(person) {
      const controller = new AbortController();
      let timer;
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => {
          resolve('source_timeout');
          controller.abort();
        }, budgetMs);
      });
      let outcome;
      try {
        outcome = await Promise.race([decide(person, controller.signal), deadline]);
      } catch {
        outcome = 'source_unavailable';
      } finally {
        clearTimeout(timer);
      }
      log({event: 'materials_support_resolved', assignmentCode: MATERIALS_CODE, version, outcome});
      if (outcome === 'needs_support') return bundle;
      return null;
    },
  };
}
