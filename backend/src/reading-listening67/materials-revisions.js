import {READING67_WEB_CODE, WebGradingError} from './web-grader.js';

const V1 = 'materials-mi-nen-l1-prototype-20261022-v1';
const V2 = 'materials-mi-nen-l1-20261209-v2';
const isPin = value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);

export function createMaterialsRevisions({legacy, candidate, rollout = 'off', courseIds = []}) {
  if (![legacy?.content?.code, candidate?.content?.code].every(code => code === READING67_WEB_CODE) ||
      legacy.content.version !== V1 || candidate.content.version !== V2 ||
      ![legacy.grader?.pins?.sha256, candidate.grader?.pins?.sha256].every(isPin) ||
      legacy.grader.pins.sha256 === candidate.grader.pins.sha256 ||
      legacy.grader.validationVersion !== candidate.grader.validationVersion ||
      legacy.grader.sourceValidationVersion !== candidate.grader.sourceValidationVersion ||
      legacy.grader.newJobValidationVersion !== candidate.grader.newJobValidationVersion ||
      !['off', 'canary', 'all'].includes(rollout) || !Array.isArray(courseIds) ||
      courseIds.some(id => typeof id !== 'string' || !id || id.length > 200) ||
      (rollout === 'canary' && !courseIds.length)) {
    throw new Error('MATERIALS_REVISIONS_CONFIG_INVALID');
  }
  const legacyTargets = legacy.grader.profile.expected_target_ids;
  const candidateTargets = candidate.grader.profile.expected_target_ids;
  for (const revision of [legacy, candidate]) {
    const ids = revision.content.targets?.map(target => target.id);
    if (!ids || ids.length !== 20 || new Set(ids).size !== 20 ||
        ids.some(id => !legacyTargets.includes(id)) ||
        revision.content.minimumRequired !== 16) {
      throw new Error('MATERIALS_REVISIONS_TARGET_MISMATCH');
    }
  }
  if (legacyTargets.join() !== candidateTargets.join()) throw new Error('MATERIALS_REVISIONS_TARGET_MISMATCH');
  const approvedCourses = new Set(courseIds);
  const byHash = new Map([
    [legacy.grader.pins.sha256, legacy],
    [candidate.grader.pins.sha256, candidate],
  ]);
  function forNewRun(scope) {
    if (scope.code === READING67_WEB_CODE && scope.version === V1 &&
        (rollout === 'all' || rollout === 'canary' && approvedCourses.has(scope.courseId))) {
      return candidate;
    }
    return legacy;
  }
  function byPin(hash) {
    const revision = byHash.get(hash);
    if (!revision) throw new WebGradingError('GRADER_PIN_MISMATCH', 503);
    return revision;
  }
  return {
    candidate,
    storageVersion: legacy.content.version,
    forNewRun,
    byPin,
    forDraft(scope, row) {
      if (!row) return forNewRun(scope);
      if (row.grader_hash === null) return legacy;
      return byPin(row.grader_hash);
    },
    contentForPin(hash) {
      // Attempts saved before this release can have an earlier V1 grader pin.
      return byHash.get(hash)?.content ?? legacy.content;
    },
    contentForVersion(version) {
      return version === V2 ? candidate.content : legacy.content;
    },
    alternateContent(version) {
      return version === V2 ? legacy.content : candidate.content;
    },
  };
}
