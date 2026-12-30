import {indexSourceEvidence,resolveSourceEvidence} from './source-evidence.js';

function requireText(valid){
 if(!valid)throw Object.assign(Error('REVIEW_QUOTE'),{status:409,code:'REVIEW_QUOTE'});
}
export function reviewerEvidence(state,prepared,grader){
 const usesCodes=!!grader.sourceValidationVersion && state.version===grader.sourceValidationVersion;
 function source(id){
   requireText(state.sourceDigest && state.sourceDigest===prepared.rawSourceDigest);
   return indexSourceEvidence({operationId:prepared.operationId,sourceVersion:state.sourceDigest,targetId:id,text:prepared.rawAnswers[id]});
 }
 function show(id,unit){
   if(!usesCodes||unit.student_span==null)return unit;
   const resolved=resolveSourceEvidence(source(id),unit.student_span);
   requireText(typeof resolved.text==='string');
   return {...unit,student_span:resolved.text};
 }
 function read(id,unit){
   if(!usesCodes||unit.student_span==null)return unit;
   const index=source(id),quote=unit.student_span;
   requireText(typeof quote==='string'&&quote.length>0);
   const at=index.text.indexOf(quote);
   requireText(at>=0&&index.text.indexOf(quote,at+1)===-1);
   const first=index.marks.findIndex(m=>m.start===at)+1;
   const last=index.marks.findIndex(m=>m.end===at+quote.length)+1;
   const ref=index.scope+':'+first+'-'+last;
   requireText(resolveSourceEvidence(index,ref).text===quote);
   return {...unit,student_span:ref};
 }
 return {
   show,
   target:t=>usesCodes?{...t,student_response:source(t.target_id).text}:t,
   action:a=>!usesCodes||!['final','submit'].includes(a?.kind)||!Array.isArray(a.patches)?a:
    {...a,patches:a.patches.map(p=>p.field==='unit_audit'&&Array.isArray(p.value)?
      {...p,value:p.value.map(unit=>read(p.id,unit))}:p)}
 };
}
