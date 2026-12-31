import {compressionReview,decisions} from '../mn2/review.mjs';
import {randomUUID} from 'node:crypto';
import {createPool} from '../mn2/pool.mjs';
import {createJudge} from '../mn2/judge.mjs';
import key from './key.private.json' with {type:'json'};
export const code='67-reading-materials-beyond-concrete-matching-information-nen-cap-1',version='concrete-information-20261229-mi2';
const dbs='reading_listening67.',work=dbs+'mi2_work',checks=dbs+'web_compression_check';
const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const fields=['texts','answers','marks','step','index','scale','width','scroll','side',...[...'ABCDEFGH'].map(x=>'paragraph'+x)];
const match=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=(status=422)=>{throw Object.assign(Error('MI2'),{status})};
function clean(input){
 const o=Object.fromEntries(fields.filter(k=>Object.hasOwn(input??{},k)).map(k=>[k,input[k]]));
 const str=x=>typeof x==='string'&&x.length<=2000;
 if(![o.texts,o.answers].every(a=>Array.isArray(a)&&a.length===4)||!o.texts.every(str)||!o.answers.every(x=>str(x)&&/^[A-H]?$/.test(x)))fail();
 if(!Array.isArray(o.marks)||o.marks.length>300||!o.marks.every(m=>m&&[m.i,m.start,m.end].every(Number.isInteger)&&m.i>=0&&m.i<8&&m.start>=0&&m.end>m.start&&m.end<=20000&&str(m.note??'')))fail();
 for(const k in o)if(k.startsWith('paragraph')&&!str(o[k]))fail();
 if(![1,2].includes(o.step)||![90,100,110,120].includes(o.scale)||![0,1,2,3].includes(o.index)||![o.width,o.scroll,o.side].every(Number.isFinite))fail();
 return o;
}
const complete=a=>a.every(v=>{const x=v.normalize('NFC').replace(/\s/g,'');return [...x].length>=20&&!/^(.)\1+$/u.test(x)});
const ids=[1,2,3,4].map(i=>'info.q'+i);
export function information({db,courses=[],eligible,gateway=null,homework=null,originalVersion=null,maxParallel=4}){
 const pool=createPool({db,assignment:code,revision:version,maxParallel,staleSeconds:45,judge:gateway?createJudge(gateway):async()=>({cells:{},meta:{errors:['AI_OFF']}})});
 const args=s=>[s.ownerId,s.courseId,code,version];
 const row=async(tx,s)=> (await tx.query('SELECT * FROM '+work+' WHERE '+where,args(s))).rows[0];
 const exists=async(tx,s)=>(await tx.query('SELECT 1 FROM '+work+' WHERE '+where,args(s))).rows.length>0;
 const legacy=async(tx,s)=>(await tx.query(['web_draft','web_draft_archive','web_attempt'].map(t=>'SELECT 1 FROM '+dbs+t+' WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3').join(' UNION ALL ')+' LIMIT 1',args(s).slice(0,3))).rows.length>0;
 const lock=(tx,s)=>tx.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[code,JSON.stringify(args(s).slice(0,2))]);
 async function selected(s,tx=db){
  return s.code===code&&!!s.ownerId&&!!s.courseId&&(await exists(tx,s)||!await legacy(tx,s)&&(courses.includes(s.courseId)||!!(await eligible?.(s.courseId))));
 }
 async function review(tx,w){
  if(!w?.check_id)return null;
  const c=(await tx.query('SELECT *,deadline_at<=now() AS late,finished_at>deadline_at AS expired FROM '+checks+' WHERE id=$1',[w.check_id])).rows[0];
  const manual=decisions(c);
  const kinds=ids.map(id=>manual[id]?.kind||c.carry?.[id]?.kind||(!c.expired&&c.result?.[id]?.kind)||'pending');
  const feedback=ids.map(id=>(manual[id]||c.carry?.[id]||(!c.expired&&c.result?.[id]))?.coaching??null);
  return {manual:ids.map(id=>!!(manual[id]||c.carry?.[id]?.manual)),feedback,retry:c.retry,round:c.round,values:ids.map(id=>c.answers[id]),waiting:c.status!=='done'&&!c.late,ok:kinds.map(k=>k==='correct'),pending:kinds.includes('pending'),kinds,samples:c.round===2?key.samples.map((v,i)=>['incorrect','partial'].includes(kinds[i])?v:null):undefined};
 }
 async function read(s,tx=db){
  if(!await selected(s,tx))fail(403);
  const w=await row(tx,s),history=w?.history??[],run=w?.run_no||1;
  const prepReview=await review(tx,w);
  if(history.some(h=>h.compression?.includes('pending'))){
   const list=(await tx.query('SELECT * FROM '+checks+' WHERE '+where+' ORDER BY created_at DESC',args(s))).rows;
   for(const h of history)h.compression=h.compression.map((kind,i)=>{
    if(kind!=='pending')return kind;
    const key=ids[i],check=list.find(c=>c.run_no===h.run&&c.answers[key]===h.texts[i]&&c.manual?.[key]);
    if(!check)return kind;
     (h.reviewerNotes??=Array(ids.length).fill(null))[i]=check.manual[key].note;
     return check.manual[key].kind;
   });
  }
  return {revision:w?.revision||0,run,state:{...w?.body,history,runStart:history.filter(h=>h.run<run).length,prepReview}};
 }
 async function change(s,{action,revision,request,body}){
  if(!['save','check','submit','reset'].includes(action)||!Number.isInteger(revision)||typeof request!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(request))fail();
  const result=await db.transaction(async tx=>{
   await lock(tx,s);
   if(!await selected(s,tx))fail(403);
   const a=args(s);
   let w=await row(tx,s);
   if(w?.last_request===request)return read(s,tx);
   if((w?.revision||0)!==revision)fail(409);
   let run=w?.run_no||1,history=w?.history||[],check=w?.check_id||null,kind=w?null:'started',points=null;
   const last=history.filter(h=>h.run===run).at(-1),closed=last&&(last.round===2||last.points===4);
   let draft=action==='reset'?{}:clean(body);
   if(action==='reset'){if(!w)fail();run++;check=null;kind='reset'}
   else{
    const prior=await review(tx,w);
    if(closed&&(action!=='save'||!match([draft.texts,draft.answers],[last.texts,last.answers])))fail(409);
    if(draft.step===2&&(!prior||prior.waiting||!complete(draft.texts)||prior.round===1&&prior.kinds.some((k,i)=>!prior.manual[i]&&!['correct','pending'].includes(k))))fail();
    if(action==='check'){
     if(!complete(draft.texts)||prior?.waiting||closed||last||draft.step!==1)fail();
     const same=match(prior?.values,draft.texts);
     const technical=prior?.pending&&(same||prior.kinds.every(x=>x==='pending'));
     if(prior&&(!technical&&(same||prior.round>=2)||technical&&prior.retry>=2))fail();
     const carry={};
     if(prior)ids.forEach((id,i)=>{
      if(prior.values[i]===draft.texts[i]&&prior.kinds[i]!=='pending')carry[id]={kind:prior.kinds[i],manual:prior.manual[i],coaching:prior.feedback[i]};
     });
     check=randomUUID();
     await tx.query(`INSERT INTO ${checks}(owner_id,course_id,assignment_code,content_version,id,run_no,group_key,round,request_id,answers,carry,retry,status,deadline_at)
      VALUES($1,$2,$3,$4,$5,$6,'info',$7,$8,$9,$10,$11,'queued',now()+interval '45 seconds')`,[...a,check,run,technical?prior.round:prior?2:1,request,JSON.stringify(Object.fromEntries(ids.map((id,i)=>[id,draft.texts[i]]))),JSON.stringify(carry),technical?prior.retry+1:0]);
    }
    if(action==='submit'){
     if(draft.step!==2||draft.answers.includes('')||last&&match([draft.texts,draft.answers],[last.texts,last.answers]))fail();
     const ok=draft.answers.map((v,i)=>v===key.answers[i]);
     points=ok.filter(Boolean).length;kind=last?'corrected':'submitted';
     const show=arr=>arr.map((v,i)=>last||ok[i]?v:null);
     history.push({texts:draft.texts,answers:draft.answers,run,round:last?2:1,points,ok,time:new Date().toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}),keys:show(key.answers),details:show(key.explanations),samples:show(key.samples),
      ...(prior.manual.some(Boolean)?{reviewerNotes:ids.map((_,i)=>prior.manual[i]&&prior.values[i]===draft.texts[i]?(prior.feedback[i]?.good||prior.feedback[i]?.issue||null):null)}:{}),
      compression:ids.map((_,i)=>prior.values[i]===draft.texts[i]?prior.kinds[i]:'pending')});
    }
   }
   await tx.query(`INSERT INTO ${work}(owner_id,course_id,assignment_code,content_version,revision,run_no,body,history,check_id,last_request) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
   ON CONFLICT(owner_id,course_id,assignment_code,content_version) DO UPDATE SET revision=$5,run_no=$6,body=$7,history=$8,check_id=$9,last_request=$10,updated_at=now()`,[...a,revision+1,run,JSON.stringify(draft),JSON.stringify(history),check,request]);
   if(kind)await tx.query(`INSERT INTO ${dbs}mi2_event(owner_id,course_id,assignment_code,content_version,id,run_no,revision,kind,points) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...a,request,run,revision+1,kind,points]);
   if(kind&&homework){
    const scope={...s,version:originalVersion};
    const binding=await homework.ensure(tx,scope);
    const text=points===null?'Đã bắt đầu làm bài số '+run+'.':'Đã nộp bài. Matching Information · '+points+'/4 · Bài '+run+' · Lượt '+history.at(-1).round+'. Giảng viên nhấn vào đây để xem bài đã nộp.';
    await homework.append(tx,binding,'mi2:'+request,'status',{text,link:points===null?'':homework.teacherUrl(scope),runNo:run,code,version:originalVersion});
   }
   return read(s,tx);
  });
  if(action==='check')pool.wake();
  return result;
 }
 async function supportDraft(s){
  if(!await selected(s))return null;
  const d=await row(db,s);
  return {runNo:d?.run_no||1,revision:d?.revision||0,body:d?.body||{}};
 }
 return {flag:'mi2',supportDraft,compressionReview:compressionReview(db,code,version,selected),read,change,selected,start:()=>pool.start(),close:()=>pool.close(),
 async guardLegacy(tx,s){if(s.code===code){await lock(tx,s);if(await exists(tx,s))fail(409)}},
 bind(router,resolve,teacher=false){
  const path=teacher?'/teacher/work/:classId/:studentRef/mi2':'/mi2';
  const wrap=write=>async(q,r,next)=>{
   try{
    r.set('Cache-Control','private, no-store');
    const {scope,assertCurrent,support}=await resolve(q,r);
    await assertCurrent?.();
    if(write&&originalVersion&&(q.body?.owner!==scope.ownerId||q.body?.course!==scope.courseId))fail(409);
    const data=write?await change(scope,q.body):await read(scope);
    await assertCurrent?.();
    if(teacher){
     const rows=await db.query('SELECT *,finished_at>deadline_at AS expired FROM '+checks+' WHERE '+where+' ORDER BY run_no,round,retry',args(scope));
     data.state.checks=rows.rows.map(c=>({run:c.run_no,round:c.round,retry:c.retry,values:ids.map(id=>c.answers[id]),kinds:ids.map(id=>c.manual?.[id]?.kind||c.carry?.[id]?.kind||(!c.expired&&c.result?.[id]?.kind)||'pending')}));
    }
    r.json({...data,support,readonly:teacher});
   }catch(e){if(e.message==='MI2')return r.status(e.status).json({error:'MI2'});next(e)}
  };
  router.get(path,wrap(false));if(!teacher)router.post(path,wrap(true));
 }};
}
