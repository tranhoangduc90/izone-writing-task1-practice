// Mọi dữ liệu gửi về trình duyệt đi qua đây. Đáp án chỉ mở đúng lúc.
import {lesson,secret,refIds,textIds,answerIds,groups,found,missingByPerson,inspectWeb,score,same,MAX_ATTEMPTS,version} from './lesson.mjs';
import {verdictFor,cellsOf,cellCard} from './checks.mjs';
export function draftView(d){
 const a=d.body.answers||{},marks=found(a);
 return {revision:d.revision,runNo:d.runNo,savedAt:d.savedAt,step:d.body.step||2,ui:d.body.ui||{},
  fields:Object.fromEntries([...textIds,...answerIds].filter(id=>a[id]).map(id=>[id,a[id]])),
  marks:marks.map(ref=>({ref,...secret.refs[ref]})),missing:missingByPerson(a),
  annotations:d.body.annotations||[],notes:d.body.notes||'',flags:d.body.flags||[],completeness:inspectWeb(a).completeness,
  // Lời gốc nằm ở đâu chỉ gửi sau khi đã tìm đủ tên.
  speeches:marks.length===refIds.length?secret.speeches:null};
}
/** Đếm lượt trong từng lần làm; lượt cuối là lượt 2 hoặc lượt đúng cả 5. */
export function numbered(rows){
 const seen={};
 return [...rows].sort((x,y)=>x.runNo-y.runNo||x.draftRevision-y.draftRevision).map(row=>{
  const no=seen[row.runNo]=(seen[row.runNo]||0)+1,correct=score(row.snapshot.answers);
  return {...row,no,correct,final:no>=MAX_ATTEMPTS||correct===answerIds.length};
 });
}
export function attemptView(row,checks,teacher=false){
 const a=row.snapshot.answers,open=row.final||teacher;
 const own=checks.find(r=>r.attempt_id===row.attemptId),waiting=own&&own.status!=='done'&&!own.late;
 // Bản mẫu mở ở lượt cuối, hoặc khi ô đó đã dùng hết hai lượt kiểm trước lúc nộp.
 const spent=id=>checks.some(r=>r.run_no===row.runNo&&!r.attempt_id&&r.round>=2&&r.status==='done'&&new Date(r.created_at)<new Date(row.createdAt)&&Object.hasOwn(r.answers,id)&&!['correct','pending'].includes(cellsOf(r)[id]?.kind??'pending'));
 return {attemptId:row.attemptId,runNo:row.runNo,no:row.no,final:row.final,at:row.createdAt,score:row.correct,total:answerIds.length,
  flags:row.snapshot.flags||[],...(row.snapshot.notes?{notes:row.snapshot.notes}:{}),
  compression:waiting?'running':'done',
  answers:answerIds.map((id,i)=>{
   const right=a[id]===secret.answers[i];
   return {number:lesson.questions[i].number,chosen:a[id],correct:right,
    ...(right||open?{answer:secret.answers[i],reason:secret.reasons[i],speech:secret.speechOf[i]}:{prompt:secret.prompts[i]})};
  }),
  cells:textIds.map(id=>{
   const known=verdictFor(checks,row.runNo,id,a[id]);
   const kind=known?.kind??(waiting&&Object.hasOwn(own.answers,id)?'running':'pending');
   return {id,value:a[id],...(kind==='running'?{kind}:cellCard(known,id,kind!=='correct'&&(open||spent(id))))};
  })};
}
export function submissions(attempts,runNo){
 const mine=attempts.filter(a=>a.runNo===runNo),last=mine.at(-1);
 return {used:mine.length,limit:MAX_ATTEMPTS,locked:!!last?.final};
}
export const sameWork=(a,b)=>[...answerIds].every(id=>a[id]===b[id])&&textIds.every(id=>same(a[id],b[id]))&&refIds.every(id=>!!a[id]===!!b[id]);
export const publicLesson={version,...lesson,groups,answerIds};
