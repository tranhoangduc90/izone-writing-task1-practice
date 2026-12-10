import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createMaterialsSupport} from './materials-support.js';
import {createLearnerSupportReader} from './learner-support-reader.js';
import {createReading67Postgres} from './web-postgres.js';

export async function loadMaterialsSupportRuntime({config, identity, content, log = () => {}, openDb = createReading67Postgres}) {
  if (config?.enabled !== true) return null;
  const {bundlePath, bundleSha256, connectionFile, courseIds, rollout, budgetMs = 900} = config;
  if (content?.code !== '67-reading-materials-beyond-concrete-matching-information-nen-cap-1' ||
      content.version !== 'materials-mi-nen-l1-20261209-v2' ||
      !/^[0-9a-f]{64}$/u.test(bundleSha256 ?? '') || !['canary', 'all'].includes(rollout) ||
      rollout === 'canary' && (!Array.isArray(courseIds) || !courseIds.length) ||
      typeof connectionFile !== 'string' || !connectionFile ||
      !Number.isInteger(budgetMs) || budgetMs < 250 || budgetMs > 3000) {
    throw new Error('MATERIALS_SUPPORT_RUNTIME_CONFIG_INVALID');
  }
  const bytes = await readFile(bundlePath);
  if (createHash('sha256').update(bytes).digest('hex') !== bundleSha256) {
    throw new Error('MATERIALS_SUPPORT_BUNDLE_PIN_MISMATCH');
  }
  const bundle = JSON.parse(bytes.toString('utf8'));
  if (bundle.version !== content.version || bundle.glossary?.version !== content.version ||
      bundle.preHomework?.version !== 'izone-materials-canteen-20261209-v6' ||
      typeof bundle.preHomework.document !== 'string' || !bundle.preHomework.document.includes('__MATERIALS_PRE_SETUP__')) {
    throw new Error('MATERIALS_SUPPORT_BUNDLE_CONTRACT_INVALID');
  }
  const db = openDb({
    connectionString: (await readFile(connectionFile, 'utf8')).trim(),
    max: 2, readOnly: true, timeoutMs: budgetMs - 100,
  });
  try {
    const support = createMaterialsSupport({
      identity, version: bundle.version, bundle, readClassification: createLearnerSupportReader(db, {useTeacherDecisions: config.useTeacherDecisions === true}), log, budgetMs,
      allowedClassIds: rollout === 'canary' ? courseIds : undefined,
      latestCompletePolicy: config.latestCompletePolicy,
      entryIntro: config.entryIntro,
    });
    await db.query('SELECT decision FROM assessment_support.learner_classification LIMIT 0');
    if (config.latestCompletePolicy) {
      await db.query('SELECT decision, policy_version, active FROM assessment_support.k67_classification LIMIT 0');
    }
    if (config.useTeacherDecisions) {
      await db.query('SELECT decision FROM assessment_support.k67_effective_classification LIMIT 0');
    }
    return {...support, close:()=>db.close()};
  } catch (error) {
    await db.close();
    throw error;
  }
}
