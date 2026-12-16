/** Kiểm đủ audit và nhận xét; trả danh sách lỗi để AI sửa đúng ô, không tạo lời giải thay AI. */
import { isDeepStrictEqual } from 'node:util';
import { resolveSourceEvidence } from './source-evidence.js';

export const VALIDATION_VERSION = 'materials-validation-20261026-v2';
export const SOURCE_VALIDATION_VERSION = 'materials-source-references-v1';
const copy=value=>JSON.parse(JSON.stringify(value));
const text=value=>String(value??'').normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g,'').replace(/\s+/g,' ').trim();
const evidence=value=>text(value).toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const keys=(value,wanted)=>value&&typeof value==='object'&&!Array.isArray(value)&&JSON.stringify(Object.keys(value).sort())===JSON.stringify([...wanted].sort());
const resultKeys=['target_id','unit_audit','relation_status','economy_status','critical_failure','primary_issue_unit_id','proposed_error_code','why_student_wrong'];
export function validateAudit(value,targets,profile,chooseIssue,feedbackStatesProblem=value=>/(chưa|thiếu|nhầm|sai|không|quá)/iu.test(value),publicTextAllowed=()=>true,{evidenceSources}={}) {
  const issues=[],decisions={},accepted={};
  const add=(targetId,field,code,message,scope='audit')=>issues.push({targetId,field,code,message,scope});
  if(!keys(value,['schema_version','lesson_id','prompt_version','oracle_version','results']))return {issues:[{targetId:null,field:'response',code:'AI_SCHEMA_INVALID',message:'Phản hồi thiếu/thừa trường hoặc không phải JSON object.',scope:'response'}],accepted,decisions};
  for(const [field,expected] of [['schema_version',profile.ai_schema_version],['lesson_id',profile.lesson_id],['prompt_version',profile.prompt_version],['oracle_version',profile.oracle_version]])if(value[field]!==expected)add(null,field,'AI_VERSION_MISMATCH','Phản hồi không thuộc bài/phiên bản đang chấm.','identity');
  if(issues.length)return {issues,accepted,decisions};
  if(!Array.isArray(value.results))return {issues:[{targetId:null,field:'results',code:'AI_RESULTS_INVALID',message:'results phải là mảng.',scope:'response'}],accepted,decisions};
  const expectedIds=new Set(targets.map(t=>t.target_id)),byId=new Map();
  for(const result of value.results){
    if(!expectedIds.has(result?.target_id)){add(null,'target_id','AI_TARGET_UNKNOWN','Phản hồi chứa ID ô ngoài yêu cầu.','identity');continue;}
    if(byId.has(result.target_id)){byId.set(result.target_id,null);add(result.target_id,'target_id','AI_TARGET_DUPLICATE','Ô xuất hiện nhiều lần.');}else byId.set(result.target_id,result);
  }
  for(const target of targets){
    const id=target.target_id,raw=byId.get(id),oracle=profile.structured_oracles[id];
    if(!oracle)throw Object.assign(Error('GRADER_ORACLE_MISSING'),{code:'GRADER_ORACLE_MISSING'});
    if(!raw){if(!byId.has(id))add(id,'result','AI_TARGET_MISSING','Thiếu kết quả ô này.');continue;}
    if(!keys(raw,resultKeys)){add(id,'result','AI_FIELDS_INVALID','Kết quả ô thiếu/thừa trường.');continue;}
    const source=evidenceSources?.get(id);
    if(evidenceSources&&!source){add(id,'unit_audit','SOURCE_SNAPSHOT_MISSING','Thiếu câu trả lời thô của ô đang chấm.','identity');continue;}
    const resolvedSpans=new Map();
    const start=issues.length,units=[...oracle.core_units,...oracle.secondary_required_units,...oracle.optional_units];
    if(typeof raw.why_student_wrong!=='string')add(id,'why_student_wrong','AI_EXPLANATION_TYPE','Lời giải thích phải là chuỗi.','feedback');
    if(!Array.isArray(raw.unit_audit)||raw.unit_audit.length!==units.length)add(id,'unit_audit','AI_UNITS_INVALID','Phải phân tích đủ mỗi ý đúng một lần.');
    else{
      const observed=new Map(raw.unit_audit.map(u=>[u?.unit_id,u]));
      if(observed.size!==units.length)add(id,'unit_audit','AI_UNIT_DUPLICATE','Ý bị trùng.');
      for(const unit of units){
        const row=observed.get(unit.id);
        const hasSpan=keys(row,['unit_id','status','student_span']);
        const missingSpan=source&&keys(row,['unit_id','status']);
        if((!hasSpan&&!missingSpan)||!['present','absent','contradicted','uncertain'].includes(row?.status)){add(id,`unit_audit.${unit.id}`,'AI_UNIT_INVALID','Thiếu ý hoặc trạng thái không hợp lệ.');continue;}
        if(source){
          const field=`unit_audit.${unit.id}.student_span`;
          if(row.student_span===null&&['absent','uncertain'].includes(row.status))continue;
          if(row.status==='absent'&&row.student_span!==undefined){
            add(id,field,'SOURCE_REF_INVALID','Ý vắng mặt phải có dẫn chứng null.');continue;
          }
          const match=resolveSourceEvidence(source,row.student_span);
          if(match.code||!evidence(match.text))add(id,field,match.code||'SOURCE_REF_INVALID','Chọn mốc đầu và cuối có thật trong đúng ô đang chấm.');
          else resolvedSpans.set(unit.id,match.text);
          continue;
        }
        if(row.status==='absent'&&row.student_span!==null)add(id,`unit_audit.${unit.id}.student_span`,'AI_EVIDENCE_INVALID','Ý vắng mặt phải có dẫn chứng null.');
        if(row.student_span!==null&&typeof row.student_span!=='string')add(id,`unit_audit.${unit.id}.student_span`,'AI_EVIDENCE_TYPE','Dẫn chứng phải là chuỗi hoặc null.');
        if(['present','contradicted'].includes(row.status)&&(!evidence(row.student_span)||!evidence(target.student_response).includes(evidence(row.student_span))))add(id,`unit_audit.${unit.id}.student_span`,'AI_EVIDENCE_INVALID','Dẫn chứng phải là đoạn thật trong bài làm.');
        if(row.status==='uncertain'&&row.student_span!==null&&(!evidence(row.student_span)||!evidence(target.student_response).includes(evidence(row.student_span))))add(id,`unit_audit.${unit.id}.student_span`,'AI_EVIDENCE_INVALID','Dẫn chứng chưa chắc chắn cũng phải thuộc bài làm.');
      }
    }
    if(!['correct','partial','wrong','not_applicable'].includes(raw.relation_status)||(oracle.required_relation.applicable?raw.relation_status==='not_applicable':raw.relation_status!=='not_applicable'))add(id,'relation_status','AI_RELATION_INVALID','Trạng thái quan hệ không phù hợp tiêu chí.');
    if(!(oracle.economy_applicable?['adequate','too_close_to_source','uncertain']:['not_applicable']).includes(raw.economy_status))add(id,'economy_status','AI_ECONOMY_INVALID','Trạng thái độ cô đọng không phù hợp tiêu chí.');
    if(raw.critical_failure!==null&&!oracle.critical_failures.some(f=>f.id===raw.critical_failure))add(id,'critical_failure','AI_FAILURE_INVALID','Mã lỗi nghiêm trọng không có trong tiêu chí.');
    const unitIds=[...units.map(u=>u.id),oracle.required_relation.id,...oracle.critical_failures.map(f=>f.id),'economy'];
    if(raw.primary_issue_unit_id!==null&&!unitIds.includes(raw.primary_issue_unit_id))add(id,'primary_issue_unit_id','AI_ISSUE_INVALID','Ý lỗi không có trong tiêu chí.');
    if(raw.proposed_error_code!==null&&!profile.error_codes.includes(raw.proposed_error_code))add(id,'proposed_error_code','AI_ERROR_CODE_INVALID','Mã lỗi ngoài danh sách.');
    if(issues.slice(start).some(issue=>issue.scope==='audit'))continue;
    const normalized=copy(raw);normalized.unit_audit=units.map(u=>{
      const row=normalized.unit_audit.find(entry=>entry.unit_id===u.id);
      if(resolvedSpans.has(u.id))row.student_span=resolvedSpans.get(u.id);
      return row;
    });
    const decision=chooseIssue(normalized,oracle);decisions[id]=decision;accepted[id]=normalized;
    profile.checkTargetAudit?.({target,oracle,raw:normalized,decision,add});
    if(decision.verdict!=='correct'){
      const explanation=text(raw.why_student_wrong);
      if(explanation.length<18||explanation.length>520)add(id,'why_student_wrong','AI_EXPLANATION_LENGTH','Viết giải thích cụ thể dài 18–520 ký tự.','feedback');
      else if(!publicTextAllowed(explanation)||/semantic unit|proposition|verdict|error[_ -]?code|primary_issue|critical_failure|economy_status|relation_status/i.test(explanation)||(explanation.match(/→|=>|\//g)||[]).length>1)add(id,'why_student_wrong','AI_EXPLANATION_LANGUAGE','Viết tiếng Việt dễ hiểu, bỏ thuật ngữ nội bộ và chuỗi ký hiệu.','feedback');
      else if(!feedbackStatesProblem(explanation))add(id,'why_student_wrong','AI_EXPLANATION_UNSPECIFIC','Chỉ rõ bài làm đang thiếu hoặc sai điều gì; dùng cách nói Em còn thiếu…, Em chưa nêu… hoặc Em đang nhầm….','feedback');
    }
  }
  return {issues,accepted,decisions};
}

export function repairScope(issues) {
  const fields = new Set(issues.map(({field, scope}) => {
    if (field === 'next_step') return field;
    if (scope === 'feedback') return 'why_student_wrong';
    if (field === 'result' || field === 'target_id') return '*';
    return field?.split('.')[0] || '*';
  }));
  const unitIds = !fields.has('*') && !issues.some(issue => issue.field === 'unit_audit')
    ? new Set(issues.filter(issue => issue.field?.startsWith('unit_audit.')).map(issue => issue.field.split('.')[1]))
    : new Set();
  return {fields, unitIds};
}

function lockedRepairField(targetId, field) {
  return Object.assign(Error('AI_REPAIR_LOCKED_FIELD'), {
    code: 'AI_REPAIR_LOCKED_FIELD',
    details: {targetId, field},
  });
}

function mergeRepairUnits(previous, patch, unitIds, targetId) {
  if (!Array.isArray(previous) || !Array.isArray(patch)) throw Object.assign(Error('AI_REPAIR_SCHEMA_INVALID'), {code: 'AI_REPAIR_SCHEMA_INVALID'});
  const units = new Map(previous.map(unit => [unit?.unit_id, unit]));
  const seen = new Set();
  for (const unit of patch) {
    const id = unit?.unit_id;
    if (typeof id !== 'string' || seen.has(id)) {
      throw Object.assign(Error('AI_REPAIR_SCHEMA_INVALID'), {code: 'AI_REPAIR_SCHEMA_INVALID'});
    }
    seen.add(id);
    if (unitIds.has(id)) units.set(id, unit);
    else if (!units.has(id) || !isDeepStrictEqual(unit, units.get(id))) throw lockedRepairField(targetId, 'unit_audit');
  }
  return [...units.values()];
}

export function mergeRepair(value,response,issues,targets,profile) {
  if(!response||!Array.isArray(response.results))throw Object.assign(Error('AI_REPAIR_SCHEMA_INVALID'),{code:'AI_REPAIR_SCHEMA_INVALID'});
  const original=copy({schema_version:profile.ai_schema_version,lesson_id:profile.lesson_id,prompt_version:profile.prompt_version,oracle_version:profile.oracle_version,results:Array.isArray(value?.results)?value.results:[]});
  const byTarget = new Map();
  for (const issue of issues) if (issue.targetId) {
    const scoped = byTarget.get(issue.targetId) || [];
    scoped.push(issue);
    byTarget.set(issue.targetId, scoped);
  }
  const allowed = new Map([...byTarget].map(([id, scoped]) => [id, repairScope(scoped)]));
  if (!allowed.size) for (const target of targets) {
    allowed.set(target.target_id, {fields: new Set(['*']), unitIds: new Set()});
  }
  const expectedIds=new Set(targets.map(t=>t.target_id));
  const seen=new Set(),byId=new Map((original.results||[]).filter(r=>r&&typeof r==='object'&&expectedIds.has(r.target_id)).map(r=>[r.target_id,r]));
  for(const row of response.results){
    if(!allowed.has(row?.target_id)||seen.has(row.target_id))throw Object.assign(Error('AI_REPAIR_TARGET_MISMATCH'),{code:'AI_REPAIR_TARGET_MISMATCH'});
    seen.add(row.target_id);
    const previous = byId.get(row.target_id);
    const {fields, unitIds} = allowed.get(row.target_id);
    if (fields.size === 1 && fields.has('why_student_wrong') && !keys(row, ['target_id', 'why_student_wrong'])) {
      throw lockedRepairField(row.target_id, 'why_student_wrong');
    }
    if (fields.has('*') || !previous) {
      byId.set(row.target_id, row);
      continue;
    }
    const updated = {...previous};
    for (const [field, patchValue] of Object.entries(row)) {
      if (field === 'target_id') continue;
      if (!fields.has(field)) {
        if (!isDeepStrictEqual(patchValue, previous[field])) throw lockedRepairField(row.target_id, 'audit');
        continue;
      }
      updated[field] = field === 'unit_audit' && unitIds.size
        ? mergeRepairUnits(previous.unit_audit, patchValue, unitIds, row.target_id)
        : patchValue;
    }
    byId.set(row.target_id, updated);
  }
  // Thiếu phần bổ sung vẫn để validator báo thiếu; không lấy phần tử đầu hoặc đoán ID.
  original.results=targets.map(t=>byId.get(t.target_id)).filter(Boolean);return original;
}
