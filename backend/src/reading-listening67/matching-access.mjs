import {readFile} from 'node:fs/promises';

// Chỉ chọn phiên bản sau bước xác thực của Reading. Không mở quyền xem lớp.
export function matchingAccess(plan,identity){
 if(plan?.allK67!==true)return async()=>false;
 if(plan.courses?.length!==0||typeof identity?.scopeClasses!=='function')throw Error('MATCHING_SCOPE');
 const gate=plan.activationFile;
 return async id=>{
  if(gate){
   try{if((await readFile(gate,'utf8')).trim()!=='enabled')return false}
   catch(e){if(e.code==='ENOENT')return false;throw e}
  }
  if(typeof id!=='string')return false;
  const classroom=/^classroom-([1-9]\d{0,19})-[1-9]\d{0,19}$/.exec(id);
  if(!classroom&&!/^[1-9]\d*$/.test(id))return false;
  const rows=await identity.scopeClasses();
  if(classroom)return rows.filter(c=>c.courseId===classroom[1]).length===1;
  if(rows.some(c=>c.classId===id))return true;
  // Lớp thực hành đã được cấp quyền nhưng chưa gắn Classroom.
  return !!identity.enrollment&&(await identity.enrollment.classes()).some(c=>c.id===id);
 };
}
