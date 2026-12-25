import {code,version,review,topics,lesson,ids,pins,inspectWeb,score,fail} from './lesson.mjs';
const semantic=id=>/^l6\.sc\.[ab]\.level[12]$/.test(id);
const canonical=v=>v.trim().replace(/\s+/g,' ').toLowerCase();
const secret=new RegExp('\\b('+Object.values(review.answers).map(a=>a[0]).join('|')+')\\b','gi');
export const mask=s=>s?.replace(secret,'______');
const dependencies=(r,f)=>{
 const k=r.id.split('.')[2],prefix='l6.sc.'+k;
 const a=[canonical(f[r.id])];
 if(k==='q21'&&r.id.endsWith('supporter_evidence'))a.push(review.norm(f[prefix+'.supporter']));
 return JSON.stringify(a);
};
export async function grade(f,prior={},judge){
 const feedback={},changed=[];
 for(const k of topics){
  for(const row of review.assess(k,f)){
   const id=row.id,old=prior[id],key=dependencies(row,f);
   if(id.endsWith('_evidence'))row.source='rules';
   if(old?.key===key&&(!id.endsWith('_evidence')||old.source==='rules')){feedback[id]={...old,value:row.value};continue}
   if(semantic(id)){
    changed.push(id);
    if(judge){
     Object.assign(row,await judge({row:{...row},k,lesson}));
    }
   }
   const miss=row.kind!=='correct'&&!row.guide;
   const streak=miss?(old?.streak||0)+(old&&canonical(old.value)===canonical(row.value)?0:1):0;
   feedback[id]={...row,key,streak};
  }
 }
 return {feedback,changed};
}
export function cardsFor(result){
 if(!result)return null;
 return topics.map(k=>{
  const prefix='l6.sc.'+(isNaN(+k)?k.toLowerCase():'q'+k)+'.';
  const rows=review.assess(k,{}).map(({id})=>{
   if(!id.startsWith(prefix))throw Error('SC_CARD');
   const {name,kind,value,hint,guide,streak,sample}=result.feedback[id];
   const reveal=streak>=2;
   const row={id,name,kind,value,hint:mask(hint),guide,reveal};
   const coaching=result.feedback[id].coaching;
   if(semantic(id)&&coaching){
    row.coaching={};
    for(const key of ['good','issue','read','ask']){
     if(typeof coaching[key]==='string'&&coaching[key])row.coaching[key]=mask(coaching[key]);
    }
   }
   if(kind==='reference')row.sample=sample;
   else if(reveal)row.sample=id.endsWith('.answer')?sample:mask(sample);
   return row;
  });
  return {k,rows,answer:rows.find(r=>r.id.endsWith('.answer')),errors:rows.filter(r=>!r.guide&&r.kind!=='correct')};
 });
}
// Preserve the last submitted evaluation, never an unsent draft. No legacy predictions are graded.
export function importPrior(history){
 const feedback={};
 for(const row of history?.at(-1)?.cards?.flatMap(c=>c.rows)||[]){
  if(!ids.includes(row.id)||row.guide||row.kind==='blank')continue;
  const key=dependencies(row,history.at(-1).fields);
  const sample=review.assess(row.id.split('.')[2].replace('q','').toUpperCase(),history.at(-1).fields).find(r=>r.id===row.id)?.sample;
  feedback[row.id]={...row,key,sample,streak:row.kind==='correct'?0:row.reveal?2:1};
 }
 return feedback;
}
export function createGrader({db,reading67AnswerFingerprint,judge,previousFor,reviewOnly=false}){
 return {pins,profile:{expected_target_ids:ids},inspectWeb,
  prepareWeb(answers,operationId){
   return {answers,operationId,sourceDigest:reading67AnswerFingerprint(inspectWeb(answers).parsed)};
  },
  async finish({answers,operationId,sourceDigest},{leaseToken}={}){
   const previous=await db.query(
    'SELECT r.data FROM reading_listening67.web_job j JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id '+
    'JOIN reading_listening67.web_attempt b ON (b.owner_id,b.course_id,b.assignment_code,b.content_version,b.run_no,b.grader_hash)=(a.owner_id,a.course_id,a.assignment_code,a.content_version,a.run_no,a.grader_hash) '+
    'JOIN reading_listening67.web_result r ON r.attempt_id=b.id WHERE j.id=$1 AND b.created_at<a.created_at ORDER BY b.created_at DESC LIMIT 1',[operationId]);
   let prior=previous.rows[0]?.data?.feedback;
   if(!prior&&!judge&&previousFor){
    const subject=(await db.query('SELECT a.owner_id AS "ownerId",a.course_id AS "courseId" FROM reading_listening67.web_job j JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id WHERE j.id=$1',[operationId])).rows[0];
    prior=importPrior(previousFor(subject)?.history);
   }
   async function assess(input){
    const {id,value}=input.row;
    // Reuse only this learner's identical submission under the same grader and run.
    // Do not copy streaks, sample visibility or any unconfirmed result.
    if(!reviewOnly&&prior&&semantic(id)){
     const {rows}=await db.query(
      "SELECT r.data->'feedback'->($2::text) AS cell FROM reading_listening67.web_job j "+
      "JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id "+
      "JOIN reading_listening67.web_attempt b ON (b.owner_id,b.course_id,b.assignment_code,b.content_version,b.run_no,b.grader_hash)=(a.owner_id,a.course_id,a.assignment_code,a.content_version,a.run_no,a.grader_hash) "+
      "JOIN reading_listening67.web_result r ON r.attempt_id=b.id WHERE j.id=$1 AND b.created_at<a.created_at "+
      "AND b.snapshot->'answers'->>($2::text)=$3 AND r.data->'feedback'->($2::text)->>'source'='ai' "+
      "ORDER BY b.created_at DESC LIMIT 1",[operationId,id,value]);
     const old=rows[0]?.cell;
     if(old?.value===value&&old.id===id&&['correct','partial','incorrect'].includes(old.kind)){
      return {kind:old.kind,hint:old.hint,coaching:old.coaching,source:'ai',reused:true};
     }
    }
    return judge(input,operationId,leaseToken);
   }
   const {feedback,changed}=await grade(answers,prior,judge?assess:null);
   const target_results=ids.map(target_id=>({target_id,verdict:['reference','pending'].includes(feedback[target_id].kind)?'ungraded':feedback[target_id].kind}));
   return {pins,context:{operationId,sourceDigest},feedback,changed,mode:reviewOnly?'review':judge?'ai':'rules',
    grading:{target_results,summary:{correct:score(answers),total:4}}};
  }
 };
}
export async function beforeSubmit(tx,scope){
 const args=[scope.ownerId,scope.courseId,code,version];
 const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
 const {validateSubmit}=await import('./lesson.mjs');
 const draft=(await tx.query('SELECT body,revision FROM reading_listening67.web_draft WHERE '+where,args)).rows[0];
 validateSubmit(draft.body);
 const last=(await tx.query('SELECT a.snapshot,a.draft_revision,j.status FROM reading_listening67.web_attempt a JOIN reading_listening67.web_job j ON a.id=j.attempt_id WHERE '+where+' ORDER BY a.created_at DESC LIMIT 1',args)).rows[0];
 if(!last||last.draft_revision===draft.revision)return;
 if(['processing','queued'].includes(last.status))fail('WAITING',409);
 if(last.status==='done'&&ids.every(id=>canonical(draft.body.answers[id])===canonical(last.snapshot.answers[id])))fail('NO_CHANGE',409);
}