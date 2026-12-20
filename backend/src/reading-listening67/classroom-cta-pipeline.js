import {AsyncLocalStorage} from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { classroomSourceKey } from './classroom-cta-discovery.js';
import { ctaErrorDetail } from './classroom-cta-diagnostics.js';

const products = [
  'reading_practice', 'speaking', 'listening_homework',
  'reading_homework', 'legacy', 'listening_practice',
];
const terminal = new Set(['verified', 'not_applicable']);
const identityFields = ['courseId', 'courseworkId', 'submissionId'];
const errorCode = (error, fallback) => /^[A-Z0-9_]{1,100}$/.test(error?.code || '') ? error.code : fallback;
const identity = source => ({
  documentId: source.documentId,
  ...Object.fromEntries(identityFields.map(field => [field, source.classroom[field]])),
});
const keyOfIdentity = row => classroomSourceKey({ documentId: row.documentId, classroom: row });

function requireCta(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function indexSources(sources, scope) {
  const expected = new Map();
  const documents = new Set();
  for (const source of sources) {
    requireCta(source?.classroom?.courseId === scope.courseId
      && source.classroom.classCode === scope.classCode
      && (!scope.courseWorkId || source.classroom.courseworkId === scope.courseWorkId),
    'CTA_SOURCE_SCOPE_MISMATCH');
    requireCta(!documents.has(source.documentId), 'CTA_DOCUMENT_SOURCE_CONFLICT');
    documents.add(source.documentId);
    expected.set(classroomSourceKey(source), source);
  }
  return expected;
}

// Keep scheduler ownership, transport delivery and a durable worker receipt distinct.
export function createClassroomCtaProducer({ store, discover, readPaused, publish, ownsScope, recordOtherSources, withScanLock, log = () => {} }) {
  const assertOwnership = async scope => requireCta(await ownsScope(scope) === true, 'CTA_SCOPE_NOT_OWNED');
  async function scanScope(scope, runId, legacyRun) {
    let failureCode;
    let discovered = 0;
    let published = 0;
    const started = performance.now();
    try {
      await assertOwnership(scope);
      const scan = await discover(scope);
      requireCta(scan.courseId === scope.courseId, 'CTA_SCAN_SCOPE_MISMATCH');
      const inventory = scope.documentId ? scan.sources.filter(source => source.documentId === scope.documentId) : scan.sources;
      const sources = indexSources(inventory, scope);
      if (scope.documentId) requireCta(sources.size === 1, 'CTA_MANUAL_DOCUMENT_NOT_FOUND');
      discovered = sources.size;
      // Validate the whole inventory before selecting work. Do not remove Classroom submissions.
      const paused = readPaused && inventory.length ? await readPaused(scope.courseId) : new Set();
      const candidates = inventory.filter(row => !paused.has(row.classroom.studentId));
      const excluded = inventory.length - candidates.length;
      if (excluded) {
        const moved = inventory.filter(row => paused.transferred?.has(row.classroom.studentId)).length;
        const withdrawn = inventory.filter(row => paused.dropped?.has(row.classroom.studentId)).length;
        const teachers = inventory.filter(row => paused.teachers?.has(row.classroom.studentId)).length;
        const held = excluded - moved - withdrawn - teachers;
        if (teachers) {
          scan.counts = {...scan.counts, teacherCopies:teachers};
          log({ stage:'enrollment', runId, classCode:scope.classCode, outcome:'teacher_account', count:teachers });
        }
        scan.counts = { ...scan.counts, ...(held ? { pausedCopies: held } : {}),
          ...(moved ? { transferredCopies: moved } : {}), ...(withdrawn ? { droppedCopies: withdrawn } : {}) };
        if (withdrawn) log({ stage: 'enrollment', runId, classCode: scope.classCode, outcome: 'dropped', count: withdrawn });
        if (held) log({ stage: 'enrollment', runId, classCode: scope.classCode, outcome: 'on_hold', count: held });
        if (moved) log({ stage: 'enrollment', runId, classCode: scope.classCode, outcome: 'transferred', count: moved });
      }
      for (let offset = 0; offset < candidates.length; offset += 20) {
        await assertOwnership(scope);
        const batch = candidates.slice(offset, offset + 20);
        const { sources: replies } = await store.sourceBatch({ sources: batch });
        requireCta(Array.isArray(replies) && replies.length === batch.length, 'CTA_SOURCE_ACK_INVALID');
        const batchKeys = new Set(batch.map(classroomSourceKey));
        const jobs = [];
        for (const reply of replies) {
          const key = keyOfIdentity(reply);
          requireCta(batchKeys.delete(key) && reply.saved === true
            && typeof reply.ctaNeeded === 'boolean'
            && (!reply.ctaNeeded || typeof reply.dispatchToken === 'string' && reply.dispatchToken),
          'CTA_SOURCE_ACK_INVALID');
          if (reply.ctaNeeded) {
            jobs.push({ runId, source: sources.get(key), dispatchToken: reply.dispatchToken, epoch: scope.epoch });
          }
        }
        for (const job of jobs) {
          const ack = await publish(job);
          requireCta(ack?.confirmed === true && ack.dispatchToken === job.dispatchToken, 'CTA_PUBLISH_UNCONFIRMED');
          const item = { ...identity(job.source), dispatchToken: job.dispatchToken };
          const saved = await store.sourceCtaEnqueuedBatch({ sources: [item] });
          const receipt = saved?.sources?.[0];
          requireCta(saved?.sources?.length === 1 && receipt?.saved === true
            && receipt.dispatchToken === item.dispatchToken && keyOfIdentity(receipt) === keyOfIdentity(item),
          'CTA_PUBLISH_ACK_NOT_SAVED');
          published++;
        }
      }
      await recordOtherSources?.(scope, candidates, runId);
      return { status: 'done', runId, discovered, published, counts: scan.counts, speaking: scan.speaking };
    } catch (error) {
      failureCode = errorCode(error, 'CTA_SCAN_FAILED');
      throw error;
    } finally {
      try {
        if (legacyRun) {
          try {
            await store.scanCourseResult({ ...legacyRun, courseId: scope.courseId,
              status: failureCode ? 'failed' : 'done', ...(failureCode ? { errorCode: failureCode } : {}) });
          } finally {
            await store.scanFinish(legacyRun);
          }
        }
      } finally {
        log({ stage: 'scan', runId, parentRunId: scope.parentRunId, classCode: scope.classCode, discovered, published,
          durationMs: Math.round(performance.now() - started), errorCode: failureCode });
      }
    }
  }

  return async scope => {
    await assertOwnership(scope);
    const runId = 'cta-run-' + randomUUID();
    if (withScanLock) {
      const result = await withScanLock(() => scanScope(scope, runId));
      if (result) return result;
      log({ stage: 'scan_busy', runId, parentRunId: scope.parentRunId, classCode: scope.classCode });
      return { status: 'busy', discovered: 0, published: 0 };
    }
    const lease = await store.scanStart({ executionId: runId });
    if (!lease.acquired) return { status: 'busy', discovered: 0, published: 0 };
    return scanScope(scope, runId, { executionId: runId, leaseToken: lease.leaseToken });
  };
}

// Transport ACK is left to the caller, after the returned state has been recorded.
export function createClassroomCtaProcessor({ store, adapters, verifyProof, ownsScope, lockDocument,
  ownsJob = async () => true, canReuseProof = () => true, prepare, log = () => {} }) {
  requireCta(products.every(product => typeof adapters?.[product] === 'function')
    && typeof verifyProof === 'function' && typeof ownsScope === 'function' && typeof lockDocument === 'function',
  'CTA_PROCESSOR_CONFIGURATION_INVALID');
  return async job => {
    const { source, dispatchToken, epoch, runId } = job;
    const item = identity(source);
    const executionId = job.executionId || 'cta-job-' + randomUUID();
    requireCta(/^cta-job-[a-f0-9-]{36}$/.test(executionId), 'CTA_EXECUTION_ID_INVALID');
    const sourceTag = createHash('sha256').update(keyOfIdentity(item)).digest('hex').slice(0, 20);
    const claim = { ...item, dispatchToken, executionId };
    const assertOwnership = async () => {
      requireCta(await ownsScope({ ...source.classroom, epoch }) === true, 'CTA_SCOPE_NOT_OWNED');
      requireCta(await ownsJob(job) === true, 'CTA_JOB_LEASE_NOT_OWNED');
    };
    const context = { source, runId, executionId, dispatchToken, assertOwnership, nativeReceipts: new Map() };
    await context.assertOwnership();
    return lockDocument(item.documentId, async () => {
      await context.assertOwnership();
      const acquired = await store.sourceCtaState(claim, { resumeProof: true, source });
      if (!acquired.shouldProcess) {
        log({ stage: 'claim', runId, executionId, sourceTag, outcome: 'skipped' });
        return { state: 'skipped' };
      }
      const proof = [];
      let failure;
      let failureDetail;
      let needsReview;
      let unsafeToContinue = false;
      const rejected = new Set();
      try {
        const prepared = await prepare?.(context);
        if (prepared) {
          context.initialDocument = prepared.initialDocument;
          context.speakingSnapshot = prepared.speakingSnapshot;
          context.speakingCodes = prepared.speakingCodes;
        }
      } catch (error) {
        failure = errorCode(error, 'CTA_COPY_PROOF_FAILED');
        failureDetail = { stage: 'copy_proof', code: failure };
        unsafeToContinue = true;
        log({ stage: 'copy_proof', runId, executionId, sourceTag, outcome: 'error', errorCode: failure });
      }
      // Multi-CTA Speaking writes last. A conflict or unknown write outcome on
      // a Speaking label cannot interrupt independent Listening writes/readback.
      const order = context.speakingCodes?.length > 1
        ? [...products.filter(product => product !== 'speaking'), 'speaking'] : products;
      for (const product of failure ? [] : order) {
        const started = performance.now();
        await context.assertOwnership();
        if (product === 'legacy' && rejected.has('reading_practice')) {
          log({ stage: 'product', runId, executionId, sourceTag, product, outcome: 'dependency_unavailable' });
          continue;
        }
        const previous = canReuseProof(product)
          ? acquired.previousProof?.find(p => p.product === product && p.documentId === item.documentId && terminal.has(p.status))
          : undefined;
        try {
          const result = previous ?? await adapters[product](context);
          if (['legacy', 'reading_practice', 'listening_practice'].includes(product)
            && result?.documentId === item.documentId && result.status === 'review'
            && /^[A-Z0-9_|-]{1,200}$/.test(result.errorCode || '')) {
            needsReview ??= result.errorCode;
            failureDetail ??= { stage: 'product', product, code: result.errorCode };
            log({ stage: 'product', runId, executionId, sourceTag, product, outcome: 'review', errorCode: needsReview });
            continue;
          }
          requireCta(result?.documentId === item.documentId && terminal.has(result.status), 'CTA_PRODUCT_ACK_INVALID');
          proof.push({ product, documentId: item.documentId, status: result.status });
          log({ stage: 'product', runId, executionId, sourceTag, product,
            outcome: result.status, resumed: Boolean(previous), durationMs: Math.round(performance.now() - started) });
        } catch (error) {
          const code = errorCode(error, 'CTA_PRODUCT_FAILED');
          const detail = { stage: 'product', product, code, ...ctaErrorDetail(error?.ctaDiagnostic) };
          log({ stage: 'product', runId, executionId, sourceTag, product,
            outcome: 'error', errorCode: code, failureDetail: detail, durationMs: Math.round(performance.now() - started) });
          // Only explicit registrar rejections allow another product to write this copy.
          const credentialRejected = ['WEB_UNAUTHORIZED', 'CTA_NATIVE_HTTP_401', 'CTA_PRODUCT_CREDENTIAL_PAUSED'].includes(code);
          const rejectedTarget=/^(?:DOC_TARGET_CHANGED|DOC_CTA_PAIR_INVALID|CTA_LINK_CONFLICT|CTA_POSITION_CHANGED|CTA_COPY_SUBMITTED|CTA_PENDING|OWNER_NOT_MAPPED|SPEAKING_SOURCE_CODE_AMBIGUOUS)$/.test(code);
          if (rejectedTarget || credentialRejected || (product === 'reading_practice' && code === 'CTA_NATIVE_HTTP_403')) {
            failure ??= code;
            failureDetail ??= detail;
            rejected.add(product);
            continue;
          }
          unsafeToContinue = true;
          failure = code;
          failureDetail = detail;
          break;
        }
      }
      if (!unsafeToContinue && (!failure && !needsReview || rejected.size && proof.length)) {
        try {
          const invalid = await verifyProof(context, proof);
          requireCta(Array.isArray(invalid) && invalid.every(product => products.includes(product)),
            'CTA_FINAL_READBACK_INVALID');
          if (invalid.length) {
            failure ??= 'CTA_FINAL_READBACK_FAILED';
            failureDetail ??= { stage: 'final_readback', code: failure };
            for (let index = proof.length - 1; index >= 0; index--) {
              if (invalid.includes(proof[index].product)) proof.splice(index, 1);
            }
          }
        } catch (error) {
          const code = errorCode(error, 'CTA_FINAL_READBACK_UNAVAILABLE');
          if (rejected.size) log({ stage: 'partial_readback', runId, executionId, sourceTag, outcome: 'unknown', errorCode: code });
          failure ??= code;
          failureDetail ??= { stage: 'final_readback', code: failure };
        }
      }
      await context.assertOwnership();
      const state = failure ? 'error' : needsReview ? 'review' : 'ready';
      const reason = failure ?? needsReview;
      const result = await store.sourceCtaResult({ ...claim, proof, state, errorCode: reason });
      requireCta(result?.saved === true && result.documentId === item.documentId && result.changed === 1
        && (failure ? ['error', 'review'].includes(result.state) : result.state === state), 'CTA_FINISH_ACK_INVALID');
      log({ stage: 'finish', runId, executionId, sourceTag, outcome: result.state, errorCode: reason });
      return { state: result.state, proof, errorCode: reason, ...(failureDetail ? { failureDetail: { ...failureDetail, sourceTag } } : {}) };
    });
  };
}

// Keep the existing four-connection pool. The DB role is shared with other processes.
// Reserve one session for ordinary queries and the Google budget while the scheduler
// holds its own lock. A nested assignment lock uses its caller's Docs session.
const heldSession=new AsyncLocalStorage();
const capacity=new WeakMap();
// A session-level advisory lock can span network calls without an open transaction.
export function createClassroomSessionLock(pool, tryAgain, releaseCode) {
  return async (key, execute) => {
    const parent=heldSession.getStore();
    const nested=parent?.pool===pool&&parent.active;
    if(!nested){
      const taken=capacity.get(pool)??0;
      if(taken>=2)return tryAgain();
      capacity.set(pool,taken+1);
    }
    let client;
    try {client=nested?parent.client:await pool.connect();}
    catch(error){if(!nested)capacity.set(pool,capacity.get(pool)-1);throw error;}
    const scope={client,pool,active:true};
    let locked = false;
    let releaseError;
    try {
      const { rows } = await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [key]);
      locked = rows[0]?.locked === true;
      if (!locked) return tryAgain();
      return await heldSession.run(scope,execute);
    } finally {
      scope.active=false;
      if (locked) {
        try {
          const { rows } = await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS released', [key]);
          requireCta(rows[0]?.released === true, releaseCode);
        } catch (error) {
          releaseError = error;
        }
      }
      if(!nested){
        capacity.set(pool,capacity.get(pool)-1);
        client.release(releaseError??scope.releaseError);
      } else if(releaseError) parent.releaseError=releaseError;
      if (releaseError) throw releaseError;
    }
  };
}

// The coordinator may wait for a remote Docs writer. Do not retain the writer's
// advisory lock while waiting for that writer. Direct writers still take it.
export function createClassroomCtaDocumentLock({ pool, dispatch = false }) {
  const lock = createClassroomSessionLock(pool, () => requireCta(false, 'CTA_DOCUMENT_BUSY'), 'CTA_DOCUMENT_LOCK_NOT_RELEASED');
  const key = dispatch ? 'rl67:cta-dispatch:' : 'rl67:cta-writer:';
  return (documentId, execute) => lock(key + documentId, execute);
}

export function createK67NativeScanLock({ pool }) {
  const lock = createClassroomSessionLock(pool, () => undefined, 'CTA_NATIVE_SCAN_LOCK_NOT_RELEASED');
  // The legacy n8n lease has a different lifetime and may remain busy after a restart.
  return execute => lock('rl67:cta-native-scan', execute);
}
