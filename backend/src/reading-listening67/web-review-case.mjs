import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

function requireCase(condition,code){
  if(!condition)throw Object.assign(Error(code),{code,status:code==='REVIEW_DENIED'?403:409});
}
const digest=value=>createHash('sha256').update(JSON.stringify(value,(_k,v)=>
  v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
const hour=3600000,day=24*hour,offset=7*hour;
export function deadline(start,hours){
  requireCase(Number.isSafeInteger(start)&&[2,8].includes(hours),'INVALID_REVIEW_TIME');
  let left=hours*hour;
  for(let date=Math.floor((start+offset)/day)*day; ;date+=day){
    const weekday=new Date(date).getUTCDay();
    if(weekday===0||weekday===6)continue;
    for(const [open,close] of [[8,12],[13,17]]){
      const begin=Math.max(start,date+open*hour-offset);
      const available=Math.max(0,date+close*hour-offset-begin);
      if(available>=left)return begin+left;
      left-=available;
    }
  }
}
export const reviewDigest=state=>digest([state.version,state.inputFingerprint,state.aiValue??state.value,state.nextSteps??{}]);
export function reviewFields(state) {
  const fields=[];
  for(const issue of state.issues??[]){
    if(!issue.targetId || issue.code!=='AI_CONTENT_REJECTED' || state.approved?.[issue.targetId]) return [];
    for(const field of issue.fields??[issue.field]){
      if(state.version==='sc3-confirm-v1'){
        if(!/^l6\.sc\.[ab]\.level[12]$/.test(issue.targetId)||!['verdict','good','issue','ask'].includes(field))return [];
        fields.push({id:issue.targetId,field});
        continue;
      }
      if(!['unit_audit','relation_status','economy_status','critical_failure','why_student_wrong','next_step',
        'feedback','error_code','verdict'].includes(field))return [];
      if(state.aiValue&&['feedback','error_code','verdict'].includes(field))return [];
      if(!state.aiValue&&!['feedback','next_step','error_code','verdict'].includes(field))return [];
      const unitIds=field==='unit_audit'?state.openUnits?.[issue.targetId]:undefined;
      if(field==='unit_audit'&&!unitIds?.length)return [];
      fields.push({id:issue.targetId,field,...(unitIds?{unitIds}:{})});
    }
  }
  return fields;
}
export function openCase(state,attemptId,jobId,now,reason,previous){
  requireCase(!previous || (previous.attemptId===attemptId && previous.jobId===jobId && previous.status!=='closed'),'CASE_MISMATCH');
  const opened=previous?.opened??now;
  const current=previous??{attemptId,jobId,opened,claimBy:deadline(opened,2),updateBy:deadline(opened,8),
    revision:0,history:[],holder:null};
  const fields=reason==='AI_VALIDATION_NEEDS_REVIEW'?reviewFields(state):[];
  const status=fields.length?(current.holder?'claimed':'waiting'):'technical';
  return {...current,reason,status,fields,source:reviewDigest(state),revision:current.revision+1,
    history:[...current.history,{kind:'hold',at:now,reason,source:reviewDigest(state)}]};
}
function editFields(state,fields,patches){
  requireCase(Array.isArray(patches)&&patches.length===fields.length,'SCOPE_MISMATCH');
  const rows=(state.aiValue??state.value).results;
  for(const {id,field,unitIds} of fields){
    const row=rows.find(r=>r.target_id===id);
    const edits=patches.filter(p=>p.id===id&&p.field===field);
    requireCase(row&&edits.length===1&&Object.keys(edits[0]).sort().join()==='field,id,value','LOCKED_FIELD');
    const {value}=edits[0];
    if(unitIds){
      requireCase(Array.isArray(value)&&value.length===unitIds.length,'UNIT_SCOPE');
      for(const key of unitIds){
        const replacements=value.filter(v=>v?.unit_id===key);
        const at=row.unit_audit.findIndex(v=>v.unit_id===key);
        requireCase(at>=0&&replacements.length===1,'LOCKED_UNIT');
        row.unit_audit[at]=structuredClone(replacements[0]);
      }
    } else if(field==='next_step'&&state.aiValue){
      (state.nextSteps??={})[id]=value;
    } else {
      requireCase(Object.hasOwn(row,field),'LOCKED_FIELD');
      row[field]=structuredClone(value);
    }
  }
}
export function actOnCase(current,state,budget,actor,action,now){
  requireCase(actor?.authorized===true && actor.subject && actor.attemptId===current.attemptId,'REVIEW_DENIED');
  requireCase(action.revision===current.revision && current.source===reviewDigest(state),'STALE_REVIEW');
  requireCase(typeof action.id==='string' && /^[a-f0-9-]{36}$/.test(action.id) &&
    !current.history.some(h=>h.id===action.id),'CHECK_RECEIPT');
  const next=structuredClone(current),candidate=structuredClone(state);
  const event={kind:action.kind,id:action.id,subject:actor.subject,at:now,source:current.source};
  if(action.kind==='claim'){
    requireCase(!current.holder && current.status==='waiting','CASE_TAKEN');
    next.holder=actor.subject;
    next.claimed=now;
    next.status='claimed';
  } else {
    requireCase(current.holder===actor.subject && current.status==='claimed','REVIEW_DENIED');
    if(action.kind==='release'){
      next.holder=null;
      next.status='waiting';
      delete next.draft;
    } else if(['draft','missing'].includes(action.kind)){
      if(action.kind==='missing'){
        requireCase(typeof action.reason==='string' && action.reason.trim().length>=12 && action.reason.length<=1200,'REVIEW_REASON');
        event.reason=action.reason.trim();
        next.reason='MISSING_EVIDENCE';
      }
      requireCase(JSON.stringify(action.draft??null).length<50000,'DRAFT_LIMIT');
      next.draft={owner:actor.subject,data:action.draft};
    } else {
      requireCase(['submit','final'].includes(action.kind) && current.fields.length &&
        isDeepStrictEqual(reviewFields(state),current.fields),'SCOPE_MISMATCH');
      requireCase(typeof action.reason==='string'&&action.reason.trim().length>=12&&action.reason.length<=1200 &&
        typeof action.evidence==='string'&&action.evidence.trim().length>=2&&action.evidence.length<=1200,'REVIEW_REASON');
      const checks=budget.slots.filter(x=>x.part==='human');
      const final=action.kind==='final';
      requireCase(final ? checks.length===2 && actor.final===true : checks.length<2,'REVIEW_LIMIT');
      editFields(candidate,current.fields,action.patches);
      const revision=reviewDigest(candidate);
      requireCase(final || (revision!==current.source && !checks.some(c=>c.revisionHash===revision)),'NO_NEW_EVIDENCE');
      Object.assign(event,{reason:action.reason.trim(),evidence:action.evidence.trim(),revision,patches:action.patches});
      candidate.humanRevision=revision;
      candidate.phase='validate';
      candidate.issues=[];
      delete candidate.comparison;
      delete candidate.comparisonReview;
      delete candidate.reviewedHash;
      delete candidate.lastRepairError;
      delete candidate.humanFinal;
      if(final)candidate.humanFinal={revision,subject:actor.subject,actionId:action.id};
      next.status='checking';
      delete next.draft;
    }
  }
  next.revision++;
  next.history.push(event);
  return {next,candidate};
}
