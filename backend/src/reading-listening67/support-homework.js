import {lib,readProgress67,runStep,clipData, supportKey} from './support67.js';
import {materialsAuthority} from './materials-support.js';
import {createReading67Postgres} from './web-postgres.js';
import {createLearnerSupportReader,latestCompleteK67Policy} from './learner-support-reader.js';
let db,reader;
function connections(){
 if(!db){
  const {K67_PROGRESS_DB,K67_CLASSIFICATION_DB}=process.env;
  if(!K67_PROGRESS_DB||!K67_CLASSIFICATION_DB)throw Error('K67_DB_MISSING');
  db=createReading67Postgres({connectionString:K67_PROGRESS_DB,max:2});
  reader=createLearnerSupportReader(createReading67Postgres({connectionString:K67_CLASSIFICATION_DB,readOnly:true,max:2}),{useTeacherDecisions:true});
 }
}
export function addSupport(router,{content,identity,store,route,scope}){
 const pack=lib?.match(content);
 if(!pack)return;
 connections();
 async function resolve(q){
  const person=q.webIdentity;
  const a=person.classroomHomework?person[materialsAuthority]:{classId:person.courseId,studentRef:person.ownerId};
  if(!a?.classId||!a.studentRef)throw Error('K67_IDENTITY');
  const member=await identity.member(a.classId,a.studentRef);
  if(member.ownerId!==a.studentRef||String(member.courseId)!==String(a.classId)||!member.erpId)throw Error('K67_MEMBER');
  const draft=await store.draft(scope(q));
  const subjects=[person.courseId,person.ownerId,member.erpId,draft.runNo||1];
  const id=supportKey(subjects,pack);
  const prior=(await db.query('SELECT state FROM k67_support_progress WHERE scope=$1',[id])).rows[0]?.state;
  if(!prior&&(draft.revision>0||draft.savedAt))return null;
  if(prior?.started!=null)return subjects;
  const decision=await reader({test:latestCompleteK67Policy,classId:String(member.courseId),contactId:member.erpId});
  if(!['needs_support','standard','pending'].includes(decision.decision))throw Error('K67_CLASSIFICATION');
  return decision.decision==='needs_support'?subjects:null;
 }
 router.post('/support67',route(async(q,r)=>{
  r.set('Cache-Control','no-store');
  const who=await resolve(q);
  if(!who)return r.json({enabled:false});
  const result=await db.transaction(tx=>runStep(tx,who,pack,q.body.action==='audio'?{action:'inspect'}:q.body,Date.now()));
  return r.json(q.body.action==='audio'?clipData(pack,q.body.key,result):{enabled:true,optional:pack.legacy,...result});
 }));
 router.use((q,r,next)=>{
  if(!['/lesson','/draft','/submit'].includes(q.path))return next();
  resolve(q).then(async who=>{
   if(who){
    r.set('Cache-Control','no-store');
    const result=await db.transaction(tx=>runStep(tx,who,pack,{action:'inspect'},Date.now()));
    if(!pack.legacy&&!['done','expired'].includes(result.stage)){
     if(q.path==='/lesson')return r.json({ok:true,identity:q.webIdentity,prepare67:true});
     return r.status(409).json({error:'Hãy hoàn thành phần ôn trước khi làm bài.'});
    }
    q.support67={gloss67:pack.gloss,transfer67:pack.legacy,progress67:result.stage};
   }
   next();
  }).catch(next);
 });
}


export async function teacherReport67(content,p,draft,identity){
 const pack=lib?.match(content);
 if(!pack)return {};
 const member=await identity.member(p.rosterClassId,p.rosterStudentRef);
 if(member.ownerId!==p.rosterStudentRef||String(member.courseId)!==String(p.rosterClassId)||!member.erpId)return {};
 const supportReport67=await readProgress67(db,[p.classId,p.studentRef,member.erpId,draft.runNo||1],pack,Date.now());
 await p.assertCurrent?.();
 return supportReport67?{supportReport67}:{};
}
