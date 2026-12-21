import {code,version,score,makeCheck,snapshot,fail,groups} from './lesson.mjs';
import {cardsFor} from './grade.mjs';
export const uuid=x=>typeof x==='string'&&/^[0-9a-f-]{36}$/.test(x);
export const draftView=({body:b,revision})=>({revision,fields:b.answers,notes:b.annotations,flags:b.flags,checks:b.checks||{},step:b.step});
export function expose(row){
 const f=row.snapshot.answers;
 return {attemptId:row.attemptId,status:row.status,at:row.createdAt,fields:f,flags:row.snapshot.flags,
  score:score(f),cards:cardsFor(row.result),changed:row.result?.changed,mode:row.result?.mode,trialVersion:row.result?.trialVersion};
}
export function mutator(db,store){
 async function mutate(s,input,check){
  const {baseRevision,mutationId}=input;
  if(!uuid(mutationId)||!Number.isSafeInteger(baseRevision))fail('MUTATION');
  const prior=await store.draft(s);
  // Recover acknowledgement after a dropped response without replaying a stale write.
  if(prior.revision!==baseRevision){
   const receipt=(await db.query('SELECT response FROM reading_listening67.web_mutation WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4 AND mutation_id=$5',[s.ownerId,s.courseId,code,version,mutationId])).rows[0];
   if(receipt&&receipt.response.revision===prior.revision&&prior.revision===baseRevision+1)return draftView(prior);
   fail('DRAFT_REVISION_CONFLICT',409);
  }
  if(!check&&input.version!==version)fail('LESSON_VERSION_CHANGED',409);
  const body=check?prior.body:snapshot(input,prior.body);
  if(check){
   const q=input.question;
   if(typeof q!=='string'||!Object.hasOwn(groups,q))fail('QUESTION');
   body.checks??={};
   body.checks[q]=makeCheck(q,body.answers,body.checks[q]);
  }
  return draftView(await store.save(s,{body,baseRevision,mutationId}));
 }
 return mutate;
}
