// Bind inside the authenticated K67 router. Scope is never taken from a request body.
import {createHash} from 'node:crypto';
import {code,lesson,version,fail} from './lesson.mjs';
import {createGrader,beforeSubmit} from './grade.mjs';
import {uuid,draftView,expose,mutator} from './operations.mjs';
import {boundedGrader} from './bounded.mjs';
import {createJudge} from './semantic.mjs';
export function sentenceRuntime(ctx,{courses,accounts=[],resumeCourses=[],gateway,docs,reviewOnly=false}){
 const {db,createReading67WebStore,createReading67WebWorker}=ctx;
 const resume=new Set(resumeCourses),enabled=new Set(courses),pilot=new Set(accounts.map(x=>JSON.stringify([x.courseId,x.ownerId])));
 if((!enabled.size&&!pilot.size&&!resume.size)||
    (reviewOnly!==true&&typeof gateway?.forJob!=='function'&&!['reserve','post','record'].every(k=>typeof gateway?.[k]==='function'))||
    !['enqueue','status'].every(k=>typeof docs?.[k]==='function'))throw Error('SC3_SERVICES_REQUIRED');
 const judge=reviewOnly===true||gateway.forJob?null:createJudge(gateway);
 const original=createGrader({...ctx,reviewOnly:reviewOnly===true,async judge(input,job,leaseToken){
  if(reviewOnly===true)return {kind:'pending',guide:true,source:'ungraded',hint:'Phần nén chờ kiểm tra. Em không cần nộp lại.'};
  try{const assess=judge??createJudge(gateway.forJob(job,leaseToken));return {...await assess(input),source:'ai'}}
  catch{return {kind:'pending',guide:true,source:'ungraded',hint:'Cần kiểm tra thêm. Em chưa phải sửa ô này.'}}
 }});
 const grader=gateway?.once&&!reviewOnly?boundedGrader(ctx,original,gateway.once):original;
 async function selected(s,tx=db){
  if(s?.code!==code||![lesson.version,version].includes(s.version)||!s.ownerId)return false;
  if(!enabled.has(s.courseId)&&!pilot.has(JSON.stringify([s.courseId,s.ownerId]))){
   if(!resume.has(s.courseId))return false;
   const prior=await tx.query('SELECT 1 FROM reading_listening67.web_draft WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4 AND revision>0',[s.ownerId,s.courseId,code,version]);
   if(!prior.rows.length)return false;
  }
  const where='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
  const query=['web_draft','web_attempt','web_draft_archive'].map(t=>'SELECT 1 FROM reading_listening67.'+t+' WHERE '+where).join(' UNION ALL ');
  return !(await tx.query(query+' LIMIT 1',[s.ownerId,s.courseId,code,lesson.version])).rows.length;
 }
 async function lockVersion(tx,s){
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[code,JSON.stringify([s.ownerId,s.courseId])]);
 }
 async function guardLegacy(tx,s){
  if(s.code!==code)return;
  await lockVersion(tx,s);
  const exists=await tx.query('SELECT 1 FROM reading_listening67.web_draft WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4',[s.ownerId,s.courseId,code,version]);
  if(exists.rows.length)fail('LESSON_VERSION_CHANGED',409);
 }
 async function guard(tx,s){
  await lockVersion(tx,s);
  if(!await selected(s,tx))fail('LESSON_VERSION_CHANGED',409);
 }
 const store=createReading67WebStore({db,grader,jobScope:{code,version},beforeWrite:guard,
  beforeSubmit:async(tx,s)=>{await guard(tx,s);await beforeSubmit(tx,s)},
  afterSubmit:(tx,s,id)=>docs.enqueue(tx,s,id),afterBoundedFinish:(tx,s,id)=>docs.enqueue(tx,s,id),resultSummary:r=>r.grading.summary});
 const worker=createReading67WebWorker({store,grader,passLease:true,onError:ctx.onError});
 const mutate=mutator(db,store);
 async function present(s,a){
  const result=expose(a);
  if(a.bounded&&a.status!=='done'){
   return {...result,score:null,docs:'queued',reviewPending:!!a.reviewPending,nextUpdate:a.nextUpdate};
  }
  if(result.cards&&result.cards.some(c=>c.rows.some(r=>r.kind==='pending')))result.mode='review';
  result.docs=await docs.status(s,a.attemptId);
  return result;
 }
 function bind(router,resolve,teacher=false){
  const root=teacher?'/teacher/work/:classId/:studentRef/sc3':'/sc3';
  function handle(method,path,fn){
   router[method](root+path,async(q,r,next)=>{
    r.set('Cache-Control','private, no-store');
    try{
     const user=await resolve(q,r),scope=user.scope;
     const active=await selected(scope);
     if(path==='/version')return r.json({active,version:active?version:null});
     if(!active)fail('DENIED',403);
     const s={ownerId:scope.ownerId,courseId:scope.courseId,code,version};
     const key=createHash('sha256').update(JSON.stringify([s.ownerId,s.courseId,version])).digest('hex');
     if(path!=='/state'&&q.query.context!==key)fail('DENIED',403);
     const response=await fn(s,q.body||{},q.params,key);
     await user.assertCurrent?.();
     r.json(response);
    }catch(e){
     if(e.status&&e.status<500)return r.status(e.status).json({error:e.code||'DENIED'});
     next(e);
    }
   });
  }
  handle('get','/version',()=>null);
  handle('get','/state',async(s,b,p,context)=>{
   const list=(await store.history(s)).reverse(),history=[];
   for(const item of list)history.push(await present(s,await store.attempt(s,item.attemptId)));
   return {...draftView(await store.draft(s)),context,version,teacher,history,previousHistory:[]};
  });
  handle('get','/attempt/:id',async(s,b,{id})=>{
   if(!uuid(id))fail('ID');
   return present(s,await store.attempt(s,id));
  });
  if(teacher)return;
  handle('put','/draft',(s,b)=>mutate(s,b,false));
  handle('post','/check',(s,b)=>mutate(s,b,true));
  handle('post','/submit',async(s,{revision,requestId})=>{
   if(!uuid(requestId)||!Number.isSafeInteger(revision))fail('REQUEST');
   return present(s,await store.submit(s,{requestId,revision}));
  });
 }
 async function supportDraft(s){
  if(!await selected(s))return null;
  return store.draft({...s,version});
 }
 return {bind,worker,version,selected,guardLegacy,supportDraft,reviews:store.reviews};
}