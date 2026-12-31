// Gắn vào router K67 đã đăng nhập. Học viên, lớp luôn lấy từ phiên, không từ nội dung gửi lên.
import {compressionReview} from './review.mjs';
import {createHash} from 'node:crypto';
import {code,version,legacyVersion,refIds,textIds,groups,resolveMark,secret,mergeDraft,emptyBody,inspectWeb,fail} from './lesson.mjs';
import {loadChecks,startCheck,insertCheck,groupView,checkHistory,passed,verdictFor} from './checks.mjs';
import {draftView,attemptView,numbered,submissions,sameWork,publicLesson} from './view.mjs';
import {createGrader} from './grade.mjs';
import {createJudge} from './judge.mjs';
import {createPool} from './pool.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:1)):x);

/** Ai vào bản mới: đã có bài ở bản mới thì ở lại; đã có dữ liệu bản cũ thì ở bản cũ; còn lại theo lớp được bật. */
export function createScope({db,courses=[],accounts=[],eligible}){
 const enabled=new Set(courses),pilot=new Set(accounts.map(x=>JSON.stringify([x.courseId,x.ownerId])));
 const has=async(tx,s,tables,v)=>(await tx.query(tables.map(t=>`SELECT 1 FROM reading_listening67.${t} WHERE ${where}`).join(' UNION ALL ')+' LIMIT 1',[s.ownerId,s.courseId,code,v])).rows.length>0;
 const old=async(tx,s)=>(await tx.query(['web_draft','web_attempt','web_draft_archive'].map(t=>
  'SELECT 1 FROM reading_listening67.'+t+' WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version<>$4').join(' UNION ALL ')+' LIMIT 1',[s.ownerId,s.courseId,code,version])).rows.length>0;
 async function selected(s,tx=db){
  if(s?.code!==code||!s.ownerId||!s.courseId||![legacyVersion,version].includes(s.version))return false;
  if(await has(tx,s,['web_draft'],version))return true;
  if(await old(tx,s))return false;
  return enabled.has(s.courseId)||pilot.has(JSON.stringify([s.courseId,s.ownerId]))||!!(await eligible?.(s.courseId));
 }
 const lock=(tx,s)=>tx.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[code,JSON.stringify([s.ownerId,s.courseId])]);
 return {selected,
  // Hai cửa ghi khóa cùng một chỗ, nên một học viên không thể có dữ liệu ở cả hai bản.
  async guardLegacy(tx,s){if(s.code!==code)return;await lock(tx,s);if(await has(tx,s,['web_draft'],version))fail('LESSON_VERSION_CHANGED',409)},
  async guard(tx,s){await lock(tx,s);if(await old(tx,s)||!await selected(s,tx))fail('LESSON_VERSION_CHANGED',409)}};
}

export function namesRuntime(ctx,{courses,accounts,eligible,gateway=null,docs,maxParallel}){
 const {db,createReading67WebStore,createReading67WebWorker,journal=null,onError=()=>{}}=ctx;
 if(!['started','submitted','status'].every(k=>typeof docs?.[k]==='function'))throw Error('MN2_DOCS_REQUIRED');
 const scope=createScope({db,courses,accounts,eligible}),grader=createGrader();
 // Chưa có cổng AI: mọi ô thành "chờ kiểm", học viên vẫn làm hết bài.
 const judge=gateway?createJudge(gateway):async cells=>({cells:Object.fromEntries(cells.map(c=>[c.id,{kind:'pending'}])),meta:{errors:['AI_OFF']}});
 const pool=createPool({db,judge,maxParallel,onError});
 const work=(tx,s)=>tx.query(`SELECT body,revision,run_no FROM reading_listening67.web_draft WHERE ${where}`,[s.ownerId,s.courseId,code,version]).then(r=>r.rows[0]);
 async function attempts(tx,s){
  const {rows}=await tx.query(`SELECT id AS "attemptId",run_no AS "runNo",draft_revision AS "draftRevision",snapshot,created_at AS "createdAt" FROM reading_listening67.web_attempt WHERE ${where}`,[s.ownerId,s.courseId,code,version]);
  return numbered(rows);
 }
 async function beforeSubmit(tx,s){
  await scope.guard(tx,s);
  const draft=await work(tx,s),a=draft.body.answers||{},mine=(await attempts(tx,s)).filter(x=>x.runNo===draft.run_no),last=mine.at(-1);
  if(last?.draftRevision===draft.revision)return;
  if(last?.final)fail('ATTEMPTS_USED',409);
  if(!inspectWeb(a).completeness.eligible_for_grading)fail('INCOMPLETE',422,inspectWeb(a).completeness);
  if(last){if(sameWork(a,last.snapshot.answers))fail('NO_CHANGE',409);return}
  const rows=await loadChecks(tx,s);
  for(const group of Object.keys(groups))if(!passed(rows,draft.run_no,group,a))fail('CHECK_REQUIRED',422,{group});
 }
 // Ô nén bị sửa sau lần kiểm được chấm ở nền. Điểm chính không phải chờ.
 async function afterSubmit(tx,s,attemptId){
  const row=(await tx.query('SELECT snapshot,run_no FROM reading_listening67.web_attempt WHERE id=$1',[attemptId])).rows[0];
  const checks=await loadChecks(tx,s);
  if(!checks.some(r=>r.attempt_id===attemptId)){
   const rest=textIds.filter(id=>!verdictFor(checks,row.run_no,id,row.snapshot.answers[id]));
   if(rest.length){
    await insertCheck(tx,s,{runNo:row.run_no,group:'submit',round:checks.filter(r=>r.run_no===row.run_no&&r.group_key==='submit').length+1,attemptId,
     answers:Object.fromEntries(rest.map(id=>[id,row.snapshot.answers[id]])),carry:{},assess:rest});
    tx.afterCommit?.(()=>pool.wake());
   }
  }
  await docs.submitted(tx,s,attemptId);
 }
 let store=createReading67WebStore({db,grader,jobScope:{code,version},beforeSubmit,afterSubmit,resultSummary:r=>r?.grading?.summary??null,
  beforeWrite:async(tx,s)=>{await scope.guard(tx,s);await docs.started(tx,s,(await work(tx,s)).run_no)}});
 const worker=createReading67WebWorker({store,grader,onError});
 if(typeof journal?.observe==='function')store=journal.observe(store);

 async function state(s,teacher=false){
  const [draft,checks,done]=await Promise.all([store.draft(s),loadChecks(db,s),attempts(db,s)]);
  const answers=draft.body.answers||{},trace=journal?.context?.(s,draft.runNo);
  return {version,teacher,draft:draftView(draft),submissions:submissions(done,draft.runNo),docs:await docs.status(s),
   checks:Object.fromEntries(Object.keys(groups).map(g=>[g,groupView(checks,draft.runNo,g,answers,teacher)])),
   history:done.map(a=>attemptView(a,checks,teacher)).reverse(),historySpeeches:done.length||teacher?secret.speeches:null,...(teacher?{checkHistory:checkHistory(checks)}:{}),...(trace?{readingJournal:trace}:{})};
 }
 /** Ghi nháp có biên nhận: gửi lại sau khi rớt mạng không ghi hai lần. */
 async function write(s,input,change){
  const {baseRevision,mutationId}=input;
  if(!uuid(mutationId)||!Number.isSafeInteger(baseRevision)||baseRevision<0)fail('REQUEST_INVALID',400);
  const prior=await store.draft(s),before={...emptyBody(),...prior.body},body=change(before);
  if(prior.revision!==baseRevision){
   const known=(await db.query(`SELECT response FROM reading_listening67.web_mutation WHERE ${where} AND mutation_id=$5`,[s.ownerId,s.courseId,code,version,mutationId])).rows[0];
   if(known?.response.revision===prior.revision&&prior.revision===baseRevision+1&&canonical(body)===canonical(before))return state(s);
   fail('DRAFT_REVISION_CONFLICT',409,{serverRevision:prior.revision});
  }
  await store.save(s,{body,baseRevision,mutationId});
  return state(s);
 }
 function bind(router,resolve,teacher=false){
  const root=(teacher?'/teacher/work/:classId/:studentRef':'')+'/mn2';
  const handle=(method,path,fn)=>router[method](root+path,async(q,r,next)=>{
   r.set('Cache-Control','private, no-store');
   try{
    const user=await resolve(q,r),own=user.scope,active=await scope.selected(own);
    if(path==='/version')return r.json({ok:true,active,version:active?version:null});
    if(!active)fail('DENIED',403);
    const s={ownerId:own.ownerId,courseId:own.courseId,code,version};
    const context=createHash('sha256').update(JSON.stringify([s.ownerId,s.courseId,version])).digest('hex');
    // Tab còn mở của học viên trước không ghi được vào hồ sơ học viên sau.
    if(path!=='/state'&&q.query.context!==context)fail('DENIED',403);
    const value=await fn(s,q.body||{});
    await user.assertCurrent?.();
    r.json({ok:true,context,...value});
   }catch(e){next(e)}
  });
  handle('get','/version');
  handle('get','/state',async s=>({lesson:publicLesson,...await state(s,teacher)}));
  if(teacher)return;
  handle('get','/progress',async s=>{const x=await state(s);return {checks:x.checks,submissions:x.submissions,history:x.history,docs:x.docs,revision:x.draft.revision}});
  handle('put','/draft',(s,b)=>{if(b.version!==version)fail('LESSON_VERSION_CHANGED',409);return write(s,b,prior=>mergeDraft(b,prior))});
  handle('post','/mark',(s,b)=>write(s,b,prior=>{
   const hits=resolveMark(b);
   if(!hits.length)fail('NAME_NOT_MATCHED',422,{person:b.person});
   return {...prior,answers:{...prior.answers,...Object.fromEntries(hits.map(i=>[refIds[i],'x']))}};
  }));
  handle('post','/unmark',(s,b)=>write(s,b,prior=>{
   if(!Number.isInteger(b.ref)||!refIds[b.ref])fail('MARK_INVALID',400);
   const answers={...prior.answers};delete answers[refIds[b.ref]];return {...prior,answers};
  }));
  handle('post','/check',async(s,b)=>{
   if(!uuid(b.requestId)||!Number.isSafeInteger(b.revision))fail('REQUEST_INVALID',400);
   await startCheck(db,s,{group:b.group,revision:b.revision,requestId:b.requestId,guard:scope.guard,wake:pool.wake});
   return state(s);
  });
  handle('post','/submit',async(s,b)=>{
   if(!uuid(b.requestId)||!Number.isSafeInteger(b.revision))fail('REQUEST_INVALID',400);
   const {attemptId}=await store.submit(s,{requestId:b.requestId,revision:b.revision});
   return {attemptId,...await state(s)};
  });
  handle('post','/reset',async(s,b)=>{
   if(!uuid(b.mutationId)||!Number.isSafeInteger(b.baseRevision))fail('REQUEST_INVALID',400);
   await store.reset(s,{baseRevision:b.baseRevision,mutationId:b.mutationId});
   return state(s);
  });
 }
 async function supportDraft(s){
  if(!await scope.selected(s))return null;
  const d=await work(db,s);
  return {runNo:d?.run_no||1,revision:d?.revision||0,body:d?.body||{}};
 }
 return {flag:'mn2',supportDraft,bind,version,compressionReview:compressionReview(db,code,version,scope.selected),selected:scope.selected,guardLegacy:scope.guardLegacy,pool,
  worker:{start(){worker.start();pool.start()},async close(){await worker.close();await pool.close()},tick:worker.tick}};
}
/** Bản mới hỏng cấu hình hoặc thiếu bảng: chỉ bài này báo lỗi, các bài khác vẫn chạy. */
export function unavailableRuntime({db}){
 const scope=createScope({db});
 return {flag:'mn2',version,selected:scope.selected,guardLegacy:scope.guardLegacy,worker:{start(){},async close(){}},
  bind(router,resolve,teacher=false){
   const root=(teacher?'/teacher/work/:classId/:studentRef':'')+'/mn2';
   router.get(root+'/version',async(q,r,next)=>{try{const active=await scope.selected((await resolve(q,r)).scope);r.set('Cache-Control','private, no-store').json({ok:true,active,version:active?version:null})}catch(e){next(e)}});
   router.all(root+'/:path',(_q,_r,next)=>{try{fail('LESSON_UNAVAILABLE',503)}catch(e){next(e)}});
  }};
}
