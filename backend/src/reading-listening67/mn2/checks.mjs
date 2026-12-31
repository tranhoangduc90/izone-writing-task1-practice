// Lượt kiểm nén: máy chủ đếm lượt, nháp của học viên không bị sửa.
// Mỗi nhóm có 2 lượt. Ô AI chưa chấm được ghi "pending", không tính là sai.
import {decisions} from './review.mjs';
import {randomUUID} from 'node:crypto';
import {cellOf,groups,refIds,same,size,MIN_CHARS,fail} from './lesson.mjs';
export const MAX_ROUNDS=2,MAX_RETRY=2,WAIT_SECONDS=45;
const table='reading_listening67.web_compression_check';
const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const args=s=>[s.ownerId,s.courseId,s.code,s.version];
const definite=c=>!!c&&c.kind!=='pending';
export const cellsOf=row=>({...row.carry,...(row.result||{}),...decisions(row)});

export async function loadChecks(db,s){
 return (await db.query(`SELECT *,(status<>'done' AND deadline_at<now()) AS late,(finished_at>deadline_at) AS finished_late
  FROM ${table} WHERE ${where} ORDER BY run_no,group_key,round,retry`,args(s))).rows;
}
const ofGroup=(rows,runNo,group)=>rows.filter(r=>r.run_no===runNo&&r.group_key===group);
/** Kết luận đã có cho đúng nội dung này trong cùng lượt làm. */
export function verdictFor(rows,runNo,id,value){
 for(const row of rows.filter(r=>r.run_no===runNo&&r.status==='done').reverse()){
  const cell=cellsOf(row)[id];
  if(definite(cell)&&same(row.answers[id],value))return cell;
 }
 return null;
}
/** Quyết định lượt kế tiếp, không chạm cơ sở dữ liệu. */
export function planCheck(rows,runNo,group,answers){
 const mine=ofGroup(rows,runNo,group),last=mine.at(-1),wanted=groups[group];
 if(last&&last.status!=='done')return {existing:last};
 let round=1,retry=0,carry={};
 if(last){
  const cells=cellsOf(last),changed=wanted.filter(id=>!same(answers[id],last.answers[id])),pending=wanted.filter(id=>!definite(cells[id]));
  const counted=mine.some(r=>r.round===last.round&&Object.values(r.result||{}).some(definite));
  if(!changed.length){
   if(!pending.length)fail('NO_CHANGE',409);
   if(last.retry>=MAX_RETRY)fail('RETRY_LIMIT',409);
   round=last.round;retry=last.retry+1;
  }else{
   round=last.round+(counted?1:0);retry=round===last.round?last.retry+1:0;
   if(retry>MAX_RETRY){round++;retry=0}
   if(round>MAX_ROUNDS)fail('ROUND_LIMIT',409);
  }
  for(const id of wanted)if(!changed.includes(id)&&definite(cells[id]))carry[id]=cells[id];
 }
 for(const id of wanted){const known=!carry[id]&&verdictFor(rows,runNo,id,answers[id]);if(known)carry[id]=known}
 return {round,retry,carry,assess:wanted.filter(id=>!carry[id])};
}
/** Đủ điều kiện sang bước sau. Quá giờ chờ thì luôn cho đi tiếp. */
export function passed(rows,runNo,group,answers){
 const last=ofGroup(rows,runNo,group).at(-1);
 if(!last)return false;
 if(last.status!=='done')return !!last.late;
 if(last.round>=MAX_ROUNDS||last.finished_late)return true;
 const cells=cellsOf(last);
 return groups[group].every(id=>(cells[id]?.manual||['correct','pending'].includes(cells[id]?.kind??'pending'))&&same(answers[id],last.answers[id]));
}
export function requireText(group,answers){
 const short=groups[group].filter(id=>size(answers[id])<MIN_CHARS);
 if(short.length)fail('TEXT_TOO_SHORT',422,{ids:short,minimum:MIN_CHARS});
}
export async function insertCheck(tx,s,{runNo,group,round,retry=0,requestId=randomUUID(),attemptId=null,answers,carry,assess}){
 const done=!assess.length;
 return (await tx.query(`INSERT INTO ${table}(id,owner_id,course_id,assignment_code,content_version,run_no,group_key,round,retry,request_id,attempt_id,answers,carry,status,result,deadline_at,finished_at)
  VALUES($5,$1,$2,$3,$4,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15::jsonb,now()+$16*interval '1 second',CASE WHEN $14='done' THEN now() END) RETURNING *`,
  [...args(s),randomUUID(),runNo,group,round,retry,requestId,attemptId,JSON.stringify(answers),JSON.stringify(carry),done?'done':'queued',done?'{}':null,WAIT_SECONDS])).rows[0];
}
export async function startCheck(db,s,{group,revision,requestId,guard,wake}){
 if(!Object.hasOwn(groups,group))fail('GROUP_INVALID',400);
 return db.transaction(async tx=>{
  // Cùng thứ tự khóa với kho nháp (dòng nháp trước, khóa học viên sau) để không khóa chéo.
  const draft=(await tx.query(`SELECT body,revision,run_no FROM reading_listening67.web_draft WHERE ${where} FOR UPDATE`,args(s))).rows[0];
  await guard(tx,s);
  const replay=(await tx.query(`SELECT * FROM ${table} WHERE ${where} AND request_id=$5`,[...args(s),requestId])).rows[0];
  if(replay){if(replay.group_key!==group)fail('REQUEST_ID_REUSED',409);return replay}
  if(!draft||draft.revision!==revision)fail('DRAFT_REVISION_CONFLICT',409,{serverRevision:draft?.revision||0});
  const answers=draft.body.answers,rows=await loadChecks(tx,s);
  if(refIds.some(id=>!answers[id]))fail('NAMES_REQUIRED');
  if(group==='question'&&!passed(rows,draft.run_no,'speech',answers))fail('SPEECH_REQUIRED');
  requireText(group,answers);
  const plan=planCheck(rows,draft.run_no,group,answers);
  if(plan.existing)return plan.existing;
  const row=await insertCheck(tx,s,{...plan,runNo:draft.run_no,group,requestId,answers:Object.fromEntries(groups[group].map(id=>[id,answers[id]]))});
  if(row.status==='queued')tx.afterCommit?.(()=>wake?.());
  return row;
 });
}
const cards=(cell,id,reveal)=>{
 const out={kind:cell?.kind??'pending'};
 if(cell?.manual)out.manual=true;
 if(cell?.coaching)out.coaching=cell.coaching;
 if(reveal)out.sample=cellOf[id].sample;
 return out;
};
/** Phần học viên được xem. Bản mẫu chỉ có sau lượt 2 và chỉ ở ô chưa đạt. */
export function groupView(rows,runNo,group,answers,teacher=false){
 const mine=ofGroup(rows,runNo,group),last=mine.at(-1);
 if(!last)return {group,round:0,status:'none',open:false,passed:false,cells:[]};
 const running=last.status!=='done',cells=cellsOf(last),spent=last.round>=MAX_ROUNDS&&!running;
 let plan=null;try{plan=running?null:planCheck(rows,runNo,group,answers)}catch{}
 return {group,round:last.round,status:running?(last.late?'late':'running'):'done',startedAt:last.created_at,open:running?!!last.late:spent||!!last.finished_late||groups[group].every(id=>cells[id]?.manual||['correct','pending'].includes(cells[id]?.kind))&&groups[group].some(id=>cells[id]?.manual),passed:passed(rows,runNo,group,answers),
  canCheck:!!plan&&groups[group].every(id=>size(answers[id])>=MIN_CHARS),roundsLeft:MAX_ROUNDS-last.round,
  cells:groups[group].map(id=>({id,value:last.answers[id],changed:!same(answers[id],last.answers[id]),
   ...(running&&!cells[id]?{kind:'running'}:cards(cells[id],id,(spent||teacher)&&definite(cells[id])&&cells[id].kind!=='correct'))}))};
}
/** Giáo viên xem cả bản viết đầu tiên và từng lượt. */
export const checkHistory=rows=>rows.map(r=>({runNo:r.run_no,group:r.group_key,round:r.round,retry:r.retry,status:r.status,at:r.created_at,finishedAt:r.finished_at,
 cells:Object.keys(r.answers).map(id=>({id,value:r.answers[id],...cards(cellsOf(r)[id],id,false)}))}));
export {table as checkTable,where as checkWhere,args as checkArgs,cards as cellCard};
