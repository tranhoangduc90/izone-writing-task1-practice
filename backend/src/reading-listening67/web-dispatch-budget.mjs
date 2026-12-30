import {createHash} from 'node:crypto';
import {approvedProvider} from './web-provider-contract.mjs';

function stop(reason) {
  throw Object.assign(new Error(reason),{code:'AI_VALIDATION_NEEDS_REVIEW',details:{reason}});
}
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const identity = a => hash([a.id,a.owner_id,String(a.course_id),a.assignment_code,a.content_version,a.input_hash,a.grader_hash]);
export function createBudget(a,version) {
  if (!version || !a.id || !a.owner_id || !a.course_id || !a.assignment_code ||
      !a.content_version || !a.input_hash || !a.grader_hash) stop('missing_submission_identity');
  return {revision:1,identity:identity(a),version,slots:[]};
}

// The append and the validation intent share the same transaction and submission row lock.
export function reserve(budget,a,rounds,event) {
  const {slots,version}=budget;
  if (budget.revision!==1 || budget.identity!==createBudget(a,version).identity ||
      version!==event.validationVersion || !Array.isArray(slots) || slots.length!==rounds.length ||
      !uuid.test(event.callId) || !/^[a-f0-9]{64}$/.test(event.promptHash)) stop('ledger_mismatch');
  const seen=new Set();
  for (const slot of slots) {
    const round=rounds.find(r=>r.call_id===slot.callId);
    if (!round || seen.has(slot.callId) || round.prompt_hash!==slot.promptHash ||
        round.metadata?.part!==slot.part || round.metadata?.validationVersion!==version ||
        round.metadata?.revisionHash!==slot.revisionHash) stop('ledger_mismatch');
    if (!['applied','failed'].includes(round.status)) stop('receipt_pending');
    seen.add(slot.callId);
  }
  if (seen.has(event.callId)) stop('duplicate_dispatch');
  const part=event.part;
  const used=p=>slots.filter(s=>s.part===p).length;
  if (slots.length>=12) stop('total_limit');
  if (part==='normal') {
    if (used('normal')!==slots.length || slots.length>=8) stop('normal_limit');
  } else if (part==='judge') {
    if (used('normal')!==slots.length || event.phase!=='repair') stop('adjudication_closed');
  } else if (part==='verify') {
    if (slots.at(-1)?.part!=='judge' || used('judge')!==1 || event.phase!=='review' ||
        rounds.find(r=>r.call_id===slots.at(-1).callId)?.status!=='applied') stop('verification_closed');
  } else if (part==='human') {
    if (event.phase!=='review' || used('human')>=2 || !/^[a-f0-9]{64}$/.test(event.revisionHash) ||
        slots.some(s=>s.revisionHash===event.revisionHash)) stop('revision_closed');
  } else stop('unknown_budget_part');
  const {callId,promptHash,revisionHash}=event;
  return {...budget,slots:[...slots,{callId,part,promptHash,...(revisionHash?{revisionHash}:{})}]};
}

// Check the actual receipts, not just a worker's local count. This also runs
// before publishing a result when there will be no subsequent reservation.
export async function verifyLedger(tx,job,state,replay){
  const a=(await tx.query(`SELECT id,owner_id,course_id,content_version,assignment_code,grader_hash,input_hash,dispatch_budget
    FROM reading_listening67.web_attempt WHERE id=$1 FOR UPDATE`,[job.attemptId])).rows[0];
  const budget=a?.dispatch_budget;
  if(!budget || !state?.roundPolicy?.bounded || budget.version!==state.version || budget.revision!==1 ||
     a.owner_id!==job.ownerId || a.input_hash!==job.inputHash || a.grader_hash!==job.graderHash ||
     budget.identity!==identity(a) || !Array.isArray(budget.slots) || budget.slots.length>12)stop('ledger_identity');
  const {rows}=await tx.query(`SELECT call_id,job_id,round_no,phase,status,prompt_hash,metadata,response IS NOT NULL AS has_response
    FROM reading_listening67.web_validation_round WHERE job_id=$1 ORDER BY round_no,call_id`,[job.jobId]);
  if(!Number.isSafeInteger(state.round) || rows.length!==budget.slots.length ||
     rows.length!==state.round+(replay?1:0))stop('ledger_count');
  let checked=createBudget(a,state.version);
  const verified=[];
  for(const [i,r] of rows.entries()){
    const slot=budget.slots[i],isReplay=replay&&i===rows.length-1;
    if(r.round_no!==i+1||r.job_id!==job.jobId||r.call_id!==slot.callId||r.prompt_hash!==slot.promptHash||
       r.metadata.part!==slot.part||r.metadata.revisionHash!==slot.revisionHash||!r.has_response||
       (isReplay ? r.status!=='received'||replay.call_id!==r.call_id||r.metadata.part!==dispatchPart(state)
         : !['applied','failed'].includes(r.status)))stop('ledger_receipt');
    checked=reserve(checked,a,verified,{...r.metadata,callId:r.call_id,phase:r.phase,promptHash:r.prompt_hash});
    verified.push(r);
  }
}

export async function reserveRound(tx,job,event) {
  const {rows:[a]}=await tx.query(`SELECT a.id,a.owner_id,a.course_id,a.content_version,a.assignment_code,
    a.grader_hash,a.input_hash,a.dispatch_budget,v.state FROM reading_listening67.web_attempt a
    LEFT JOIN reading_listening67.web_validation v ON v.job_id=$2
    WHERE a.id=$1 FOR UPDATE OF a`,[job.attemptId,job.jobId]);
  if (!a || a.owner_id!==job.ownerId || a.grader_hash!==job.graderHash || a.input_hash!==job.inputHash)
    stop('submission_mismatch');
  if (!a.dispatch_budget && !a.state?.roundPolicy?.bounded && !event.part) return;
  if (!a.dispatch_budget || a.state?.roundPolicy?.bounded!==true || !event.part ||
      a.state.version!==event.validationVersion || a.state.phase==='needs_review' ||
      a.state.phase==='complete') stop('policy_mismatch');
  const part=dispatchPart(a.state);
  if (part!==event.part || (part==='human' && a.state.humanRevision!==event.revisionHash))
    stop('phase_mismatch');
  const {rows}=await tx.query(`SELECT r.call_id,r.prompt_hash,r.status,r.metadata
    FROM reading_listening67.web_validation_round r JOIN reading_listening67.web_job j ON j.id=r.job_id
    WHERE j.attempt_id=$1`,[a.id]);
  const updated=reserve(a.dispatch_budget,a,rows,event);
  const saved=await tx.query('UPDATE reading_listening67.web_attempt SET dispatch_budget=$2::jsonb WHERE id=$1 RETURNING id',
    [a.id,JSON.stringify(updated)]);
  if (saved.rows.length!==1) stop('reservation_failed');
}
export function dispatchPart(state) {
  if (state.humanRevision) return 'human';
  if (state.comparisonReview) return 'verify';
  if (state.comparison) return 'judge';
  return 'normal';
}

// No prompt in the legacy fields. A gateway without this contract must fail closed.
export async function sendOnce(fetchImpl,endpoint,model,thinking,prompt,callId,signal) {
  if (!uuid.test(callId) || typeof prompt!=='string' || !prompt.trim()) stop('invalid_intent');
  const raw=await fetchImpl(endpoint,{method:'POST',redirect:'error',
    headers:{'content-type':'application/json'},signal:signal||AbortSignal.timeout(650000),
    body:JSON.stringify({reading67_once:{call_id:callId,model_id:model,thinking_level:thinking,prompt}})});
  const response=await raw.json();
  const meta=response?.gatewayMeta;
  const key='gateway:'+callId;
  const bytes=createHash('sha256').update('reading67-homework-once-v1:'+key).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|80;
  bytes[8]=(bytes[8]&63)|128;
  const operation=bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/,'$1-$2-$3-$4-$5');
  if (meta?.operation_key!==key || meta.operation_id!==operation ||
      !Array.isArray(meta.attempts) || meta.attempts.length!==1) stop('unmatched_gateway_receipt');
  const [attempt]=meta.attempts;
  if (!raw.ok && attempt?.status==='failed' && attempt.provider==='openai' && uuid.test(attempt.attempt_id) &&
      /^provider_http_(429|5\d\d)$/.test(attempt.error_code) && response.error?.code===attempt.error_code) {
    throw Object.assign(new Error(attempt.error_code),{code:'AI_HTTP_'+attempt.error_code.slice(-3),receipt:response});
  }
  if (!raw.ok || !approvedProvider(response,model,false)) stop('unknown_provider_outcome');
  return response;
}
