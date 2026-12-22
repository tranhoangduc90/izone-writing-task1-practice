// Configuration belongs to the restricted K67 lesson config. No browser or environment overrides.
import {code,lesson} from './lesson.mjs';
import {sharedGateway} from './shared.mjs';
import {quotaGateway} from './quota.mjs';
export function rollout({db,config,content,send}){
 const plan=config.sentenceCompletion;
 if(!plan||plan.mode==='off')return null;
 const allowed=new Set(config.allowedClassIds.map(String));
 const pick=a=>{
  if(!Array.isArray(a)||a.some(v=>typeof v!=='string'||!allowed.has(v)))throw Error('SC3_SCOPE');
  return [...new Set(a)];
 };
 const courses=pick(plan.courses),resumeCourses=pick(plan.resumeCourses??[]);
 if(content.code!==code||content.version!==lesson.version||!config.homework?.enabled||
   (!courses.length&&!resumeCourses.length)||!['review','capped','shared'].includes(plan.mode))throw Error('SC3_CONFIG');
 if(plan.mode==='review')return {courses,resumeCourses,reviewOnly:true};
 if(plan.mode==='shared')return {courses,resumeCourses,gateway:sharedGateway({db,config,courses})};
 if(typeof send!=='function'||typeof plan.batch!=='string'||plan.batch.startsWith('reading67-sc3-202612'))throw Error('SC3_TRANSPORT');
 const gateway=quotaGateway({db,batch:plan.batch,transport:send,eligible:async({job})=>{
  const q=await db.query("SELECT a.course_id FROM reading_listening67.web_job j JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id WHERE j.id=$1 AND j.status='processing' AND j.lease_until>now() AND a.assignment_code=$2 AND a.content_version=$3",[job,code,lesson.version+'-sc3']);
  return q.rows.length===1&&courses.includes(String(q.rows[0].course_id));
 }});
 return {courses,resumeCourses,gateway};
}