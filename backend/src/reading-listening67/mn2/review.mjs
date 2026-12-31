import {createHash} from 'node:crypto';
import {WebGradingError} from '../web-grader.js';
import {originalOf} from './judge.mjs';
import {cellOf,same} from './lesson.mjs';
import info from '../mi2/criteria.private.json' with {type:'json'};
const table='reading_listening67.web_compression_check';
const fields='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const conflict=()=>{throw new WebGradingError('COMPRESSION_REVIEW_CHANGED',409)};
const effective=(row,key)=>row.manual?.[key]??row.carry?.[key]??(!row.expired?row.result?.[key]:null);
const needed=(row,key)=>row.status==='done'&&(!effective(row,key)||effective(row,key).kind==='pending');
const token=(row,key)=>digest([row.id,row.run_no,row.group_key,key,row.answers[key],row.round,row.retry]);
const publicCell=m=>({kind:m.kind,manual:true,coaching:m.coaching});
export const decisions=row=>Object.fromEntries(Object.entries(row.manual||{}).map(([k,v])=>[k,publicCell(v)]));

// Một nội dung trong cùng bài có thể được lưu cả khi kiểm nhóm và khi nộp.
function linked(rows,r,key){
 return rows.filter(x=>x.run_no===r.run_no&&Object.hasOwn(x.answers,key)&&same(x.answers[key],r.answers[key]));
}
function primary(rows,key){
 const done=rows.find(x=>x.manual?.[key]?.source===x.id)??rows.find(x=>x.manual?.[key]);
 if(done)return done;
 if(!rows.every(x=>needed(x,key)))return null;
 return rows.find(x=>x.group_key!=='submit')??rows[0];
}
// Phân xử đúng bản đã kiểm. Không thay nhãn của một ô đã có kết luận.
export function compressionReview(db,code,version,selected){
 const rubric=code.endsWith('matching-people')?cellOf:info;
 async function review(s,authorize,action){
  if(s.code!==code||!await selected(s))throw new WebGradingError('REVIEW_DENIED',403);
  const args=[s.ownerId,s.courseId,code,version];
  const actor=await authorize();
  const query='SELECT *, finished_at>deadline_at AS expired FROM '+table+' WHERE '+fields+' ORDER BY created_at DESC,id DESC';
  if(action)await db.transaction(async tx=>{
   const rows=(await tx.query(query+' FOR UPDATE',args)).rows;
   const row=rows.find(x=>x.id===action.check);
   const key=action.key;
   if(!row||!Object.hasOwn(rubric,key)||!Object.hasOwn(row.answers,key)||action.token!==token(row,key))conflict();
   const previous=row.manual?.[key],subject=digest(actor);
   if(previous?.request===action.request&&previous.subject===subject&&previous.kind===action.kind&&previous.note===action.note)return;
   const group=linked(rows,row,key);
   if(!needed(row,key)||primary(group,key)!==row)conflict();
   if(actor!==await authorize())throw new WebGradingError('REVIEW_DENIED',403);
   const cell={source:row.id,request:action.request,subject,kind:action.kind,note:action.note,at:new Date().toISOString(),
    coaching:action.kind==='correct'?{good:action.note}:{issue:action.note}};
   const saved=await tx.query('UPDATE '+table+' SET manual=manual || $6::jsonb WHERE '+fields+' AND id=ANY($5::uuid[]) RETURNING manual',[...args,group.map(x=>x.id),JSON.stringify({[key]:cell})]);
   if(saved.rows.length!==group.length||saved.rows.some(x=>x.manual?.[key]?.request!==action.request))conflict();
  });
  const rows=(await db.query(query,args)).rows;
  const items=[];
  for(const r of rows)for(const [key,value] of Object.entries(r.answers)){
   if(!Object.hasOwn(rubric,key)||primary(linked(rows,r,key),key)!==r)continue;
   const m=r.manual?.[key];
   items.push({check:r.id,token:token(r,key),key,value,run:r.run_no,round:r.round,retry:r.retry,group:r.group_key,
    original:originalOf(key),criteria:rubric[key].ideas.map(x=>x.text),...(m?{kind:m.kind,note:m.note,at:m.at}:{})});
  }
  if(actor!==await authorize())throw new WebGradingError('REVIEW_DENIED',403);
  return {items};
 }
 // Chỉ tìm hồ sơ có thể còn chờ. Sau kiểm quyền, dùng cùng quy tắc với màn chi tiết.
 review.candidates=async()=> (await db.query(`SELECT DISTINCT course_id AS "classId",owner_id AS "studentRef",true AS compression
   FROM ${table} c WHERE assignment_code=$1 AND content_version=$2 AND status='done'
   AND EXISTS (SELECT 1 FROM jsonb_object_keys(c.answers) AS k(key)
     WHERE COALESCE(c.manual->k.key->>'kind',c.carry->k.key->>'kind',
       CASE WHEN c.finished_at<=c.deadline_at OR c.finished_at IS NULL THEN c.result->k.key->>'kind' END,
       'pending')='pending')
   ORDER BY 1,2`,[code,version])).rows;
 return review;
}
