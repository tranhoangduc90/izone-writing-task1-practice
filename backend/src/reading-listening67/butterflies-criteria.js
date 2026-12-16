/** Reading Homework 67. Only the signed Butterflies V2 definition selects these rules. */
import {sha256} from './web-grader.js';

export const BUTTERFLIES_CODE = '67-reading-homework-butterflies-britain-tfng';
export const BUTTERFLIES_VERSION = 'butterflies-tfng-l12-20261216-v2';
export const BUTTERFLIES_VALIDATION = 'butterflies-validation-20261216-v2';
// The policy lives next to the private snapshot. Do not serve it as lesson data.
export const BUTTERFLIES_POLICY_SHA256 = 'bbc3307fb87927e6563e0c01457eac2b9979e3a7ebbb64c4429985be1a2c4ad7';

export function parseButterfliesPolicy(bytes) {
  if (sha256(bytes)!==BUTTERFLIES_POLICY_SHA256) throw new Error('GRADER_POLICY_PIN_MISMATCH');
  const {audit,initial,topics,warning}=JSON.parse(bytes);
  const required=topics.map(pattern=>new RegExp(pattern,'iu'));
  return {audit,initial,checkTargetAudit:args=>checkButterfliesAudit({...args,required,warning})};
}

export function validateButterfliesDefinition(definition) {
  const {code, version, promptVersion, oracleVersion, questions, targets} = definition;
  if (code !== BUTTERFLIES_CODE || version !== BUTTERFLIES_VERSION ||
      promptVersion !== 'butterflies-meaning-function-20261216-v2' ||
      oracleVersion !== 'butterflies-fragments-20261216-v2' || questions.length !== 6 || targets.length !== 42)
    throw new Error('BUTTERFLIES_DEFINITION_INVALID');
  const byId = new Map(targets.map(target => [target.id, target]));
  for (const [i, q] of questions.entries()) {
    const qid = 'l12.read.tfng.q' + (i+1);
    if (q.number !== i+1 || q.chunks.length !== 3 || byId.get(qid+'.conclusion')?.answer !== q.answer)
      throw new Error('BUTTERFLIES_QUESTION_INVALID');
    for (const [j,m] of q.chunks.entries()) {
      const id = qid+'.m'+(j+1), writer = byId.get(id+'.evidence'), choice = byId.get(id+'.label');
      if (writer?.kind !== 'evidence' || choice?.kind !== 'chunk_label' || choice.answer !== m.label ||
          writer.oracle.fixedDecision || writer.oracle.reference_label !== m.label ||
          writer.oracle.core_units.map(unit => unit.id).join(',') !== 'basis,distinction' ||
          writer.oracle.core_units.some(unit => !unit.text?.trim()) ||
          !writer.oracle.information_need || !writer.oracle.source_context?.length)
        throw new Error('BUTTERFLIES_FRAGMENT_INVALID');
    }
  }
  if (targets.some(t => t.kind !== 'evidence' && (t.oracle.fixedDecision?.verdict !== 'incorrect' ||
      t.oracle.fixedDecision.error_code !== 'LABEL_WRONG'))) throw new Error('BUTTERFLIES_FIXED_INVALID');
}

// A verbatim extract from this passage alone cannot also supply the contrasting statement.
function onlyPassage(text, source) {
  const words=s=>' '+s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  const written=words(text);
  return !!written.trim() && source.some(p=>words(p.text).includes(written));
}

// The labels and adjacent evidence are context only. Do not mutate a profile shared across jobs.
export function contextualOracles(targets, rows) {
  return Object.fromEntries(targets.map(t => {
    const value = id => rows.get(id)?.source_text_original;
    const oracle = {...t.oracle};
    if (t.kind === 'evidence') {
      oracle.learner_label = value(t.id.replace(/\.evidence$/, '.label'));
      // A span may stop within a shorter introductory clause of another span.
      // An excerpt containing any further explanation must be read on its full meaning.
      const limits=oracle.background_extracts||[];
      delete oracle.background_extracts;
      const omitted=limits.filter(part=>onlyPassage(value(t.id),[part])).flatMap(part=>part.missing);
      if (omitted.length) oracle.extract_missing=[...new Set(omitted)];
      if (oracle.reference_label === 'FALSE' && onlyPassage(value(t.id),oracle.source_context)) {
        oracle.passage_only=true;
      }
      if (oracle.reference_label === 'NOT GIVEN') {
        oracle.related_evidence = targets.filter(o => o.question === t.question && o.kind === 'evidence' && o !== t)
          .map(o => ({fragment:o.oracle.fragment, response:value(o.id)}));
      }
    }
    return [t.id, oracle];
  }));
}

function emptyClaim(value) {
  const text = value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/đ/g,'d').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return /^(?:(?:bai|bai doc|tac gia|trong bai|doan van|thong tin) )?(?:(?:khong|k|ko|chua)(?: duoc| co| thay)?(?: de cap| nhac den| noi den| nhac toi| thong tin| du lieu| neu)?|boc hoi|n g|ng|not given|not mentioned|no information|not stated|missing)$/.test(text);
}

export function checkButterfliesAudit({target, oracle, raw, decision, add, required, warning}) {
  const id = target.target_id, answer = target.student_response;
  if (oracle.passage_only && raw.unit_audit.some(u=>u.unit_id==='distinction' && u.status==='present'))
    add(id,'unit_audit.distinction','AI_COMPARISON_UNSUPPORTED','Phần viết chỉ chép bài, chưa chỉ ra đề nói ngược thế nào. Sửa distinction thành absent, student_span null.');
  for (const unit of raw.unit_audit) {
    const field = 'unit_audit.' + unit.unit_id;
    if (oracle.extract_missing?.includes(unit.unit_id) && unit.status!=='absent')
      add(id,field,'AI_EXTRACT_UNSUPPORTED','Phần trích dừng trước thông tin cần xét. Ý này phải absent, student_span null. Viết lại nhận xét đúng chỗ thiếu.');
    if (unit.status === 'uncertain') {
      add(id,field,'AI_RECHECK_UNIT','Kiểm lại theo tiêu chí. Phân biệt thiếu ý với mâu thuẫn, không kết luận khi chưa chắc.');
    } else if (['present','contradicted'].includes(unit.status) &&
               (!unit.student_span?.trim() || !answer.includes(unit.student_span))) {
      add(id,field+'.student_span','AI_QUOTE_NOT_EXACT','Trích đúng một đoạn nguyên văn liền mạch trong chính ô, giữ nguyên hoa thường và dấu.');
    }
  }
  if (!oracle.fixedDecision && emptyClaim(answer) && raw.unit_audit.some(unit=>unit.status==='present'))
    add(id,'unit_audit','AI_UNSUPPORTED_CLAIM','Câu chung chung không cung cấp bằng chứng cho bất kỳ ý nào. Cần phân tích lại cả hai ý.');
  if (decision.verdict!=='correct' && /lần sau,/iu.test(raw.why_student_wrong))
    add(id,'why_student_wrong','AI_STEP_IN_REASON','Chỉ giải thích thiếu hoặc sai ở đâu, bỏ câu Lần sau khỏi phần giải thích.','feedback');
  if (!oracle.fixedDecision && oracle.reference_label==='NOT GIVEN' && raw.unit_audit.every(u=>u.status==='absent') &&
      required.some(pattern=>!pattern.test(raw.why_student_wrong)))
    add(id,'why_student_wrong','AI_MISSING_CONTRAST',warning,'feedback');
  if (decision.verdict === 'correct' && raw.why_student_wrong.trim())
    add(id,'why_student_wrong','AI_CONTRADICTORY_FEEDBACK','Ô đã đủ ý. Để đúng chuỗi rỗng trong why_student_wrong.','feedback');
}
