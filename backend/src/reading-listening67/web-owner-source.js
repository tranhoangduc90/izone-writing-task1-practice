/**
 * Đọc nguồn owner V1 hiện hành bằng UUID; không truy vấn database mapping.
 * Dùng cùng điều kiện cho chọn tên, mở phiên và tra Google ID của sự kiện CTA.
 * Nguồn lỗi/cũ dừng kiểm; chỉ 403 được hiểu là hồ sơ chưa đủ điều kiện.
 */
import {withRetryAfter} from './google-retry-after.js';
import {z} from 'zod';
import {sha256,WebGradingError} from './web-grader.js';
const schema=z.object({apiVersion:z.literal(1),classId:z.string(),studentRef:z.uuid(),courseId:z.string().min(1),googleUserId:z.string().min(1),capturedAt:z.iso.datetime(),sourceRevision:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const fail=(code,status=403)=>{throw new WebGradingError(code,status);};
export function createReading67OwnerSource({context,allowedClassIds,url,key,fetcher=fetch,clock=Date.now,classScope=context.classScope,log=x=>console.info(JSON.stringify(x))}){
 const allowed=async()=>classScope?classScope.allowed(allowedClassIds):new Set(allowedClassIds.map(String));
 async function candidates(classId,fresh=false){
  classId=String(classId);if(!(await allowed()).has(classId))fail('STUDENT_ACCESS_DENIED');
  const s=await context.snapshot({fresh});
  return s.students.filter(r=>r.erp_course_class_id===classId&&r.status==='approved'&&s.memberships.some(m=>m.erp_course_class_id===classId&&m.erp_student_contact_id===r.erp_student_contact_id&&m.source_state==='active'));
 }
 async function read(classId,studentRef){
  let response;
  try{response=await fetcher(url.replace(/\/$/,'')+'/v1/owner?'+new URLSearchParams({classId:String(classId),studentRef}),{headers:{'x-reading-owner-key':key},signal:AbortSignal.timeout(5000)});}catch{fail('OWNER_SOURCE_UNAVAILABLE',503);}
  if(response.status===403)return null;
  if(!response.ok)throw withRetryAfter(new WebGradingError('OWNER_SOURCE_UNAVAILABLE',503),response);
  let raw;try{raw=await response.json();}catch{fail('OWNER_SOURCE_INVALID',503);}
  const parsed=schema.safeParse(raw);if(!parsed.success)fail('OWNER_SOURCE_INVALID',503);
  const {capturedAt,sourceRevision,...value}=parsed.data,age=clock()-Date.parse(capturedAt);
  if(age < -5000||age>120000||sha256(JSON.stringify(value))!==sourceRevision||value.classId!==String(classId)||value.studentRef!==studentRef)fail('OWNER_MISMATCH');
  return {...value,capturedAt,sourceRevision};
 }
 async function member(classId,studentRef,fresh=false){
  if(!(await candidates(classId,fresh)).some(r=>r.public_id===studentRef))fail('STUDENT_ACCESS_DENIED');
  const value=await read(classId,studentRef);if(!value)fail('STUDENT_ACCESS_DENIED');return value;
 }
 async function roster(classId,stats){
  const rows=await candidates(classId);if(rows.length>200)fail('OWNER_LOOKUP_LIMIT',503);
  const result=[];
  if(stats)stats.candidates+=rows.length;
  // Giới hạn bốn lời gọi đồng thời; không biến lỗi một nguồn thành roster thiếu người.
  for(let i=0;i<rows.length;i+=4){
   const batch=await Promise.all(rows.slice(i,i+4).map(async row=>{const owner=await read(classId,row.public_id);return owner?{...owner,name:row.erp_student_name_snapshot}:null;}));
   result.push(...batch.filter(Boolean));
  }
  return result;
 }
 async function resolveClassroom(input){
  const stats={stage:'reading_owner_lookup',classes:0,candidates:0,mode:'legacy'};
  const started=clock();
  try{
   const enabled=await allowed();
   let ids=enabled;
   if(typeof classScope?.classes==='function'){
    const pairs=await classScope.classes();
    const matched=pairs.filter(pair=>pair.courseId===input.courseId);
    if(matched.length>1)fail('OWNER_MISMATCH');
    if(matched.length===1){
     if(!enabled.has(matched[0].classId))fail('STUDENT_ACCESS_DENIED');
     ids=[matched[0].classId];stats.mode='approved_pair';
    }else{
     // Không thử lớp động khác nếu người dùng gửi một Course ID cũ.
     const paired=new Set(pairs.map(c=>c.classId));
     ids=[...enabled].filter(id=>!paired.has(id));
    }
   }
   const results=[];
   for(const classId of ids){
    stats.classes++;
    results.push(...(await roster(classId,stats)).filter(r=>r.courseId===input.courseId&&r.googleUserId===input.googleUserId));
   }
   if(!results.length)fail('OWNER_NOT_MAPPED');
   if(results.length!==1)fail('OWNER_MISMATCH');
   // Refresh membership and ask the owner endpoint again. Never use the class pair as student authority.
   const checked=await member(results[0].classId,results[0].studentRef,true);
   if(checked.courseId!==input.courseId||checked.googleUserId!==input.googleUserId)fail('OWNER_MISMATCH');
   stats.status='verified';return checked;
  }catch(error){
   stats.status='blocked';stats.errorCode=/^[A-Z0-9_]{1,64}$/.test(error?.code)?error.code:'OWNER_SOURCE_UNAVAILABLE';
   throw error;
  }finally{log({...stats,elapsedMs:clock()-started});}
 }
 return {member,roster,resolveClassroom};
}
