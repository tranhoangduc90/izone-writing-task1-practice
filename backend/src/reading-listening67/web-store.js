import {createReviewStore,holdReview,queueDocument} from './web-review-store.mjs';
import {createBudget,verifyLedger} from './web-dispatch-budget.mjs';
import {policyForSubmission} from './web-round-policy.mjs';
/**
 * Nhận identity đã xác thực từ route và dữ liệu có revision; ghi SQL theo chủ.
 * CAS ngăn nháp cũ ghi đè nháp mới. Bản gửi bất biến, kết quả về muộn không sửa nháp.
 * Mỗi callback cần lease đúng lượt; thiếu/sai chủ hoặc xung đột trả lỗi rõ.
 */
import { randomUUID } from 'node:crypto';
import { sha256, WebGradingError,reading67AnswerFingerprint,reading67RawAnswerFingerprint } from './web-grader.js';
import {reading67ResultSummary} from './web-result-summary.js';
import {createValidationStore} from './web-validation-store.js';
const emptyBody=()=>({answers:{},annotations:[],notes:'',flags:[]});
const values=s=>[s.ownerId,s.courseId,s.code,s.version];
const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);

export function createReading67WebStore({db,grader,homework,resultSummary=reading67ResultSummary,jobScope,beforeWrite,beforeSubmit,afterSubmit,afterBoundedFinish,materialsRevisions}) {
  const validation=grader.validationVersion?createValidationStore({db,assertOwner}):null;
  const jobArgs=jobScope?[jobScope.code,jobScope.version]:[];
  const jobFilter=jobScope?' AND EXISTS(SELECT 1 FROM reading_listening67.web_attempt scope_attempt WHERE scope_attempt.id=j.attempt_id AND scope_attempt.assignment_code=$1 AND scope_attempt.content_version=$2)':'';
  const forDraft=(scope,row)=>materialsRevisions?.forDraft(scope,row);
  const forPin=hash=>materialsRevisions?.byPin(hash).grader??grader;
  const reviews=createReviewStore({db,forPin,assertOwner});
  const contentForPin=hash=>materialsRevisions?{contentVersion:materialsRevisions.contentForPin(hash).version}:{};
  function draftView(scope,row){
    const body=row?.body||emptyBody(), revision=forDraft(scope,row);
    return {body,runNo:row?.run_no||1,revision:row?.revision||0,savedAt:row?.saved_at||null,
      completeness:(revision?.grader??grader).inspectWeb(body.answers||{}).completeness,
      ...(revision?{contentVersion:revision.content.version,graderHash:revision.grader.pins.sha256}:{})};
  }
  async function draft(scope){const r=await db.query(`SELECT * FROM reading_listening67.web_draft WHERE ${where}`,values(scope));return draftView(scope,r.rows[0]);}
  async function ensureDraft(tx,scope,args){
    if(materialsRevisions){
      const hash=materialsRevisions.forNewRun(scope).grader.pins.sha256;
      await tx.query('INSERT INTO reading_listening67.web_draft(owner_id,course_id,assignment_code,content_version,grader_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[...args,hash]);
    }else{
      await tx.query('INSERT INTO reading_listening67.web_draft(owner_id,course_id,assignment_code,content_version) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',args);
    }
  }
  const submitHash=(revision,pin)=>sha256(canonical({revision,grader:pin}));
  async function submitReceipt(tx,scope,receipt,revision){
    const attempt=await attemptView(tx,scope,receipt.attempt_id,true);
    if(receipt.request_hash!==submitHash(revision,attempt.graderHash))throw new WebGradingError('REQUEST_ID_REUSED',409);
    return attempt;
  }
  async function save(scope,{baseRevision,mutationId,body,contentVersion}) {
    const args=values(scope),requestHash=sha256(canonical({baseRevision,body}));
    return db.transaction(async tx=>{
      const previous=(await tx.query(`SELECT * FROM reading_listening67.web_mutation WHERE ${where} AND mutation_id=$5`,[...args,mutationId])).rows[0];
      if(previous){if(previous.request_hash!==requestHash)throw new WebGradingError('MUTATION_ID_REUSED',409);return previous.response;}
      await ensureDraft(tx,scope,args);
      const row=(await tx.query(`SELECT * FROM reading_listening67.web_draft WHERE ${where} FOR UPDATE`,args)).rows[0];
      // PostgreSQL có thể chờ khóa: đọc lại receipt sau chờ để retry đồng thời trả đúng ACK.
      const replay=(await tx.query(`SELECT * FROM reading_listening67.web_mutation WHERE ${where} AND mutation_id=$5`,[...args,mutationId])).rows[0];
      if(replay){if(replay.request_hash!==requestHash)throw new WebGradingError('MUTATION_ID_REUSED',409);return replay.response;}
      if(row.revision!==baseRevision)throw new WebGradingError('DRAFT_REVISION_CONFLICT',409,{serverRevision:row.revision});
      const selected=forDraft(scope,row);
      if(contentVersion&&contentVersion!==selected?.content.version)
        throw new WebGradingError('LESSON_VERSION_CHANGED',409,{contentVersion:selected?.content.version});
      (selected?.grader??grader).inspectWeb(body.answers||{});
      if(beforeWrite)await beforeWrite(tx,scope);
      const saved=(await tx.query(`UPDATE reading_listening67.web_draft SET body=$5::jsonb,revision=revision+1,saved_at=now() WHERE ${where} RETURNING *`,[...args,JSON.stringify(body)])).rows[0];
      const response=draftView(scope,saved);
      await tx.query('INSERT INTO reading_listening67.web_mutation(owner_id,course_id,assignment_code,content_version,mutation_id,request_hash,response) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[...args,mutationId,requestHash,JSON.stringify(response)]);
      if(homework)await homework.start(tx,scope);
      return response;
    });
  }
  // A missing row can mean an in-flight commit. Never use this lookup to enqueue work.
  async function readSubmitReceipt(scope,{requestId,revision,runNo}){
    const {rows}=await db.query(`SELECT a.id,a.draft_revision,a.grader_hash,r.request_hash
      FROM reading_listening67.web_request r
      JOIN reading_listening67.web_attempt a ON a.id=r.attempt_id
        AND (a.owner_id,a.course_id,a.assignment_code,a.content_version)
          =(r.owner_id,r.course_id,r.assignment_code,r.content_version)
      WHERE r.owner_id=$1 AND r.course_id=$2 AND r.assignment_code=$3 AND r.content_version=$4
        AND r.request_id=$5 AND a.run_no=$6 LIMIT 2`,[...values(scope),requestId,runNo]);
    if(rows.length!==1 || rows[0].request_hash!==submitHash(revision,rows[0].grader_hash))return null;
    // An unchanged answer can refer to a prior snapshot in the same run.
    return {requestId,revision,runNo,attemptId:rows[0].id,draftRevision:rows[0].draft_revision};
  }
  async function submit(scope,{revision,requestId}) {
    const args=values(scope);
    return db.transaction(async tx=>{
      const old=(await tx.query(`SELECT * FROM reading_listening67.web_request WHERE ${where} AND request_id=$5`,[...args,requestId])).rows[0];
      if(old)return submitReceipt(tx,scope,old,revision);
      const row=(await tx.query(`SELECT * FROM reading_listening67.web_draft WHERE ${where} FOR UPDATE`,args)).rows[0];
      const replay=(await tx.query(`SELECT * FROM reading_listening67.web_request WHERE ${where} AND request_id=$5`,[...args,requestId])).rows[0];
      if(replay)return submitReceipt(tx,scope,replay,revision);
      if(!row||row.revision!==revision)throw new WebGradingError('DRAFT_REVISION_CONFLICT',409,{serverRevision:row?.revision||0});
      if(beforeSubmit)await beforeSubmit(tx,scope);
      const activeGrader=forDraft(scope,row)?.grader??grader;
      const requestHash=submitHash(revision,activeGrader.pins.sha256);
      const gate=activeGrader.inspectWeb(row.body.answers||{});
      if(!gate.completeness.eligible_for_grading)throw new WebGradingError('BELOW_COMPLETION_THRESHOLD',422,gate.completeness);
      const inputHash=reading67AnswerFingerprint(gate.parsed);
      const unknown=(await tx.query(`SELECT a.id FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON j.attempt_id=a.id WHERE a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4 AND a.input_hash=$5 AND a.grader_hash=$6 AND j.status='needs_review' LIMIT 1`,[...args,inputHash,activeGrader.pins.sha256])).rows[0];
      if(unknown)throw new WebGradingError('PREVIOUS_GRADING_NEEDS_REVIEW',409);
      const cached=(await tx.query(`SELECT a.id,j.status,to_jsonb(a)->>'dispatch_budget' IS NOT NULL AS bounded FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON j.attempt_id=a.id WHERE a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4 AND a.input_hash=$5 AND a.grader_hash=$6 AND a.run_no=$7 AND a.draft_revision=$8 AND j.status IN ('queued','processing','done','needs_review') ORDER BY a.created_at DESC LIMIT 1`,[...args,inputHash,activeGrader.pins.sha256,row.run_no,row.revision])).rows[0];
      if(cached?.status==='needs_review')throw new WebGradingError('PREVIOUS_GRADING_NEEDS_REVIEW',409);
      const attemptId=cached?.id||randomUUID();
      let bounded=!!cached?.bounded;
      if(!cached){
        await tx.query('INSERT INTO reading_listening67.web_attempt(id,owner_id,course_id,assignment_code,content_version,draft_revision,snapshot,input_hash,grader_hash,completeness,run_no) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11)',[attemptId,...args,revision,JSON.stringify(row.body),inputHash,activeGrader.pins.sha256,JSON.stringify(gate.completeness),row.run_no]);
        const jobId=randomUUID();
        await tx.query("INSERT INTO reading_listening67.web_job(id,attempt_id,status) VALUES($1,$2,'queued')",[jobId,attemptId]);
        const roundPolicy=await policyForSubmission(tx,scope,row,activeGrader);
        if(activeGrader.newJobValidationVersion || roundPolicy){
          if(roundPolicy?.bounded){
            bounded=true;
            const budget=createBudget({id:attemptId,owner_id:scope.ownerId,course_id:scope.courseId,
              assignment_code:scope.code,content_version:scope.version,input_hash:inputHash,grader_hash:activeGrader.pins.sha256},
              activeGrader.newJobValidationVersion||activeGrader.validationVersion);
            const anchored=await tx.query('UPDATE reading_listening67.web_attempt SET dispatch_budget=$2::jsonb WHERE id=$1 AND dispatch_budget IS NULL RETURNING id',[attemptId,JSON.stringify(budget)]);
            if (anchored.rows.length!==1) throw new WebGradingError('BUDGET_NOT_ANCHORED',409);
          }
          const state={version:activeGrader.newJobValidationVersion || activeGrader.validationVersion,
            ...(activeGrader.newJobValidationVersion?{sourceDigest:reading67RawAnswerFingerprint(row.body.answers)}:{}),
            ...(roundPolicy?{roundPolicy}:{}),
            ...(roundPolicy && activeGrader.validationIdentity
              ? {inputFingerprint:activeGrader.validationIdentity(jobId,inputHash),approved:{}} : {}),
            phase:'initial',round:0,issues:[]};
          await tx.query('INSERT INTO reading_listening67.web_validation(job_id,state) VALUES($1,$2::jsonb)',[jobId,JSON.stringify(state)]);
        }
      }
      await tx.query('INSERT INTO reading_listening67.web_request(owner_id,course_id,assignment_code,content_version,request_id,request_hash,attempt_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[...args,requestId,requestHash,attemptId]);
      if(afterSubmit&&!bounded)await afterSubmit(tx,scope,attemptId);
      if(homework)await homework.submitted(tx,scope,attemptId);
      return attemptView(tx,scope,attemptId,!!cached);
    });
  }
  async function attemptView(executor,scope,attemptId,fromCache=false){
    const row=(await executor.query('SELECT a.*,j.id AS job_id,j.status,j.error_code,j.finished_at,r.data AS result FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON j.attempt_id=a.id LEFT JOIN reading_listening67.web_result r ON r.attempt_id=a.id WHERE a.id=$5 AND a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4',[...values(scope),attemptId])).rows[0];
    if(!row)throw new WebGradingError('ATTEMPT_NOT_FOUND',404);
    const review=row.dispatch_budget?(await executor.query("SELECT data->>'status' AS stage,data->'updateBy' AS due FROM reading_listening67.web_review_case WHERE attempt_id=$1",[row.id])).rows[0]:null;
    const validationProgress=validation?(await executor.query("SELECT state->>'phase' AS phase,state->>'round' AS round,state->'serviceError' AS service_error,jsonb_array_length(COALESCE(state->'issues','[]'::jsonb)) AS pending,state->'itemProgress' AS \"itemProgress\" FROM reading_listening67.web_validation WHERE job_id=$1",[row.job_id])).rows[0]||null:null;
    const recovery=validation?(await executor.query("SELECT data->'previous'->>'error_code' AS error_code,data->'previous'->>'finished_at' AS failed_at,created_at AS started_at FROM reading_listening67.web_validation_event WHERE job_id=$1 AND kind='recovery_started' ORDER BY created_at LIMIT 1",[row.job_id])).rows[0]||null:null;
    return {attemptId:row.id,jobId:row.job_id,status:row.status,...(row.dispatch_budget?{bounded:true}:{}),errorCode:review?null:row.error_code,
      ...(review?{reviewPending:row.status!=='done',documentPending:row.status==='done'&&review.stage!=='closed',nextUpdate:review.due}:{}),createdAt:row.created_at,finishedAt:row.finished_at,runNo:row.run_no,draftRevision:row.draft_revision,snapshot:row.snapshot,completeness:row.completeness,result:row.status==='done'?row.result:null,progress:row.status==='done'?resultSummary(row.result):null,validationProgress:review?null:validationProgress,recovery:review?null:recovery,graderHash:row.grader_hash,...contentForPin(row.grader_hash),fromCache};
  }
  async function attempt(scope,id){return attemptView(db,scope,id);}
  async function history(scope){return (await db.query(`SELECT a.id AS "attemptId",a.run_no AS "runNo",a.draft_revision AS "draftRevision",to_jsonb(a)->>'dispatch_budget' IS NOT NULL AND j.status='needs_review' AS "reviewPending",a.created_at AS "createdAt",j.finished_at AS "finishedAt",j.status,j.error_code AS "errorCode",r.data->'grading'->'summary' AS summary,r.data AS result,a.grader_hash FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON j.attempt_id=a.id LEFT JOIN reading_listening67.web_result r ON r.attempt_id=a.id WHERE a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4 ORDER BY a.created_at DESC LIMIT 40`,values(scope))).rows.map(({result,grader_hash,...item})=>({...item,...contentForPin(grader_hash),progress:item.status==='done'?resultSummary(result):null}));}
  // Reset lưu nguyên nháp cũ rồi mới mở lượt mới, cùng giao dịch và ID chống lặp.
  async function reset(scope,{baseRevision,mutationId}){return db.transaction(async tx=>{
    const args=values(scope),requestHash=sha256(canonical({operation:'reset',baseRevision}));
    const prior=(await tx.query(`SELECT * FROM reading_listening67.web_mutation WHERE ${where} AND mutation_id=$5`,[...args,mutationId])).rows[0];
    if(prior){if(prior.request_hash!==requestHash)throw new WebGradingError('MUTATION_ID_REUSED',409);return prior.response;}
    await ensureDraft(tx,scope,args);
    const row=(await tx.query(`SELECT * FROM reading_listening67.web_draft WHERE ${where} FOR UPDATE`,args)).rows[0];
    const replay=(await tx.query(`SELECT * FROM reading_listening67.web_mutation WHERE ${where} AND mutation_id=$5`,[...args,mutationId])).rows[0];
    if(replay){if(replay.request_hash!==requestHash)throw new WebGradingError('MUTATION_ID_REUSED',409);return replay.response;}
    if(!row||row.revision!==baseRevision)throw new WebGradingError('DRAFT_REVISION_CONFLICT',409);
    if(beforeWrite)await beforeWrite(tx,scope);
    const archiveValues=[randomUUID(),...args,row.run_no,row.revision,JSON.stringify(row.body),row.saved_at];
    let nextPin='';
    const resetValues=[...args,JSON.stringify(emptyBody())];
    if(materialsRevisions){
      await tx.query('INSERT INTO reading_listening67.web_draft_archive(id,owner_id,course_id,assignment_code,content_version,run_no,revision,body,saved_at,grader_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)',[...archiveValues,row.grader_hash]);
      nextPin=',grader_hash=$6';
      resetValues.push(materialsRevisions.forNewRun(scope).grader.pins.sha256);
    }else{
      await tx.query('INSERT INTO reading_listening67.web_draft_archive(id,owner_id,course_id,assignment_code,content_version,run_no,revision,body,saved_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)',archiveValues);
    }
    const next=(await tx.query(`UPDATE reading_listening67.web_draft SET body=$5::jsonb,revision=revision+1,run_no=run_no+1,saved_at=now()${nextPin} WHERE ${where} RETURNING *`,resetValues)).rows[0];
    const response=draftView(scope,next);await tx.query('INSERT INTO reading_listening67.web_mutation(owner_id,course_id,assignment_code,content_version,mutation_id,request_hash,response) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[...args,mutationId,requestHash,JSON.stringify(response)]);
    if(homework)await homework.start(tx,scope);return response;
  });}
  async function archives(scope){
    const pinColumn=materialsRevisions?',grader_hash':'';
    const result=await db.query(`SELECT id,run_no AS "runNo",revision,body,saved_at AS "savedAt",archived_at AS "archivedAt"${pinColumn} FROM reading_listening67.web_draft_archive WHERE ${where} ORDER BY archived_at DESC LIMIT 40`,values(scope));
    return result.rows.map(({grader_hash,...archive})=>({...archive,...contentForPin(grader_hash)}));
  }
  async function firstCompleted(scope){return (await db.query(`SELECT a.id AS "attemptId",a.run_no AS "runNo",j.finished_at AS "finishedAt" FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON j.attempt_id=a.id WHERE a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4 AND j.status='done' ORDER BY j.finished_at,a.id LIMIT 1`,values(scope))).rows[0]||null;}
  async function claim(){return db.transaction(async tx=>{
    const query=validation?"SELECT j.* FROM reading_listening67.web_job j LEFT JOIN reading_listening67.web_validation v ON v.job_id=j.id WHERE j.status='queued' AND (v.next_attempt_at IS NULL OR v.next_attempt_at<=now())"+jobFilter+" ORDER BY COALESCE(v.next_attempt_at,j.created_at),j.id FOR UPDATE OF j SKIP LOCKED LIMIT 1":"SELECT j.* FROM reading_listening67.web_job j WHERE j.status='queued'"+jobFilter+" ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1";
    const job=(await tx.query(query,jobArgs)).rows[0];
    if(!job)return null;
    const token=randomUUID();
    await tx.query("UPDATE reading_listening67.web_job SET status='processing',lease_token=$2,lease_until=now()+interval '15 minutes' WHERE id=$1",[job.id,token]);
    const a=(await tx.query('SELECT * FROM reading_listening67.web_attempt WHERE id=$1',[job.attempt_id])).rows[0];
    return {jobId:job.id,attemptId:a.id,leaseToken:token,answers:a.snapshot.answers,inputHash:a.input_hash,graderHash:a.grader_hash,ownerId:a.owner_id,bounded:a.dispatch_budget!=null,replayResponse:job.provider_response};
  });}
  async function assertOwner(tx,job){const row=(await tx.query("SELECT j.*,a.course_id,a.assignment_code,a.content_version,a.grader_hash FROM reading_listening67.web_job j JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id WHERE j.id=$1 AND j.attempt_id=$2 AND j.lease_token=$3 AND a.owner_id=$4 AND j.status='processing' AND j.lease_until>now() FOR UPDATE OF j",[job.jobId,job.attemptId,job.leaseToken,job.ownerId])).rows[0];if(!row)throw new WebGradingError('JOB_LEASE_NOT_OWNED',409);return row;}
  async function recordProvider(job,response){return db.transaction(async tx=>{await assertOwner(tx,job);await tx.query('UPDATE reading_listening67.web_job SET provider_response=$2::jsonb WHERE id=$1',[job.jobId,JSON.stringify(response)]);});}
  async function finish(job,result){return db.transaction(async tx=>{
    const owned=await assertOwner(tx,job);
    if(owned.grader_hash!==job.graderHash)throw new WebGradingError('RESULT_IDENTITY_MISMATCH',409);
    const activeGrader=forPin(owned.grader_hash);
    let validationVersion;
    if(validation&&(!activeGrader.boundedOnly||job.bounded)){
      const state=(await tx.query('SELECT state FROM reading_listening67.web_validation WHERE job_id=$1',[job.jobId])).rows[0]?.state;
      if(state?.phase!=='complete'||!state.version||![activeGrader.validationVersion,activeGrader.sourceValidationVersion].includes(state.version)||result.grading?.validation?.version!==state.version||result.grading?.validation?.reviewedHash!==state.reviewedHash)throw new WebGradingError('RESULT_VALIDATION_REQUIRED',409);
      if(job.bounded){
        if(!state.reviewedHash||state.issues?.length)throw new WebGradingError('RESULT_VALIDATION_REQUIRED',409);
        await verifyLedger(tx,job,state);
      }
      if(job.bounded && state.humanFinal && !await reviews.check(tx,job,state.humanFinal))
        throw new WebGradingError('REVIEW_DENIED',403);
      validationVersion=state.version;
      if(validationVersion===activeGrader.sourceValidationVersion){
        const stored=(await tx.query('SELECT snapshot FROM reading_listening67.web_attempt WHERE id=$1',[job.attemptId])).rows[0]?.snapshot;
        if(!stored?.answers)throw new WebGradingError('SOURCE_SNAPSHOT_MISSING',503);
        if(state.sourceDigest!==reading67RawAnswerFingerprint(stored.answers))throw new WebGradingError('SOURCE_VERSION_MISMATCH',409);
        if(!Array.isArray(state.sourceAudit)||state.sourceAuditHash!==sha256(canonical(state.sourceAudit))
          ||result.grading.validation.sourceAuditHash!==state.sourceAuditHash)throw new WebGradingError('SOURCE_READBACK_MISMATCH',409);
      }
    }
    const ids=result.grading?.target_results?.map(t=>t.target_id)||[];
    const expected=activeGrader.profile.expected_target_ids;
    if(result.context?.operationId!==job.jobId||result.context?.sourceDigest!==job.inputHash||result.pins?.sha256!==job.graderHash||ids.length!==expected.length||new Set(ids).size!==expected.length||expected.some(id=>!ids.includes(id)))throw new WebGradingError('RESULT_IDENTITY_MISMATCH',409);
    const {providerResponse:_private,...data}=result;
    const inserted=await tx.query('INSERT INTO reading_listening67.web_result(attempt_id,data) VALUES($1,$2::jsonb) RETURNING attempt_id,data',[job.attemptId,JSON.stringify(data)]);
    if(activeGrader.sourceValidationVersion&&validationVersion===activeGrader.sourceValidationVersion){
      const saved=inserted.rows[0];
      if(saved?.attempt_id!==job.attemptId||canonical(saved.data)!==canonical(data))throw new WebGradingError('SOURCE_READBACK_MISMATCH',409);
    }
    await tx.query("UPDATE reading_listening67.web_job SET status='done',finished_at=now(),lease_until=NULL WHERE id=$1",[job.jobId]);
    const doc=job.bounded&&afterBoundedFinish?await afterBoundedFinish(tx,{ownerId:job.ownerId,courseId:owned.course_id,code:owned.assignment_code,version:owned.content_version},job.attemptId):homework&&await homework.outcome(tx,{ownerId:job.ownerId,courseId:owned.course_id,code:owned.assignment_code,version:owned.content_version},validationVersion?job.jobId+':'+validationVersion+':complete':job.jobId,job.bounded?job.attemptId:undefined);
    if(job.bounded)await queueDocument(tx,job,doc);
  });}
  async function fail(job,error){return db.transaction(async tx=>{const owned=await assertOwner(tx,job);const code=String(error.code||'GRADING_VALIDATION_FAILED').slice(0,100);const status=job.bounded||['AI_OUTCOME_UNKNOWN','AI_VALIDATION_NEEDS_REVIEW','SOURCE_SNAPSHOT_MISSING','SOURCE_VERSION_MISMATCH','SOURCE_READBACK_MISMATCH'].includes(code)||materialsRevisions&&code==='GRADER_PIN_MISMATCH'?'needs_review':'failed';await tx.query('UPDATE reading_listening67.web_job SET status=$2,error_code=$3,finished_at=now(),lease_until=NULL WHERE id=$1',[job.jobId,status,code]);
    if(job.bounded)return holdReview(tx,job.jobId,code);
    if(homework)await homework.outcome(tx,{ownerId:job.ownerId,courseId:owned.course_id,code:owned.assignment_code,version:owned.content_version},job.jobId);});}
  async function recoverExpired(){return db.transaction(async tx=>{
    if(validation){
      const expired=(await tx.query("SELECT j.id FROM reading_listening67.web_job j WHERE j.status='processing' AND j.lease_until<=now()"+jobFilter+" FOR UPDATE OF j SKIP LOCKED",jobArgs)).rows;
      for(const row of expired){
        if(grader.boundedOnly && !(await tx.query('SELECT 1 FROM reading_listening67.web_validation WHERE job_id=$1',[row.id])).rows.length){
          await tx.query("UPDATE reading_listening67.web_job SET status='needs_review',error_code='WORKER_LEASE_EXPIRED',finished_at=now() WHERE id=$1",[row.id]);
          continue;
        }
        const unresolved=(await tx.query("SELECT 1 FROM reading_listening67.web_validation_round WHERE job_id=$1 AND status IN ('calling','unknown') LIMIT 1",[row.id])).rows.length;
        await tx.query("UPDATE reading_listening67.web_job SET status=$2,error_code=$3,lease_token=NULL,lease_until=NULL WHERE id=$1",[row.id,unresolved?'needs_review':'queued',unresolved?'AI_OUTCOME_UNKNOWN':null]);
        if(unresolved)await holdReview(tx,row.id,'AI_OUTCOME_UNKNOWN');
      }
      return expired;
    }
    const recovered=await tx.query("UPDATE reading_listening67.web_job j SET status='needs_review',error_code='WORKER_LEASE_EXPIRED',finished_at=now() WHERE j.status='processing' AND j.lease_until<=now()"+jobFilter+" RETURNING j.id,j.attempt_id",jobArgs);
    if(homework)for(const job of recovered.rows){const a=(await tx.query('SELECT * FROM reading_listening67.web_attempt WHERE id=$1',[job.attempt_id])).rows[0];await homework.outcome(tx,{ownerId:a.owner_id,courseId:a.course_id,code:a.assignment_code,version:a.content_version},job.id);}
    return recovered;
  });}
  return {draft,save,submit,readSubmitReceipt,attempt,history,archives,reset,firstCompleted,claim,recordProvider,finish,fail,recoverExpired,validation,reviews};
}

export function createReading67WebWorker({store,grader,passLease=false,materialsRevisions,onError=()=>{}}){
  let running=null,timer=null,closed=false,lastRecovery=0;
  async function tick(){
    if(running||closed)return;
    running=(async()=>{if(Date.now()-lastRecovery>30000){await store.recoverExpired();lastRecovery=Date.now();}const job=await store.claim();if(!job)return;
      try{
        const activeGrader=materialsRevisions?.byPin(job.graderHash).grader??grader;
        if(job.graderHash!==activeGrader.pins.sha256)throw new WebGradingError('GRADER_PIN_MISMATCH',503);
        const saved=store.validation?await store.validation.load(job):null;
        if(saved?.unfinished)throw new WebGradingError('AI_OUTCOME_UNKNOWN',503);
        const prepared=activeGrader.prepareWeb(job.answers,job.jobId);
        if(Boolean(job.bounded)!==Boolean(saved?.state?.roundPolicy?.bounded))
          throw new WebGradingError('AI_VALIDATION_NEEDS_REVIEW',409);
        const result=await activeGrader.finish(prepared,{...(passLease?{leaseToken:job.leaseToken}:{}),authorizeFinal:decision=>store.reviews.authorizeFinal(job,decision),replayResponse:job.replayResponse,validationState:saved?.state,recoveredRound:saved?.received,onCheckpoint:s=>store.validation?.checkpoint(job,s),onRound:e=>store.validation?.round(job,e),onProviderResponse:r=>store.recordProvider(job,r)});
        await store.finish(job,result);
      }catch(error){try{if(error.code==='AI_REPAIR_PENDING'&&store.validation)await store.validation.defer(job,error);else await store.fail(job,error);}catch(storeError){onError(storeError);}if(error.code!=='AI_REPAIR_PENDING')onError(error);}
    })();
    try{await running;}catch(error){onError(error);}finally{running=null;}
  }
  return {tick,start(){if(!timer){timer=setInterval(tick,750);timer.unref();tick();}},async close(){closed=true;clearInterval(timer);await running;}};
}
