import {Q51_GUIDED_SUFFIX} from './writing-practice01-guided-check.mjs';
import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const iso=ms=>new Date(ms).toISOString();
const terminal=status=>['completed','failed','superseded'].includes(status);
// SQL tính tháng lịch trong UTC, không lấy 60 ngày hoặc phụ thuộc timezone của connection.
const expiry="((($1::timestamptz AT TIME ZONE 'UTC') + interval '2 months') AT TIME ZONE 'UTC')";
const saveId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fieldName=/^[A-Za-z][A-Za-z0-9_]{0,49}$/;

// Nhận trạng thái trước/sau transaction; chỉ ghi sự kiện chuyển trạng thái có ích.
// Lỗi SQL làm toàn bộ thay đổi rollback; không ACK giả. Không ghi token hay leaseToken.
export async function auditChange(tx,before,after,now,saveRequestId){
  async function event(key,kind,job=null,details={}){
    await tx.query(`INSERT INTO handout67.activity_event(event_key,session_ref,class_ref,student_ref,job_ref,attempt_index,section,idea_index,kind,event_at,expires_at,details)
      VALUES($2,$3,$4,$5,$6,$7,$8,$9,$10,$1::timestamptz,CASE WHEN $6::uuid IS NULL THEN ${expiry} ELSE NULL END,$11::jsonb)
      ON CONFLICT(event_key) DO NOTHING`,[iso(now),key,after.ref,after.classRef,after.studentRef,job?.jobRef??null,job?.tries||null,job?.section??null,job?.ideaIndex??null,kind,JSON.stringify(details)]);
  }
  const recovery=after.q51ApprovalRecovery;
  if(recovery&&recovery.jobRef!==before?.q51ApprovalRecovery?.jobRef)
    await event(`${after.ref}:q51-recovery:${recovery.jobRef}`,'q51_peer_approval_recovered',null,recovery);
  if(!before)await event(`${after.ref}:open`,'session_opened');
  if(after.lesson5IdeaSource&&!before?.lesson5IdeaSource)
    await event(`${after.ref}:lesson5-homework`,'lesson5_homework_ideas_applied',null,{...after.lesson5IdeaSource,targetVersion:after.version});
  if(after.fashionIdeaSource&&!before?.fashionIdeaSource){
    const {requestId,sourceVersion,fields}=after.fashionIdeaSource;
    await event(`${after.ref}:lesson9-homework`,'lesson9_homework_ideas_applied',null,{requestId,sourceVersion,fields,targetVersion:after.version});
  }
  if(after.lesson7IdeaSource&&!before?.lesson7IdeaSource){
    const {requestId,sourceVersion,fields}=after.lesson7IdeaSource;
    await event(`${after.ref}:lesson7-homework`,'lesson7_homework_ideas_applied',null,{requestId,sourceVersion,fields,targetVersion:after.version});
  }
  const practice=after.practice;
  if(practice&&(practice.id!==before?.practice?.id||practice.status!==before.practice.status)){
    await event(`${practice.id}:${practice.status}:${practice.startedAt||practice.queuedAt}`,'share_'+practice.status,null,{
      practiceId:practice.id,policy:practice.policy,requestId:practice.requestId,
      durationMs:practice.finishedAt===undefined?null:practice.finishedAt-practice.queuedAt,
      stage:practice.stage??null,error:practice.errorCode??null,
      ...(practice.recognizerVersion ? { recognizerVersion:practice.recognizerVersion } : {}),
      ...(practice.readDetail ? { readDetail:practice.readDetail } : {}),
    });
  }
  if(before&&JSON.stringify(before.responses)!==JSON.stringify(after.responses)){
    const fields=Object.keys(after.responses).filter(k=>before.responses[k]!==after.responses[k]);
    const operations=Object.entries(after.operations||{}).filter(([key])=>!before.operations?.[key]);
    const edited=operations.some(([,operation])=>operation.action==='edit');
    if(operations.some(([,operation])=>operation.action==='swapBodies'))await event(`${after.ref}:swap:${after.version}`,'outline_bodies_swapped',null,{version:after.version,activity:after.activity});
    const saveEvidence=saveRequestId===undefined?{}:{saveEvidence:{version:1,operationId:saveId.test(saveRequestId)?saveRequestId:null,
      fieldLengths:Object.fromEntries(fields.map(field=>[field,{before:(before.responses[field]||'').length,after:after.responses[field].length}]))}};
    await event(`${after.ref}:save:${after.version}`,edited?'content_edited':'responses_saved',null,{version:after.version,fields,...saveEvidence,...(edited?{before:Object.fromEntries(fields.map(k=>[k,before.responses[k]])),after:Object.fromEntries(fields.map(k=>[k,after.responses[k]]))}:{})});
  }
  for(const [section,step] of Object.entries(after.steps))if(step.approval?.source==='student_attested_teacher_permission'&&JSON.stringify(step.approval)!==JSON.stringify(before?.steps[section]?.approval))await event(`${after.ref}:attest:${section}`,'student_attested_teacher_permission',null,{section,approval:step.approval,responses:after.responses});
  if(before&&!before.idea2Open&&after.idea2Open)await event(`${after.ref}:idea2`,'idea2_opened');
  if(before&&after.bodyProgress)for(const body of [1,2]){
    const section='body'+body+'_depth',base=after.ref+':'+body+':'+after.version;
    if(after.bodyProgress[body]?.idea2Open&&!before.bodyProgress?.[body]?.idea2Open)
      await event(base+':idea2','idea2_opened',null,{body,version:after.version,
        automatic:before.steps['body'+body+'_si1']?.status!=='passed'});
    if(before.steps[section]?.status==='passed'&&after.steps[section]?.status!=='passed')
      await event(base+':depth-reset','one_idea_revoked',null,{body,version:after.version,
        reason:Object.entries(after.operations||{}).some(([key,op])=>!before.operations?.[key]&&op.action==='useTwo')?'use_two':'edited'});
  }
  const oldComments=new Set((before?.teacherComments||[]).map(c=>c.ref));
  for(const c of after.teacherComments||[])if(!oldComments.has(c.ref))await event(`${after.ref}:teacher:${c.ref}`,'teacher_comment',null,{section:c.section,commentRef:c.ref,authorName:c.authorName});
  const oldThreads=new Map((before?.commentThreads||[]).map(t=>[t.ref,t]));
  for(const thread of after.commentThreads||[]){
    const old=oldThreads.get(thread.ref),messages=new Set((old?.messages||[]).map(m=>m.ref));
    for(const message of thread.messages)if(!messages.has(message.ref))await event(`${after.ref}:message:${message.ref}`,'comment_'+message.role,null,{threadRef:thread.ref,field:thread.field,quote:thread.anchor.quote,message:{body:message.body,role:message.role,authorName:message.authorName,createdAt:message.createdAt}});
    if(old&&old.status!==thread.status)await event(`${after.ref}:thread:${thread.ref}:${after.commentVersion}`,'comment_status_changed',null,{threadRef:thread.ref,status:thread.status,authorName:thread.statusChangedBy});
  }
  const oldJobs=new Map((before?.jobs||[]).map(j=>[j.jobRef,j]));
  for(const job of after.jobs){
    const old=oldJobs.get(job.jobRef);
    const input=job.snapshot?job:old;
    if((!old||old.status!==job.status||old.tries!==job.tries)&&input?.snapshot){
      await tx.query(`INSERT INTO handout67.grading_input(job_ref,session_ref,class_ref,student_ref,section,idea_index,kind,snapshot_hash,snapshot,prompt,prompt_version,operation_key,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13::timestamptz) ON CONFLICT(job_ref) DO NOTHING`,[job.jobRef,after.ref,after.classRef,after.studentRef,job.section,job.ideaIndex,job.kind,job.snapshotHash,JSON.stringify(input.snapshot),input.prompt??null,job.promptVersion,job.operationKey,iso(job.createdAt)]);
    }
    if(!old){
      await event(`${job.jobRef}:queued`,'check_queued',job,{kind:job.kind,snapshotHash:job.snapshotHash});
    }
    if(job.tries>0&&job.tries!==(old?.tries||0)){
      if(old?.status==='leased'&&old.tries>0)await tx.query("UPDATE handout67.grading_attempt SET status='timed_out',error_code='ATTEMPT_TIMEOUT',finished_at=$3::timestamptz WHERE job_ref=$1 AND attempt_index=$2",[job.jobRef,old.tries,iso(now)]);
      const attempt=job.attempts?.find(a=>a.number===job.tries);
      if(!attempt)throw new Error('ATTEMPT_IDENTITY_MISSING');
      await tx.query(`INSERT INTO handout67.grading_attempt(job_ref,attempt_index,attempt_ref,started_at,status)
        VALUES($1,$2,$3,$4::timestamptz,'processing') ON CONFLICT(job_ref,attempt_index) DO NOTHING`,[job.jobRef,job.tries,attempt.ref,iso(now)]);
      await event(`${job.jobRef}:claim:${job.tries}`,'processing_started',job,{attemptRef:attempt.ref});
    }
    if(old?.status!==job.status&&old){
      const details={error:job.error??null};
      if(/^body[12]_depth$/.test(job.section)){
        details.body=job.bodyIndex;
        details.elapsedMs=Math.max(0,now-job.createdAt);
        if(job.supersededReason)details.reason=job.supersededReason;
      }
      if(job.promptVersion?.endsWith(Q51_GUIDED_SUFFIX)||/^body[12]_depth$/.test(job.section)){
        details.promptVersion=job.promptVersion;
        details.elapsedMs=Math.max(0,now-job.createdAt);
        const result=job.section?after.steps[job.section]?.history?.at(-1):null;
        if(job.status==='completed'&&result?.jobRef===job.jobRef){
          details.resultStatus=result.status;
          if(result.reasonCode)details.reasonCode=result.reasonCode;
          if(result.focusField)details.focusField=result.focusField;
        }
      }
      await event(`${job.jobRef}:state:${job.tries}:${job.status}`,'job_'+job.status,job,details);
      if(job.status!=='leased'&&job.tries>0)await tx.query('UPDATE handout67.grading_attempt SET status=$3,error_code=$4,finished_at=$5::timestamptz WHERE job_ref=$1 AND attempt_index=$2',[job.jobRef,job.tries,job.status,job.error??null,iso(now)]);
    }
    if(terminal(job.status)&&!terminal(old?.status)){
      const until=await tx.query(`SELECT ${expiry} AS expires_at`,[iso(now)]);
      const expires=until.rows[0].expires_at;
      await tx.query('UPDATE handout67.grading_input SET expires_at=$2 WHERE job_ref=$1',[job.jobRef,expires]);
      await tx.query('UPDATE handout67.grading_attempt SET expires_at=$2 WHERE job_ref=$1',[job.jobRef,expires]);
      await tx.query('UPDATE handout67.activity_event SET expires_at=$2 WHERE job_ref=$1',[job.jobRef,expires]);
    }
  }
}

// Nhận phản hồi AI đã xác thực attempt; lưu nguyên dạng trước bước parse/validate.
// Replay nguyên phản hồi giữ một bản; phản hồi khác cùng attempt bị chặn, không ghi đè evidence.
export function createAudit(db){
  return {
    async reportSaveDisplay(ref,input,now){
      const {operationId,version,field,build}=input??{};
      if(typeof operationId!=='string'||!saveId.test(operationId)||!Number.isSafeInteger(version)||version<1||
        typeof field!=='string'||!fieldName.test(field)||typeof build!=='string'||!/^\d{8}-save-log-v\d{1,3}$/.test(build))
        throw Object.assign(new Error('SAVE_DISPLAY_REPORT_INVALID'),{status:400});
      const result=await db.query(`INSERT INTO handout67.activity_event(event_key,session_ref,class_ref,student_ref,kind,event_at,expires_at,details)
        SELECT $1,session_ref,class_ref,student_ref,'save_display_empty',$2::timestamptz,expires_at,$3::jsonb
        FROM handout67.activity_event WHERE event_key=$4 AND session_ref=$5 AND kind='responses_saved'
          AND expires_at>$2::timestamptz AND details->'saveEvidence'->>'operationId'=$6
          AND (details->'saveEvidence'->'fieldLengths'->$7::text->>'after')::int>0
        ON CONFLICT(event_key) DO NOTHING RETURNING event_key`,[`${ref}:save-display:${version}:${field}`,iso(now),
        JSON.stringify({schemaVersion:1,operationId,version,field,build}),`${ref}:save:${version}`,ref,operationId,field]);
      return {recorded:result.rows.length===1};
    },
    async capture(job,attempt,body,now){
      if(typeof body.outputText!=='string'||Buffer.byteLength(body.outputText)>262144)throw Object.assign(new Error('AI_RESPONSE_TOO_LARGE'),{status:413});
      const digest=hash(body.outputText);
      return db.transaction(async tx=>{
        const current=await tx.query('SELECT response_hash FROM handout67.grading_attempt WHERE job_ref=$1 AND attempt_index=$2 FOR UPDATE',[job.jobRef,attempt.number]);
        if(!current.rows.length)throw Object.assign(new Error('ATTEMPT_NOT_FOUND'),{status:404});
        if(current.rows[0].response_hash&&current.rows[0].response_hash!==digest)throw Object.assign(new Error('AI_RESPONSE_CONFLICT'),{status:409});
        if(current.rows[0].response_hash)return {responseHash:digest,replayed:true};
        // Phản hồi đến sau khi cho qua/Edit vẫn giữ đủ hai tháng từ lúc nhận cuối.
        if(terminal(job.status)){
          const until=await tx.query(`SELECT ${expiry} AS expires_at`,[iso(now)]);
          for(const table of ['grading_input','grading_attempt','activity_event'])await tx.query(`UPDATE handout67.${table} SET expires_at=GREATEST(expires_at,$2::timestamptz) WHERE job_ref=$1`,[job.jobRef,until.rows[0].expires_at]);
        }
        await tx.query(`UPDATE handout67.grading_attempt SET response_text=$3,response_body=$4::jsonb,response_hash=$5,
          model=$6,http_status=$7,execution_ref=$8,provider_ref=$9,
          status=CASE WHEN status='processing' THEN 'response_received' ELSE status END,
          error_code=COALESCE(error_code,$10)
          WHERE job_ref=$1 AND attempt_index=$2`,[job.jobRef,attempt.number,body.outputText,body.responseBody===undefined?null:JSON.stringify(body.responseBody),digest,typeof body.model==='string'?body.model.slice(0,200):null,Number.isInteger(body.httpStatus)?body.httpStatus:null,typeof body.executionRef==='string'?body.executionRef.slice(0,128):null,typeof body.providerRef==='string'?body.providerRef.slice(0,128):null,body.transportError??null]);
        await tx.query(`INSERT INTO handout67.activity_event(event_key,session_ref,class_ref,student_ref,job_ref,attempt_index,section,idea_index,kind,event_at,expires_at,details)
          SELECT $1,session_ref,class_ref,student_ref,job_ref,$2,section,idea_index,'ai_response_received',$3::timestamptz,expires_at,$4::jsonb FROM handout67.grading_input WHERE job_ref=$5
          ON CONFLICT(event_key) DO NOTHING`,[`${job.jobRef}:response:${attempt.number}`,attempt.number,iso(now),JSON.stringify({responseHash:digest,receivedBytes:Buffer.byteLength(body.outputText)}),job.jobRef]);
        return {responseHash:digest,replayed:false};
      });
    },
    async response(jobRef,attemptRef){
      const found=await db.query('SELECT response_text,response_body,model,http_status,execution_ref,provider_ref,error_code FROM handout67.grading_attempt WHERE job_ref=$1 AND attempt_ref=$2 AND response_hash IS NOT NULL',[jobRef,attemptRef]);
      const r=found.rows[0];
      return r?{outputText:r.response_text,responseBody:r.response_body,model:r.model,httpStatus:r.http_status,executionRef:r.execution_ref,providerRef:r.provider_ref,transportError:r.error_code}:null;
    },
    async read(sessionRef,{limit=100,before=null,jobRef=null}={}){
      if(!Number.isInteger(limit)||limit<1||limit>100)throw Object.assign(new Error('LOG_QUERY_INVALID'),{status:400});
      let cursor=null;
      if(before){
        try{cursor=JSON.parse(Buffer.from(before,'base64url').toString('utf8'));}catch{throw Object.assign(new Error('LOG_QUERY_INVALID'),{status:400});}
        if(!Array.isArray(cursor)||cursor.length!==2||typeof cursor[0]!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(cursor[0])||!Number.isFinite(Date.parse(cursor[0]))||typeof cursor[1]!=='string')throw Object.assign(new Error('LOG_QUERY_INVALID'),{status:400});
      }
      if(jobRef&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobRef))throw Object.assign(new Error('LOG_QUERY_INVALID'),{status:400});
      const events=await db.query(`SELECT event_key,kind,event_at,expires_at,job_ref,attempt_index,section,idea_index,details
        FROM handout67.activity_event WHERE session_ref=$1 AND ($2::timestamptz IS NULL OR (event_at,event_key)<($2::timestamptz,$3::text))
        ORDER BY event_at DESC,event_key DESC LIMIT $4`,[sessionRef,cursor?.[0]??null,cursor?.[1]??null,limit+1]);
      const page=events.rows.slice(0,limit),last=page.at(-1);
      const nextCursor=events.rows.length>limit?Buffer.from(JSON.stringify([last.event_at.toISOString(),last.event_key])).toString('base64url'):null;
      let detail=null;
      if(jobRef){
        const input=await db.query(`SELECT job_ref,section,idea_index,kind,snapshot_hash,snapshot,prompt_version,operation_key,created_at,expires_at
          FROM handout67.grading_input WHERE session_ref=$1 AND job_ref=$2`,[sessionRef,jobRef]);
        const attempts=await db.query(`SELECT a.* FROM handout67.grading_attempt a JOIN handout67.grading_input i ON i.job_ref=a.job_ref
          WHERE i.session_ref=$1 AND i.job_ref=$2 ORDER BY a.attempt_index`,[sessionRef,jobRef]);
        if(input.rows.length)detail={input:input.rows[0],attempts:attempts.rows};
      }
      return {events:page,nextCursor,detail};
    },
    async cleanup(now,limit=100){const r=await db.query('SELECT handout67.cleanup_activity_log($1::timestamptz,$2) AS removed',[iso(now),limit]);return r.rows[0].removed;}
  };
}
