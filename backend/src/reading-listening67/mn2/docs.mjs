// Ghi trạng thái vào ô Homework đang có. Hồ sơ Docs vẫn gắn với phiên bản đã giao.
import {code,version,legacyVersion,score,fail} from './lesson.mjs';
export function namesDocs({db,ensure,append,teacherUrl}){
 const legacy=s=>({...s,version:legacyVersion});
 const check=s=>{if(s.code!==code||s.version!==version)fail('MN2_SCOPE',403)};
 async function started(tx,s,runNo){
  check(s);
  const b=await ensure(tx,legacy(s));
  const text=runNo===1?'Đã bắt đầu làm bài lần đầu tiên.':`Đã bắt đầu làm bài số ${runNo} (đã reset ${runNo-1} lần).`;
  return append(tx,b,'mn2-start:'+runNo,'status',{text,link:'',runNo,code,version:legacyVersion});
 }
 async function submitted(tx,s,id){
  check(s);
  const a=(await tx.query('SELECT snapshot,run_no FROM reading_listening67.web_attempt WHERE id=$1 AND owner_id=$2 AND course_id=$3 AND assignment_code=$4 AND content_version=$5',[id,s.ownerId,s.courseId,code,version])).rows[0];
  if(!a)fail('ATTEMPT_NOT_FOUND',404);
  const b=await ensure(tx,legacy(s)),again=a.run_no>1?` · Làm lại lần ${a.run_no-1}`:'';
  const text=`Đã nộp bài. Matching Names · ${score(a.snapshot.answers)}/5${again}. Giảng viên nhấn vào đây để xem bài đã nộp.`;
  return append(tx,b,'mn2:'+id,'status',{text,link:teacherUrl(legacy(s),id),runNo:a.run_no,attemptId:id,code,version:legacyVersion});
 }
 async function status(s){
  check(s);
  const row=(await db.query(`SELECT j.status FROM reading_listening67.web_homework_job j JOIN reading_listening67.web_homework_binding b ON b.id=j.binding_id
   WHERE b.owner_id=$1 AND b.course_id=$2 AND b.assignment_code=$3 AND b.content_version=$4 AND j.event_key LIKE 'mn2%' ORDER BY j.sequence DESC LIMIT 1`,[s.ownerId,s.courseId,code,legacyVersion])).rows[0];
  return !row?'none':row.status==='blocked'?'review':row.status==='verified'?'verified':'queued';
 }
 return {started,submitted,status};
}
