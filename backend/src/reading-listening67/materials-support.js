import {createMaterialsNativeReader} from './materials-native-reader.js';

const MATERIALS_CODE = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const MINI_TEST = 'mini-test-lesson-5';

export const materialsAuthority = Symbol('materialsAuthority');

export function assertMaterialsSupportScope(content, support) {
  if (support && (content.code !== MATERIALS_CODE || content.version !== support.version)) {
    throw new Error('MATERIALS_SUPPORT_SCOPE_MISMATCH');
  }
}

const isBand = value => Number.isFinite(value) && value >= 0 && value <= 9;
const isErpId = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);

function isSameSubject(record, subject) {
  return record?.classId === subject.classId &&
    record.contactId === subject.contactId && record.test === MINI_TEST;
}

async function evaluate(subject, services, signal) {
  const official = await services.readOfficial(subject, {signal});
  if (signal.aborted) return 'source_timeout';
  if (!isSameSubject(official, subject)) return 'subject_mismatch';
  if (official.state === 'complete') {
    if (!isBand(official.reading) || !isBand(official.listening)) return 'source_invalid';
    return official.reading + official.listening < 12 ? 'eligible_official' : 'standard';
  }
  if (official.state !== 'missing') return 'source_uncertain';
  if (!services.readNative) return 'score_missing';

  const native = await services.readNative(subject, {signal});
  if (!isSameSubject(native, subject)) return 'subject_mismatch';
  if (native.state !== 'complete') return 'source_uncertain';
  if (!isBand(native.reading) || !isBand(native.listening)) return 'source_invalid';

  for (const part of ['reading', 'listening']) {
    if (official[part] !== null && (!isBand(official[part]) || native[part] !== official[part])) {
      return 'source_uncertain';
    }
  }
  return native.reading + native.listening < 12 ? 'eligible_native' : 'standard';
}

export function createMaterialsSupport({identity, version, bundle, readOfficial, readNative, nativeDb, log = () => {}, budgetMs = 900}) {
  if (!version || bundle?.version !== version || !bundle.preHomework || !bundle.glossary ||
      typeof readOfficial !== 'function' || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 3000) {
    throw new Error('MATERIALS_SUPPORT_CONFIG_INVALID');
  }
  if (nativeDb && readNative) throw new Error('MATERIALS_NATIVE_READER_CONFLICT');
  const services = {readOfficial, readNative: nativeDb ? createMaterialsNativeReader(nativeDb) : readNative};

  async function decide(person, signal) {
    const authority = person.classroomHomework ? person[materialsAuthority] : {
      classId: person.courseId,
      studentRef: person.ownerId,
    };
    if (!isErpId(authority?.classId) || !authority.studentRef) return 'membership_unresolved';
    const member = await identity.member(authority.classId, authority.studentRef);
    if (member.ownerId !== authority.studentRef || member.courseId !== authority.classId || !isErpId(member.erpId)) {
      return 'membership_unresolved';
    }
    if (signal.aborted) return 'source_timeout';
    return evaluate({classId: member.courseId, contactId: member.erpId, test: MINI_TEST}, services, signal);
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
      log({event: 'materials_support_resolved', version, outcome});
      if (outcome === 'eligible_official' || outcome === 'eligible_native') return bundle;
      return null;
    },
  };
}
