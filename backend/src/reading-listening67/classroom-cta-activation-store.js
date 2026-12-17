import { createHash } from 'node:crypto';
import { createClassroomSessionLock } from './classroom-cta-pipeline.js';

const hash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const prefix = 'reading_listening67.cta_activation_';
const workKey = row => [row.courseId, row.courseWorkId, row.product, row.assignmentCode];
const version = row => String(row.version ?? row.contentVersion ?? row.assignmentId ?? '');
const fail = code => { throw Object.assign(Error(code), {code}); };
export const activationKey = (row, {documentId, classroom:c}) =>
  hash([...workKey(row),c.submissionId,c.studentId,documentId]);

// Waiting for a known prerequisite, or for a lock/budget, is not a failed write.
export function activationWaiting(reason) {
  return /^(?:CTA_(?:DOCUMENT_BUSY|ASSIGNMENT_BUSY|PENDING|GOOGLE_(?:COOLDOWN|BUDGET|INTERNAL_LIMIT|QUOTA_DEFERRED)|SCOPE_NOT_OWNED|Q51_MAPPED_CLASS_REQUIRED|SOURCE_NOT_READY)|OWNER_NOT_MAPPED|CLASSROOM_(?:SNAPSHOT_INCOMPLETE|HOMEWORK_REQUIRES_ERP_REVIEW)|SPEAKING_SNAPSHOT_INCOMPLETE|RL67_PORTAL_SOURCE_STALE|53300)$/.test(reason);
}
export function activationOutcome(code, {writing=true, attempts=0, retryAt=0, now=Date.now()}={}) {
  const reason = /^[A-Z0-9_]{1,100}$/.test(code || '') ? code : 'CTA_AUTOMATIC_UNKNOWN';
  const temporary = activationWaiting(reason) || /(?:_429|_RATE_LIMITED|_QUOTA_LIMIT|_COOLING_DOWN)$/.test(reason) || retryAt>now;
  const review = /(?:CONFLICT|AMBIGUOUS|DENIED|NOT_AUTHORIZED|MISMATCH|TARGET_CHANGED|SOURCE_CHANGED|SUBMITTED|RETURNED|UNAUTHORIZED|FORBIDDEN|_403|_404|WRONG_OWNER|OWNER_CHANGED|DUPLICATE|PERMISSION|NOT_WRITABLE|REVOKED|POSITION_CHANGED|NOT_ENABLED|PAIR_INVALID|REVIEW_REQUIRED|INVALID_SCOPE)/.test(reason);
  const unknown = writing && !temporary && !review;
  const status = review ? 'review' : unknown ? 'unknown' : temporary ? 'waiting' : attempts>=7 ? 'review' : 'pending';
  const delay = status==='unknown' ? 3 : status==='waiting' ? 2 : Math.min(60, 2**Math.min(attempts,6));
  return {status, reason, next:status==='review' ? null : Math.max(now+delay*60_000,retryAt||0)};
}

// One assignment lock and the existing Docs lock are never taken in opposite order.
// Automatic registration releases the assignment lock before entering a document.
export function createCtaActivationStore({pool, clock=Date.now}) {
  const query=(sql,args)=>pool.query(sql,args);
  const lock = createClassroomSessionLock(pool,()=>fail('CTA_ASSIGNMENT_BUSY'),'CTA_ASSIGNMENT_UNLOCK_FAILED');
  async function policy() {
    const {rows:[row]} = await query(`SELECT mode, pilot_course_id, pilot_until, max_copies
      FROM ${prefix}policy WHERE singleton`);
    if (!row) fail('CTA_ACTIVATION_POLICY_MISSING');
    if (row.mode==='pilot' && new Date(row.pilot_until).getTime()<=clock()) return {mode:'off'};
    return {mode:row.mode,pilot:row.pilot_course_id,limit:row.max_copies};
  }
  async function load() {
    return (await query(`SELECT payload FROM ${prefix}checkpoint WHERE singleton`)).rows[0]?.payload ?? {};
  }
  async function save(data) {
    await query(`INSERT INTO ${prefix}checkpoint(payload) VALUES ($1)
      ON CONFLICT(singleton) DO UPDATE SET payload=excluded.payload,observed_at=now()`,[JSON.stringify(data)]);
  }
  async function record(row,{expected=null,copies=null,reason=null,next=null,receipt}={}) {
    const pin=receipt ? version(receipt) : null;
    if (receipt && !pin) fail('CTA_ACTIVATION_PIN_MISSING');
    const {rows}=await query(`INSERT INTO ${prefix}work AS w
      (course_id,coursework_id,product,code,source_version,run_id,expected,copies,reason,next_check,content_version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(course_id,coursework_id,product,code)
      DO UPDATE SET source_version=excluded.source_version,run_id=excluded.run_id,last_seen=now(),
        expected=coalesce(excluded.expected,w.expected),copies=coalesce(excluded.copies,w.copies),
        reason=excluded.reason,next_check=excluded.next_check,
        content_version=coalesce(w.content_version,excluded.content_version)
      WHERE w.content_version IS NULL OR excluded.content_version IS NULL OR w.content_version=excluded.content_version
      RETURNING course_id`,[...workKey(row),row.sourceVersion,row.runId,expected,copies,reason,
        next==null?null:new Date(next),pin]);
    if (!rows.length) fail('DOC_TARGET_CHANGED');
  }
  function register(row,action) {
    return lock('rl67:cta-assignment:'+hash(workKey(row)),async()=>{
      const receipt=await action();
      if(receipt?.status==='registered') await record(row,{receipt});
      return receipt;
    });
  }
  async function sync(row,receipt,copies,complete=true) {
    if (!version(receipt)) fail('CTA_ACTIVATION_PIN_MISSING');
    const keys=copies.map(source=>activationKey(row,source));
    const pin=hash([row.assignmentCode,version(receipt)]);
    // Complete is true only for a fully paginated, verified inventory, never for an individual job.
    if(complete)await query(`UPDATE ${prefix}target SET status='gone',
      reason=CASE WHEN (status='verified' OR (status='review' AND reason='CTA_COPY_REAPPEARED_READBACK'))
        AND verified_at IS NOT NULL AND position_hash IS NOT NULL AND source_version=$7 AND pin=$8
        THEN 'CTA_VERIFIED_COPY_NOT_IN_INVENTORY' ELSE 'CTA_COPY_NOT_IN_INVENTORY' END,
      next_check=NULL,last_seen=now(),run_id=$5 WHERE course_id=$1 AND coursework_id=$2 AND product=$3
        AND code=$4 AND (status NOT IN ('running','gone','unknown','review') OR
        (status='review' AND reason='CTA_COPY_REAPPEARED_READBACK')) AND NOT(target_hash=ANY($6::char(64)[]))`,
      [...workKey(row),row.runId,keys,row.sourceVersion,pin]);
    if(!keys.length)return new Map();
    // The same target hash fixes document, submission, account, Classroom, product and code.
    // A job for a single document may not reopen a missing copy. Require a complete inventory.
    const returning=`(t.status='gone' AND t.reason='CTA_VERIFIED_COPY_NOT_IN_INVENTORY'
      AND t.verified_at IS NOT NULL AND t.position_hash IS NOT NULL
      AND t.pin=excluded.pin AND t.source_version=excluded.source_version)`;
    const changed=`(t.pin<>excluded.pin OR (t.reason='CTA_COPY_REAPPEARED_READBACK'
      AND t.source_version<>excluded.source_version))`;
    const {rows}=await query(`INSERT INTO ${prefix}target AS t
      (course_id,coursework_id,product,code,run_id,source_version,pin,target_hash,status,next_check)
      SELECT $1,$2,$3,$4,$5,$6,$7,k,'pending',now() FROM unnest($8::char(64)[]) AS k ORDER BY k
      ON CONFLICT(target_hash) DO UPDATE SET last_seen=now(),
        status=CASE WHEN ${returning} AND NOT $9::boolean THEN 'gone'
          WHEN ${changed} OR t.status='gone' THEN 'review' ELSE t.status END,
        reason=CASE WHEN ${returning} THEN CASE WHEN $9::boolean THEN 'CTA_COPY_REAPPEARED_READBACK' ELSE t.reason END
          WHEN ${changed} OR t.status='gone' THEN 'DOC_TARGET_CHANGED' ELSE t.reason END,
        next_check=CASE WHEN ${returning} AND $9::boolean THEN now()
          WHEN ${changed} OR t.status='gone' THEN NULL
          WHEN t.status IN ('pending','waiting','verified') AND t.source_version<>excluded.source_version THEN now()
          ELSE t.next_check END,
        source_version=excluded.source_version
      RETURNING target_hash,status,next_check,attempts,position_hash,reason,pin`,
      [...workKey(row),row.runId,row.sourceVersion,pin,keys,complete===true]);
    return new Map(rows.map(r=>[r.target_hash,{...r,next:r.next_check?new Date(r.next_check).getTime():Infinity}]));
  }
  async function claim(key,row,position) {
    const {rows}=await query(`UPDATE ${prefix}target SET status='running',run_id=$2,last_seen=now(),
      next_check=now()+interval '4 minutes',position_hash=coalesce(position_hash,$3)
      WHERE target_hash=$1 AND (position_hash IS NULL OR position_hash=$3)
        AND status NOT IN ('gone','review') AND (status<>'running' OR next_check<=now())
      RETURNING target_hash`,[key,row.runId,position]);
    if(!rows.length) fail('CTA_POSITION_CHANGED');
  }
  async function finish(key,row,{status,reason=null,next=null,position=null}) {
    const {rows}=await query(`UPDATE ${prefix}target SET status=$3,reason=$4,next_check=$5,last_seen=now(),
      position_hash=coalesce(position_hash,$6),attempts=attempts+CASE WHEN $3='pending' THEN 1 ELSE 0 END,
      verified_at=CASE WHEN $3='verified' THEN coalesce(verified_at,now()) ELSE verified_at END,run_id=$2
      WHERE target_hash=$1 AND (status<>'running' OR run_id=$2 OR next_check<=now())
        AND status NOT IN ('gone','review') AND ($6::text IS NULL OR position_hash IS NULL OR position_hash=$6)
        RETURNING target_hash`,[key,row.runId,status,reason,next==null?null:new Date(next),position]);
    if(!rows.length)fail('CTA_ACTIVATION_LEASE_LOST');
  }
  async function reconcileReadOnly(key,row,receipt,prior,{verified=false,retry=null,awaiting=false,position=null}={}) {
    const pin=hash([row.assignmentCode,version(receipt)]);
    // An old review can only be cleared by a positive product read, never by a writer retry.
    const {rows}=await query(`UPDATE ${prefix}target AS t SET last_seen=now(),run_id=$2,
        status=CASE WHEN $3 THEN 'verified' ELSE 'review' END,
        position_hash=CASE WHEN $3 AND $9 IN ('CTA_POSITION_CHANGED','DOC_TARGET_CHANGED') THEN $11 ELSE position_hash END,
        verified_at=CASE WHEN $3 THEN coalesce(verified_at,now()) ELSE verified_at END,
        reason=CASE WHEN $3 AND $8 THEN 'CTA_AWAITING_SELF_CONFIRMATION' WHEN $3 THEN NULL
          WHEN $4::timestamptz IS NOT NULL OR $9 IN ('CTA_POSITION_CHANGED','DOC_TARGET_CHANGED') THEN reason
          WHEN $9='CTA_COPY_REAPPEARED_READBACK' THEN 'CTA_REAPPEARED_COPY_REVIEW_REQUIRED'
          ELSE 'CTA_PRACTICE_UNRESOLVED_REVIEW_REQUIRED' END,
        next_check=CASE WHEN $3 AND $8 THEN now()+interval '30 minutes' WHEN $3 THEN now()+interval '6 hours' ELSE $4 END
      WHERE target_hash=$1 AND pin=$5 AND position_hash IS NOT DISTINCT FROM $6 AND source_version=$7
        AND status='review' AND reason=$9 AND (
          ($9='CLASSROOM_PRACTICE_COPY_CONFLICT' AND product IN ('reading_practice','listening_practice')) OR
          ((($9='CTA_COPY_REAPPEARED_READBACK' AND verified_at IS NOT NULL) OR
            ($9 IN ('CTA_POSITION_CHANGED','DOC_TARGET_CHANGED') AND (NOT $3 OR $11::text ~ '^[a-f0-9]{64}$')))
           AND EXISTS (
             SELECT 1 FROM ${prefix}work w WHERE w.course_id=t.course_id AND w.coursework_id=t.coursework_id
             AND w.product=t.product AND w.code=t.code AND w.source_version=$7 AND w.content_version=$10)))
        RETURNING target_hash`,
      [key,row.runId,verified,retry==null?null:new Date(retry),pin,prior.position_hash,row.sourceVersion,awaiting,
        prior.reason,version(receipt),position]);
    if(!rows.length)fail('CTA_ACTIVATION_LEASE_LOST');
  }
  async function templateRead(row) {
    const result=await query(`UPDATE ${prefix}work SET reason=NULL,next_check=NULL,last_seen=now(),run_id=$4
      WHERE course_id=$1 AND coursework_id=$2 AND product=$3 AND code='template'
        AND reason IS NOT NULL AND expected IS NULL AND copies IS NULL AND content_version IS NULL
        AND source_version=$5 AND last_seen<=$6`,
      [row.courseId,row.courseWorkId,row.product,row.runId,row.sourceVersion,new Date(row.started)]);
    return result.rowCount;
  }
  async function overview(courseIds){
    if(!courseIds.length)return [];
    const {rows}=await query(`SELECT w.course_id AS "courseId",w.coursework_id AS "courseWorkId",
        w.product,w.code AS "assignmentCode",w.source_version AS "sourceVersion",w.reason,
        w.first_seen AS "firstSeen",w.next_check AS "nextCheck",w.expected,w.copies,
        count(*) FILTER (WHERE t.status='verified')::int AS verified,
        count(*) FILTER (WHERE t.status='verified' AND t.reason='CTA_AWAITING_SELF_CONFIRMATION')::int AS awaiting,
        jsonb_agg(jsonb_build_object('key',t.target_hash,'status',t.status,'reason',t.reason,
          'firstSeen',t.first_seen,'overdue',t.next_check<=now())
          ORDER BY t.target_hash) FILTER (WHERE t.status<>'gone') AS targets,
        count(*) FILTER (WHERE t.status<>'gone')::int AS observed,
        count(*) FILTER (WHERE t.status='review')::int AS review,
        count(*) FILTER (WHERE t.status='unknown' OR (t.status='running' AND t.next_check<=now()))::int AS unknown,
        min(t.first_seen) FILTER (WHERE t.status NOT IN ('verified','gone')) AS oldest,
        min(t.reason) FILTER (WHERE t.status NOT IN ('verified','gone')) AS "pendingReason"
      FROM ${prefix}work w LEFT JOIN ${prefix}target t USING(course_id,coursework_id,product,code)
      WHERE w.course_id=ANY($1::text[])
      GROUP BY w.course_id,w.coursework_id,w.product,w.code`,[courseIds]);
    return rows;
  }
  return {policy,load,save,register,templateRead,record,sync,claim,finish,reconcileReadOnly,overview};
}

// Keep normal source settlement, historical proof and the lease contract intact.
// Returning a wait vs an error must happen in one fenced write, including the 8th attempt.
export function withActivationWaits(store,pool) {
  return {...store, async sourceCtaResult(input) {
    if(input.state==='error'&&/^(?:DOC_TARGET_CHANGED|CTA_POSITION_CHANGED|CTA_COPY_SUBMITTED|CTA_LINK_CONFLICT|SPEAKING_SOURCE_CODE_AMBIGUOUS|DOCUMENT_OWNER_MISMATCH|CLASSROOM_SOURCE_FORBIDDEN|DOC_CTA_PAIR_INVALID)$/.test(input.errorCode))
      return store.sourceCtaResult({...input,state:'review'});
    if(input.state!=='error'||!activationWaiting(input.errorCode))return store.sourceCtaResult(input);
    const {courseId,courseworkId,submissionId,documentId,executionId,dispatchToken,errorCode,proof}=input;
    const {rows}=await pool.query(`UPDATE reading_listening67.source_document
      SET cta_attempts=greatest(0,cta_attempts-1),cta_state='error',cta_error_code=$7,
        cta_retry_at=now()+interval '5 minutes',cta_lease_until=NULL,cta_enqueued_at=NULL,cta_proof=$8::jsonb,updated_at=now()
      WHERE course_id=$1 AND coursework_id=$2 AND submission_id=$3 AND document_id=$4
        AND cta_execution_id=$5 AND cta_dispatch_token=$6 AND cta_state='pending' AND cta_lease_until>now()
      RETURNING document_id`,[courseId,courseworkId,submissionId,documentId,executionId,dispatchToken,
        errorCode,JSON.stringify(proof??null)]);
    if(rows.length!==1)fail('SOURCE_DISPATCH_LEASE_EXPIRED');
    return {saved:true,documentId,changed:1,state:'error'};
  }};
}
