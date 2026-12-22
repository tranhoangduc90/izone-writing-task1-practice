import {createHash} from 'node:crypto';
import {SUBJECT_POLICY} from './subject-choices-share.mjs';
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const fields=['sheet','overview','body1','body2'];
export const steps=['overview','outline','vocabulary'];
export const basis=(s,section)=>hash([SUBJECT_POLICY,s.received?.id,section,...fields.slice(0,section==='overview'?2:4).map(k=>s.responses[k])]);
export function applySubjectOutcome(s,p,outcome){
  if(p.stage==='share'||!steps.includes(p.stage)){
    if(outcome.status==='accepted'){
      s.received={id:p.id,version:s.version,url:p.url,evidence:outcome.evidence};
    }
    return outcome;
  }
  if(p.basis!==basis(s,p.stage))return {status:'superseded',message:'Em đã sửa bài. Hãy kiểm tra bản mới.'};
  if(outcome.check){
    const {check}=outcome;
    s.checks[p.stage]={...check,basis:p.basis};
    s.history.push({section:p.stage,version:s.version,passed:check.passed,message:check.message,issue:check.issue});
    s.history=s.history.slice(-60);
    return {status:check.passed?'accepted':'rejected',message:check.message};
  }
  return outcome;
}
