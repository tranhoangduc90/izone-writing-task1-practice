import {enrollmentPolicy,recordEntry,reportEntry,ruleFor} from './delivery67.mjs';
import {homeworkEnabled} from './rollout67.mjs';
import {lib,readProgress67,runStep,clipData,supportKey,SupportError} from './support67.js';
import {materialsAuthority} from './materials-support.js';
import {createReading67Postgres} from './web-postgres.js';
import {createLearnerSupportReader,latestCompleteK67Policy} from './learner-support-reader.js';
import {WebGradingError} from './web-grader.js';

let databases;
function connections(){
 if(!databases){
  const {K67_PROGRESS_DB,K67_CLASSIFICATION_DB}=process.env;
  if(!K67_PROGRESS_DB||!K67_CLASSIFICATION_DB)throw Error('K67_DB_MISSING');
  const db=createReading67Postgres({connectionString:K67_PROGRESS_DB,max:2});
  const projection=createReading67Postgres({connectionString:K67_CLASSIFICATION_DB,readOnly:true,max:2});
  databases={db,reader:createLearnerSupportReader(projection,{useTeacherDecisions:true})};
 }
 return databases;
}

export function activeDraft(draft){
 // A blank reset has a positive revision and saved_at. It is not an old answer.
 const b=draft.body||{};
 return draft.runNo===1&&draft.revision>0 || !!(b.notes||b.annotations?.length||b.flags?.length||
   Object.values(b.answers||{}).some(value=>String(value).trim()));
}
async function readState(db,id){
 return (await db.query('SELECT state FROM k67_support_progress WHERE scope=$1',[id])).rows[0]?.state;
}

const selectedMode=state=>state.mode==='unavailable'?undefined:state.mode==='review';
async function pinMode({db,reader},member,subjects,pack,draft,enabled,enter,person){
 // Pin once on entry, even if the student first enters in standard mode.
 // Never write a decision during a teacher read or use the classifier on a prior run.
 const key=supportKey([...subjects,'entry'],pack);
 const prior=await readState(db,key);
 if(prior)return selectedMode(prior);
 if(await readState(db,supportKey(subjects,pack)))return true;
 if(activeDraft(draft))return undefined;
 const rule=ruleFor(pack);
 let delivery=enter?await enrollmentPolicy(pack,person,member,rule,Date.now(),draft.runNo||1):undefined;
 if(delivery&&rule.mode==='observe'){
  reportEntry('k67_delivery_observed',pack,delivery.reason,{...delivery.receipt,legacy:enabled});
  delivery=undefined;
 }
 if(delivery && delivery.reason!=='verified'){
  if(!enter)return undefined;
  return selectedMode(await recordEntry(db,key,delivery.reason,pack,delivery.receipt));
 }
 if(!enabled&&!delivery)return undefined;
 const subject={test:latestCompleteK67Policy,classId:String(member.courseId),contactId:member.erpId};
 let result;
 try{result=await reader(subject,{signal:AbortSignal.timeout(2500)})}
 catch(error){
  if(!delivery)throw error;
  return selectedMode(await recordEntry(db,key,'classification_unavailable',pack,delivery.receipt));
 }
 if(!result||result.classId!==subject.classId||result.contactId!==subject.contactId||result.test!==subject.test||
    !['needs_support','standard','pending'].includes(result.decision)){
  if(!delivery)throw Error('K67_CLASSIFICATION');
  return selectedMode(await recordEntry(db,key,'classification_invalid',pack,delivery.receipt));
 }
 if(delivery && enter)return selectedMode(await recordEntry(db,key,result.decision,pack,delivery.receipt));
 const review=result.decision==='needs_support';
 if(!enter)return review;
 await db.query('INSERT INTO k67_support_progress(scope,state) VALUES($1,$2) ON CONFLICT DO NOTHING',
   [key,{mode:review?'review':'ordinary'}]);
 return (await readState(db,key)).mode==='review';
}

async function resolve(q,{content,identity,store,scope,support67Stores,sc3},enteringV2=false){
 const pack=lib?.match(content,true);
 if(!pack)return null;
 const person=q.webIdentity;
 const a=person.classroomHomework?person[materialsAuthority]:{classId:person.courseId,studentRef:person.ownerId};
 // A verified, unmapped Classroom copy has no ERP identity to classify.
 if(!a&&person.classroomHomework)return null;
 if(!a?.classId||!a.studentRef)throw new WebGradingError('STUDENT_ACCESS_DENIED',403);
 const studentScope=scope(q);
 const draft=await sc3?.supportDraft?.(studentScope)??await store.draft(studentScope);
 if(draft.contentVersion&&draft.contentVersion!==pack.version&&(!enteringV2||activeDraft(draft)))return null;
 const practice=['mn2','mi2'].includes(sc3?.flag)&&!person.classroomHomework&&identity.enrollment?.member;
 const member=practice?await identity.enrollment.member(a.classId,a.studentRef):await identity.member(a.classId,a.studentRef);
 if(practice&&person.erpId!==member.erpId)throw new WebGradingError('STUDENT_ACCESS_DENIED',403);
 if(member.ownerId!==a.studentRef||String(member.courseId)!==String(a.classId)||!member.erpId)
   throw new WebGradingError('STUDENT_ACCESS_DENIED',403);
 const subjects=[person.courseId,person.ownerId,member.erpId,draft.runNo||1];
 const services=support67Stores??connections();
 const enabled=homeworkEnabled(lib,content,person,a.classId);
 const enter=q.path==='/lesson'||q.path==='/support67';
 const selected=await pinMode(services,member,subjects,pack,draft,enabled,enter,person);
 if(selected!==undefined)q.mode67=selected?'needs_support':'standard';
 if(!selected)return null;
 return {db:services.db,subjects,pack,run:supportKey(subjects,pack)};
}

export async function entryMode67(q,options){
 await resolve(q,options,true);
 return q.mode67;
}

export async function requireMain67(q,options){
 const who=await resolve(q,options);
 if(!who)return;
 const {db,subjects,pack,run}=who;
 const result=await db.transaction(tx=>runStep(tx,subjects,pack,{action:'inspect'},Date.now()));
 if(!pack.legacy&&!['done','expired'].includes(result.stage))return {prepare67:true,run67:run};
 return {gloss67:pack.gloss,transfer67:pack.legacy,progress67:result.stage,run67:run};
}

export function addSupport(router,options){
 const {content,route}=options;
 if(!lib?.match(content,true))return;
 router.post('/support67',route(async(q,r)=>{
  r.set('Cache-Control','no-store');
  const who=await resolve(q,options);
  if(!who)return r.json({enabled:false});
  const {db,subjects,pack,run}=who;
  const input=q.body;
  if(!input||input.run67!==run)throw new SupportError('Lượt ôn đã thay đổi. Mở lại bài từ lớp.');
  const result=await db.transaction(tx=>runStep(tx,subjects,pack,input.action==='audio'?{action:'inspect'}:input,Date.now()));
  return r.json(input.action==='audio'?clipData(pack,input.key,result):{enabled:true,optional:pack.legacy,...result});
 }));
 router.use((q,r,next)=>{
  if(!['/lesson','/draft','/submit','/sc3/state','/sc3/draft','/sc3/check','/sc3/submit','/mi2','/mn2/state','/mn2/check','/mn2/submit','/mn2/draft','/mn2/mark','/mn2/unmark','/mn2/reset','/learner-v2/submit'].includes(q.path))return next();
  requireMain67(q,options).then(result=>{
   if(result){
    r.set('Cache-Control','no-store');
    if(result.prepare67){
     if(q.path==='/lesson')return r.json({ok:true,identity:q.webIdentity,...result});
     return r.status(409).json({error:'RELOAD_SUPPORT',details:{message:'Hãy hoàn thành phần ôn trước khi làm bài.'}});
    }
    q.support67=result;
   }
   next();
  }).catch(next);
 });
}

export async function teacherReport67(content,p,draft,identity,support67Stores){
 const pack=lib?.match(content,true);
 if(!pack||draft.contentVersion&&draft.contentVersion!==pack.version)return {};
 const member=await identity.member(p.rosterClassId,p.rosterStudentRef);
 if(member.ownerId!==p.rosterStudentRef||String(member.courseId)!==String(p.rosterClassId)||!member.erpId)return {};
 const {db}=support67Stores??connections();
 const supportReport67=await readProgress67(db,[p.classId,p.studentRef,member.erpId,draft.runNo||1],pack,Date.now());
 await p.assertCurrent?.();
 return supportReport67?{supportReport67}:{};
}

export function materialsReceiptDb(stores){return (stores??connections()).db;}
