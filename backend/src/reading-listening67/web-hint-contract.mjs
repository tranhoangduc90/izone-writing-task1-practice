// Optional hints never decide a verdict. Schemas with a null-only contract override
// the general list even when the rubric also names machine-generated error codes.
export function hintCodes(profile) {
  if (['reading_people_audit_v1','reading_tfng_audit_v1','reading_tfng_audit_v2'].includes(profile.ai_schema_version)) return [null];
  return [null,...profile.error_codes];
}
export function ruleForHints(profile) {
  const codes=hintCodes(profile);
  return 'Chỉ trả JSON thuần. Không dùng khung Markdown. Giữ nguyên mã từng ô và ý. '+
    (codes.length===1?'Khi trường được mở, proposed_error_code, primary_issue_unit_id, critical_failure chỉ được là null. ':
      'Nếu được trả proposed_error_code, chỉ dùng một trong '+JSON.stringify(codes)+'. Không có gợi ý phù hợp thì dùng null. ')+
    'Đây là gợi ý, luật đã ghim tính kết luận. Không sửa trường khóa. ';
}

export function withHintContract(profile) {
  if (!['reading_people_audit_v1','reading_tfng_audit_v1','reading_tfng_audit_v2'].includes(profile.ai_schema_version)) return profile;
  return {...profile, error_codes:[], checkTargetAudit(args) {
    profile.checkTargetAudit?.(args);
    for (const field of ['primary_issue_unit_id','critical_failure']) {
      if (args.raw[field]!==null) args.add(args.target.target_id,field,'AI_HINT_INVALID','Trường này phải là null theo tiêu chí bài.');
    }
  }};
}
