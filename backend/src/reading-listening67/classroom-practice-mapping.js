// Match the same approved class, student, Google subject and active ERP membership as Speaking.
export function createPracticeMappingAuthority({pool}) {
  return async ({courseId,googleUserId,email})=>{
    try{
      const classes=(await pool.query('SELECT c.status,c.erp_course_class_id,(SELECT count(*) FROM mapping.classroom_course_mapping other '+
        "WHERE other.erp_course_class_id=c.erp_course_class_id AND other.status='approved' "+
        'AND other.classroom_course_id IS NOT NULL) AS approved_references FROM mapping.classroom_course_mapping c '+
        'WHERE c.classroom_course_id=$1 LIMIT 2',[courseId])).rows;
      if(!classes.length)return {state:'unmapped'};
      const selected=classes[0];
      if(classes.length!==1||selected.status!=='approved'||!selected.erp_course_class_id||Number(selected.approved_references)!==1)return {state:'review'};
      const classId=String(selected.erp_course_class_id);
      const {rows}=await pool.query(
        'SELECT m.public_id AS student_ref,c.erp_class_name_snapshot AS class_code '+
        'FROM mapping.classroom_course_mapping c JOIN mapping.student_mapping_review m '+
        'ON m.erp_course_class_id=c.erp_course_class_id AND m.classroom_course_id=c.classroom_course_id '+
        'JOIN mapping.student_identity_mapping i ON i.erp_student_contact_id=m.erp_student_contact_id '+
        'WHERE c.classroom_course_id=$1 AND c.erp_course_class_id=$2 AND c.status=$5 '+
        'AND m.status=$5 AND m.classroom_user_id=$3 AND i.status=$5 AND i.google_user_id=$3 '+
        'AND lower(trim(m.classroom_email_snapshot))=$4 AND lower(trim(i.google_email_snapshot))=$4 '+
        'AND EXISTS (SELECT 1 FROM mapping.erp_class_membership_snapshot e '+
        'WHERE e.erp_course_class_id=c.erp_course_class_id AND e.erp_student_contact_id=m.erp_student_contact_id '+
        "AND e.source_state='active' AND lower(trim(e.registration_status))='on_going') LIMIT 2",
        [courseId,classId,googleUserId,email,'approved']);
      if(rows.length!==1||!rows[0].student_ref||!rows[0].class_code?.trim())return {state:'review'};
      return {state:'mapped',classId,classCode:rows[0].class_code,studentRef:rows[0].student_ref};
    }catch{
      throw Object.assign(Error('CTA_PRACTICE_MAPPING_UNAVAILABLE'),{code:'CTA_PRACTICE_MAPPING_UNAVAILABLE'});
    }
  };
}
