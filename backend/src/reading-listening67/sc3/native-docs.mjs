import {code,lesson,version,score} from './lesson.mjs';
// Called by the existing homework runtime. Keep the assigned document's original version.
export function sentenceDocs({db,ensure,append,teacherUrl}){
 const binding=s=>[s.ownerId,s.courseId,code,lesson.version];
 const scope=s=>({...s,version:lesson.version});
 async function enqueue(tx,s,id){
  if(s.code!==code||s.version!==version)throw Error('SC3_SCOPE');
  const attempt=(await tx.query('SELECT snapshot,run_no FROM reading_listening67.web_attempt WHERE id=$1 AND owner_id=$2 AND course_id=$3 AND assignment_code=$4 AND content_version=$5',[id,s.ownerId,s.courseId,code,version])).rows[0];
  if(!attempt)throw Error('SC3_RECEIPT');
  const b=await ensure(tx,scope(s));
  const text='Đã nộp bài. ONE WORD ONLY · '+score(attempt.snapshot.answers)+'/4. Giảng viên nhấn vào đây để xem bài đã nộp.';
  return append(tx,b,'sc3:'+id,'status',{text,link:teacherUrl(scope(s),id),runNo:attempt.run_no,attemptId:id,code,version:lesson.version});
 }
 async function status(s,id){
  if(s.code!==code||s.version!==version)throw Error('SC3_SCOPE');
  const row=(await db.query('SELECT j.status,j.sequence,b.sequence AS latest FROM reading_listening67.web_homework_job j JOIN reading_listening67.web_homework_binding b ON j.binding_id=b.id WHERE b.owner_id=$1 AND b.course_id=$2 AND b.assignment_code=$3 AND b.content_version=$4 AND j.event_key=$5',[...binding(s),'sc3:'+id])).rows[0];
  if(!row||row.status==='blocked')return 'review';
  return row.sequence<row.latest?'stale':row.status==='verified'?'verified':'queued';
 }
 return {enqueue,status};
}