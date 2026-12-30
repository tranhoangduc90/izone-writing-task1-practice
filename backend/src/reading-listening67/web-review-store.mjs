import {reviewerEvidence} from './web-review-evidence.mjs';
import {openCase,actOnCase,reviewDigest,deadline} from './web-review-case.mjs';
import {createBudget} from './web-dispatch-budget.mjs';
import {randomUUID} from 'node:crypto';

const requireReview=(condition,code='REVIEW_DENIED')=>{
  if(!condition)throw Object.assign(Error(code),{code,status:code==='REVIEW_DENIED'?403:409});
};
const sql=`SELECT a.*,j.id AS job_id,j.status AS job_status,v.state,c.data AS review
  FROM reading_listening67.web_attempt a
  JOIN reading_listening67.web_job j ON j.attempt_id=a.id
  LEFT JOIN reading_listening67.web_validation v ON v.job_id=j.id
  LEFT JOIN reading_listening67.web_review_case c ON c.attempt_id=a.id AND c.job_id=j.id`;
const scopeArgs=s=>[s.ownerId,s.courseId,s.code,s.version];
const scopeWhere='a.owner_id=$1 AND a.course_id=$2 AND a.assignment_code=$3 AND a.content_version=$4';
async function alert(tx,attempt,event){
  await tx.query(`INSERT INTO reading_listening67.web_review_alert(attempt_id,event)
    VALUES ($1,$2) ON CONFLICT(attempt_id,event) DO NOTHING`,[attempt,event]);
}
async function persist(tx,data){
  const written=await tx.query(`INSERT INTO reading_listening67.web_review_case(attempt_id,job_id,data)
    VALUES ($1,$2,$3::jsonb) ON CONFLICT(attempt_id) DO UPDATE SET data=$3::jsonb,updated_at=now()
    WHERE web_review_case.job_id=$2 RETURNING attempt_id`,[data.attemptId,data.jobId,JSON.stringify(data)]);
  requireReview(written.rows.length===1,'CASE_MISMATCH');
}
export async function holdReview(tx,jobId,reason,now=Date.now()){
  const a=(await tx.query(sql+' WHERE j.id=$1 FOR UPDATE OF j',[jobId])).rows[0];
  if(!a?.dispatch_budget)return;
  requireReview(a.job_status==='needs_review','CASE_MISMATCH');
  const data=openCase(a.state??{},a.id,jobId,now,reason,a.review);
  await persist(tx,data);
  await alert(tx,a.id,data.status==='technical'?'technical':'waiting-'+data.revision);
}

export function reviewerSubject(session,allowed=process.env.READING67_REVIEW_SUBJECT){
  requireReview(allowed && session?.google_subject && session.google_subject===allowed);
  return session.google_subject;
}
function bound(a,grader){
  requireReview(a?.dispatch_budget && a.state?.roundPolicy?.bounded===true &&
    a.dispatch_budget.identity===createBudget(a,a.state.version).identity &&
    a.dispatch_budget.version===a.state.version && a.grader_hash===grader.pins.sha256 &&
    a.review?.attemptId===a.id && a.review.jobId===a.job_id,'CASE_MISMATCH');
}
export function createReviewStore({db,forPin,assertOwner,clock=Date.now,subject=()=>process.env.READING67_REVIEW_SUBJECT}){
  let authority;
  function bindAuthority(fn){
    requireReview(!authority&&typeof fn==='function');
    authority=fn;
  }
  async function assigned(code,version,actor){
    requireReview(actor && actor===subject());
    return (await db.query(`SELECT a.id,a.owner_id AS "studentRef",a.course_id AS "classId",
      c.data->>'status' AS status,c.data->'opened' AS opened,c.data->'claimBy' AS "claimBy",
      c.data->'updateBy' AS "updateBy",c.data->>'reason' AS reason
      FROM reading_listening67.web_review_case c JOIN reading_listening67.web_attempt a ON a.id=c.attempt_id
      WHERE a.assignment_code=$1 AND a.content_version=$2 AND c.data->>'status'<>'closed'
      ORDER BY c.data->'opened'`,[code,version])).rows;
  }
  async function list(scope,actor){
    requireReview(actor && actor===subject());
    return (await db.query(`SELECT a.id,c.data->>'status' AS status,c.data->'opened' AS opened,
      c.data->'claimBy' AS "claimBy",c.data->'updateBy' AS "updateBy",c.data->>'reason' AS reason
      FROM reading_listening67.web_review_case c JOIN reading_listening67.web_attempt a ON a.id=c.attempt_id
      WHERE ${scopeWhere} AND c.data->>'status'<>'closed' ORDER BY c.data->'opened'`,scopeArgs(scope))).rows;
  }
  async function inspect(scope,id,authorize,action,content){
    return db.transaction(async tx=>{
      const actor=await authorize();
      requireReview(actor && actor===subject());
      const a=(await tx.query(sql+' WHERE '+scopeWhere+' AND a.id=$5 FOR UPDATE OF j',[...scopeArgs(scope),id])).rows[0];
      requireReview(a?.review);
      const grader=forPin(a.grader_hash);
      bound(a,grader);
      const current=a.review;
      const budget=a.dispatch_budget;
      const counts=Object.fromEntries(['normal','judge','verify','human'].map(k=>[k,budget.slots.filter(x=>x.part===k).length]));
      const {attemptId,status,reason,revision,opened,claimBy,updateBy,fields,holder,history}=current;
      const unresolved=(await tx.query("SELECT count(*) AS n FROM reading_listening67.web_validation_round WHERE job_id=$1 AND status IN ('calling','unknown')",[a.job_id])).rows[0];
      const summary={attemptId,status,reason,revision,opened,claimBy,updateBy,counts,unresolved:Number(unresolved.n),
        mine:holder===actor,events:history.map(e=>({at:e.at,kind:e.kind,...(e.subject===actor?{id:e.id}:{})}))};
      if(action && !['draft','missing'].includes(action.kind) && action.draft!==undefined)requireReview(false,'SCOPE_MISMATCH');
      if(action){
        const previous=history.find(e=>e.id===action.id && e.subject===actor);
        if(previous)return {receipt:previous.id,revision,status};
      }
      if(!['waiting','claimed'].includes(status)||holder&&holder!==actor){
        requireReview(!action);
        return summary;
      }
      requireReview(a.job_status==='needs_review' && current.source===reviewDigest(a.state),'STALE_REVIEW');
      const prepared=grader.prepareWeb(a.snapshot.answers,a.job_id);
      requireReview(prepared.eligible!==false && (!grader.validationIdentity ||
        a.state.inputFingerprint===grader.validationIdentity(a.job_id,a.input_hash)),'SOURCE_VERSION_MISMATCH');
      const converter=reviewerEvidence(a.state,prepared,grader);
      const targets=(prepared.graded?.semantic_targets??[]).filter(t=>fields.some(f=>f.id===t.target_id)).map(converter.target);
      const pinned=content?.code===a.assignment_code&&content.version===a.content_version?content:null;
      if(!action){
        const data=a.state.aiValue??a.state.value;
        return {...summary,fields,issues:a.state.issues,rows:data.results.filter(r=>fields.some(f=>f.id===r.target_id)).map(r=>
            r.unit_audit?{...r,unit_audit:r.unit_audit.map(u=>converter.show(r.target_id,u))}:r),
          steps:Object.fromEntries(fields.map(f=>[f.id,a.state.nextSteps?.[f.id]??data.results.find(r=>r.target_id===f.id)?.next_step])),
          rubric:grader.config?.semantic_rubric,codes:grader.config?.semantic_error_codes,
          labels:Object.fromEntries(Object.values(pinned?.targets??{}).map(t=>[t.id,t.label])),
          targets,fieldOptions:a.state.fieldOptions??[],
          oracles:Object.fromEntries(fields.map(f=>[f.id,prepared.graded?.stability_decision_profile?.structured_oracles?.[f.id]])),
          source:prepared.reviewSource??pinned?.paragraphs??grader.config?.paragraphs,
          options:(a.state.reviewOptions??[]).map(o=>o.map(u=>converter.show(fields.find(f=>f.unitIds)?.id,u))),
          draft:current.draft?.owner===actor?current.draft.data:undefined};
      }
      const {next,candidate}=actOnCase(current,a.state,budget,{subject:actor,attemptId:id,authorized:true,final:true},converter.action(action),clock());
      if(next.status==='checking'){
        requireReview(targets.some(t=>{
          const text=t.student_response??t.source_text??t.answer;
          return typeof text==='string'&&text.includes(action.evidence.trim());
        }),'REVIEW_REASON');
        const unresolved=await tx.query("SELECT call_id FROM reading_listening67.web_validation_round WHERE job_id=$1 AND status IN ('calling','unknown','received')",[a.job_id]);
        requireReview(!unresolved.rows.length,'CHECK_RECEIPT');
        // Reuse exactly the grader's code-only validation, with a hard stop before any provider.
        let checked;
        try{
          await grader.finish(prepared,{validationState:candidate,reviewPreflight:true,reviewTx:tx,
            onRound:async()=>requireReview(false,'CHECK_RECEIPT'),onCheckpoint:async state=>{checked=state;}});
        }catch(e){if(e.code!=='AI_REPAIR_PENDING')requireReview(false,'INVALID_REVIEW_FIELDS');}
        requireReview(checked?.phase==='review' && !checked.issues?.length &&
          reviewDigest(checked)===candidate.humanRevision,'INVALID_REVIEW_FIELDS');
        requireReview(actor===await authorize() && actor===subject());
        await tx.query('UPDATE reading_listening67.web_validation SET state=$2::jsonb,next_attempt_at=now(),updated_at=now() WHERE job_id=$1',
          [a.job_id,JSON.stringify(candidate)]);
        const changed=await tx.query(`UPDATE reading_listening67.web_job SET status='queued',error_code=NULL,
          lease_until=NULL,lease_token=NULL,finished_at=NULL WHERE id=$1 AND status='needs_review' RETURNING id`,[a.job_id]);
        requireReview(changed.rows.length===1,'STALE_REVIEW');
      }
      await persist(tx,next);
      if(action.kind==='missing')await alert(tx,id,'missing');
      if(action.kind==='release')await alert(tx,id,'transfer-'+next.revision);
      await tx.query('INSERT INTO reading_listening67.web_validation_event(id,job_id,kind,data) VALUES($1,$2,$3,$4::jsonb)',
        [randomUUID(),a.job_id,'review_'+action.kind,JSON.stringify({actionId:action.id,revision:next.revision})]);
      return {receipt:action.id,revision:next.revision,status:next.status};
    });
  }
  async function check(tx,job,decision){
    const a=(await tx.query(sql+' WHERE j.id=$1 AND a.id=$2',[job.jobId,job.attemptId])).rows[0];
    bound(a,forPin(job.graderHash));
    const last=a.review.history.at(-1);
    return a.review.status==='checking' && last.kind==='final' && last.id===decision.actionId &&
      last.subject===subject() && last.subject===decision.subject && a.review.holder===decision.subject &&
      last.revision===decision.revision && reviewDigest(a.state)===last.revision &&
      a.dispatch_budget.slots.filter(s=>s.part==='human').length===2 &&
      await authority?.(a.course_id,a.owner_id,decision.subject)===true;
  }
  const authorizeFinal=(job,decision)=>db.transaction(async tx=>{await assertOwner(tx,job);return check(tx,job,decision);});
  return {bindAuthority,assigned,list,inspect,authorizeFinal,check};
}

export async function queueDocument(tx,job,doc){
  const existing=(await tx.query('SELECT data FROM reading_listening67.web_review_case WHERE attempt_id=$1 AND job_id=$2 FOR UPDATE',[job.attemptId,job.jobId])).rows[0]?.data;
  const data=existing??documentReceipt(job,Date.now());
  requireReview(data.status==='checking','CASE_MISMATCH');
  const matches=doc?.payload?.attemptId===job.attemptId && (doc.event_key?.startsWith('outcome:'+job.jobId+':') || doc.event_key==='sc3:'+job.attemptId);
  await persist(tx,{...data,status:matches?'document':'technical',documentId:matches?doc.id:null,
    reason:matches?'DOC_PENDING':'DOC_TARGET_CHANGED',revision:data.revision+1});
  if(matches)await tx.query("UPDATE reading_listening67.web_homework_job SET payload=payload||$2::jsonb WHERE id=$1",
    [doc.id,JSON.stringify({reviewAttempt:job.attemptId})]);
  if(!matches)await alert(tx,job.attemptId,'document');
}
export async function confirmDocument(tx,doc,binding){
  if(!doc.payload?.reviewAttempt)return;
  const sc3=binding.assignment_code==='67-reading-athletes-and-stress' &&
    doc.event_key==='sc3:'+doc.payload.reviewAttempt && doc.payload.version===binding.content_version;
  const a=(await tx.query(sql+' WHERE a.id=$1 AND a.owner_id=$2 AND a.course_id=$3 AND a.assignment_code=$4 AND a.content_version=$5 FOR UPDATE OF j',
    [doc.payload.reviewAttempt,binding.owner_id,binding.course_id,binding.assignment_code,binding.content_version+(sc3?'-sc3':'')])).rows[0];
  requireReview(a?.review?.status==='document' && a.review.documentId===doc.id && doc.payload.attemptId===a.id &&
    a.job_status==='done' && a.review.jobId===a.job_id && (sc3||doc.event_key.startsWith('outcome:'+a.job_id+':')),'DOC_IDENTITY_MISMATCH');
  const c=a.review;
  await persist(tx,{...c,revision:c.revision+1,status:'closed',reason:'DOC_VERIFIED',
    history:[...c.history,{kind:'verified',at:Date.now(),documentId:doc.id}]});
  await tx.query("UPDATE reading_listening67.web_review_alert SET status='resolved' WHERE attempt_id=$1 AND status IN ('pending','sent')",[a.id]);
}

// Automatic outcomes also need a durable receipt until the correct document is read back.
function documentReceipt({attemptId,jobId},opened){
  return {attemptId,jobId,opened,claimBy:deadline(opened,2),updateBy:deadline(opened,8),
    status:'checking',revision:0,history:[],holder:null,automatic:true};
}
