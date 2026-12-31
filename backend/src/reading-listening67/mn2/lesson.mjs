// Matching Names, bản 2. Bài đọc công khai ở lesson.json; đáp án, vị trí tên và
// bản mẫu ở answers.private.json, chỉ rời máy chủ qua các hàm trong view.mjs.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {WebGradingError} from '../web-grader.js';
const load=name=>JSON.parse(readFileSync(new URL('./'+name,import.meta.url),'utf8'));
export const lesson=load('lesson.json'),secret=load('answers.private.json');
export const code='67-reading-materials-to-take-us-beyond-concrete-matching-people';
export const legacyVersion='concrete-matching-people-20261030-v1',version='concrete-matching-people-20261228-mn2';
export const MAX_ATTEMPTS=2,MIN_CHARS=20,MAX_CHARS=2000,ANNOTATION_LIMIT=300;
export const groups={speech:secret.cells.slice(0,5).map(c=>c.id),question:secret.cells.slice(5).map(c=>c.id)};
export const cellOf=Object.fromEntries(secret.cells.map(c=>[c.id,c]));
export const textIds=[...groups.speech,...groups.question];
export const refIds=secret.refs.map((_,i)=>'names.ref.'+i);
export const answerIds=lesson.questions.map(q=>'names.answer.'+q.number);
export const ids=[...refIds,...textIds,...answerIds];
if(ids.length!==25||new Set(ids).size!==25||secret.speeches.some((s,i)=>s.id!==groups.speech[i]))throw Error('MN2_SCHEMA');
export const pins={workflowVersion:'mn2',sha256:createHash('sha256').update(version+JSON.stringify([secret.answers,secret.cells])).digest('hex')};
export function fail(errorCode,status=422,details={}){throw new WebGradingError(errorCode,status,details)}

// Đếm như DEMO: bỏ khoảng trắng; một ký tự lặp lại chỉ tính là 1.
export const size=v=>{const t=String(v??'').normalize('NFC').replace(/\s/g,'');return /^(.)\1+$/u.test(t)?1:[...t].length};
export const same=(a,b)=>String(a??'').normalize('NFC').trim().replace(/\s+/g,' ')===String(b??'').normalize('NFC').trim().replace(/\s+/g,' ');

const full=/^(Felix Preston and Johanna Lehne|(?:its )?vice-president Markus Mannstrom|Chris Cheeseman, an engineering professor(?: at Imperial College London)?)$/;
const surnames=['Cheeseman','Mannstrom','Surgenor','Preston','Lehne'];
/** Đổi vùng học viên bôi thành số thứ tự các lần nhắc tên. Rỗng nghĩa là chưa đúng. */
export function resolveMark({p,start,end,person,tap}){
 const text=lesson.paragraphs[p]?.text;
 if(![p,start,end,person].every(Number.isSafeInteger)||!text||person<0||person>=lesson.people.length||start<0||end<=start||end>text.length||end-start>120)fail('MARK_INVALID',400);
 // Chạm vào một chữ trong cụm chức danh thì lấy cả cụm, như DEMO; trình duyệt không cần biết trước cụm nào.
 if(tap===true){
  const whole=secret.refs.find(r=>r.p===p&&start>=r.start&&end<=r.end&&/^(an engineering professor|vice-president)/.test(text.slice(r.start,r.end)));
  if(whole)({start,end}=whole);
 }
 const s=text.slice(start,end),all=secret.refs.map((r,ref)=>({...r,ref,word:text.slice(r.start,r.end)})).filter(r=>r.p===p&&r.person===person);
 const inside=all.filter(r=>r.start>=start&&r.end<=end);
 if(inside.length>1&&full.test(s))return inside.map(r=>r.ref);
 if(person===0&&p===1&&s==='Chris Cheeseman, an engineering professor')return all.map(r=>r.ref);
 return all.filter(r=>(start===r.start&&end===r.end)||
  (r.word.startsWith('an engineering')&&/^(an )?(engineering )?professor( at Imperial College London)?$/.test(s)&&start>=r.start&&end<=r.end)||
  (r.word==='vice-president'&&s==='its vice-president'&&end===r.end)||
  (start>=r.start&&end===r.end&&surnames.includes(s))).map(r=>r.ref);
}
export const found=answers=>refIds.flatMap((id,i)=>answers[id]?[i]:[]);
export const missingByPerson=answers=>lesson.people.map((_,k)=>secret.refs.filter((r,i)=>r.person===k&&!answers[refIds[i]]).length);

/** Hợp đồng inspectWeb của kho web dùng chung. Hiển thị theo 20 mục như DEMO. */
export function inspectWeb(answers){
 if(!answers||Object.getPrototypeOf(answers)!==Object.prototype)fail('ANSWERS_INVALID');
 for(const [id,v] of Object.entries(answers)){
  if(!ids.includes(id)||typeof v!=='string')fail('ANSWERS_INVALID');
  if(v.length>(textIds.includes(id)?MAX_CHARS:1))fail(textIds.includes(id)?'TEXT_TOO_LONG':'ANSWERS_INVALID',422,{id,limit:MAX_CHARS});
  if(answerIds.includes(id)&&v&&!/^[A-D]$/.test(v)||refIds.includes(id)&&v&&v!=='x')fail('ANSWERS_INVALID');
 }
 const targets=ids.map(target_id=>{
  const value=(answers[target_id]||'').trim(),ok=textIds.includes(target_id)?size(value)>=MIN_CHARS:!!value;
  return {target_id,source_text:value,source_text_original:value,observed_state:ok?'answered':'unanswered'};
 });
 const answered=new Set(targets.filter(t=>t.observed_state==='answered').map(t=>t.target_id));
 const placed=secret.speeches.filter(s=>secret.refs.some((r,i)=>r.person===s.person&&r.p===s.p&&answered.has(refIds[i]))).length;
 return {parsed:{targets},completeness:{filled_cells:placed+[...textIds,...answerIds].filter(id=>answered.has(id)).length,
  total_cells:20,expected_cells:20,minimum_required:20,eligible_for_grading:answered.size===ids.length}};
}
export const score=answers=>answerIds.filter((id,i)=>answers[id]===secret.answers[i]).length;

export const emptyBody=()=>({answers:{},annotations:[],notes:'',flags:[],step:2,ui:{}});
/** Ghép phần học viên gửi vào nháp. Dấu tên chỉ đổi qua mark/unmark. */
export function mergeDraft(input,prior){
 const {fields={},annotations=[],notes='',flags=[],step=2,ui={}}=input;
 if(!fields||Object.getPrototypeOf(fields)!==Object.prototype||Object.keys(fields).some(id=>!textIds.includes(id)&&!answerIds.includes(id)))fail('ANSWERS_INVALID');
 if(!Array.isArray(annotations)||annotations.length>ANNOTATION_LIMIT)fail('ANNOTATION_LIMIT',400,{limit:ANNOTATION_LIMIT});
 const clean=annotations.map(a=>{
  const p=lesson.paragraphs.find(x=>x.id===a?.paragraph);
  if(!p||!Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start<0||a.end<=a.start||a.end>p.text.length||typeof (a.note??'')!=='string'||(a.note??'').length>2000)fail('ANNOTATION_INVALID',400);
  return {paragraph:p.id,start:a.start,end:a.end,note:a.note??''};
 });
 if(typeof notes!=='string'||notes.length>16000)fail('NOTES_TOO_LONG',400);
 if(!Array.isArray(flags)||flags.some(n=>!lesson.questions.some(q=>q.number===n)))fail('FLAGS_INVALID',400);
 if(!Number.isInteger(step)||step<2||step>5)fail('STEP_INVALID',400);
 const place={};
 for(const k of ['person','row','q'])if(Number.isInteger(ui?.[k])&&ui[k]>=0&&ui[k]<5)place[k]=ui[k];
 const answers={...fields};
 for(const id of refIds)if(prior.answers?.[id])answers[id]='x';
 inspectWeb(answers);
 return {answers,annotations:clean,notes,flags:[...new Set(flags)].sort((a,b)=>a-b),step,ui:place};
}
