import test from 'node:test';
import assert from 'node:assert/strict';
import {createReading67Homework} from '../src/reading-listening67/web-homework.js';
import {createReading67HomeworkOwner} from '../src/reading-listening67/web-homework-owner.js';
import {createReading67OwnerSource} from '../src/reading-listening67/web-owner-source.js';
import {googleRetryAfterAt, homeworkRetrySeconds, withRetryAfter} from '../src/reading-listening67/google-retry-after.js';
import {googleRetryAfterAt as fromCta} from '../src/reading-listening67/classroom-cta-google.js';

const now=Date.UTC(2026,11,23,1,2,3,100);
const metadata={code:'fixture',version:'v1'};
const binding={owner_id:'a',course_id:'1',assignment_code:'fixture',content_version:'v1'};
test('same parser for CTA and Homework, dates round up and never shorten local delay',()=>{
 assert.equal(fromCta,googleRetryAfterAt);
 for(const [input,delay] of [[' 120 ',120],['0',60],['9',60],['',60],[undefined,60],['nonsense',60],['9'.repeat(400),60],
  [new Date(now-60000).toUTCString(),60],[new Date(now+120000).toUTCString(),120]]){
  assert.equal(homeworkRetrySeconds(60,input,now),delay);
 }
 for(const status of [403,404,500,502]){
  const e=new Error();
  assert.equal(withRetryAfter(e,{status,headers:new Headers({'retry-after':'120'})}),e);
  assert.equal(e.retryAfter,undefined);
 }
 assert.equal(withRetryAfter(new Error(),{status:429}).retryAfter,undefined);
});
async function run(owner,attempts=0){
 let result;
 const db={transaction:fn=>fn(db),query:async(sql,values)=>{
  if(sql.startsWith('SELECT j.'))return {rows:[{id:'job',binding_id:'b',kind:'status',attempts}]};
  if(sql.includes('SET status=$3'))result=values.slice(2);
  else if(sql.includes('web_homework_binding WHERE id'))return {rows:[binding]};
  else assert.match(sql,/SET status='processing'/);
  return {rows:[{id:'job'}]};
 }};
 const service=createReading67Homework({db,owner,metadata,docs:{},pageBase:'https://example.test/',clock:()=>now});
 assert.equal(await service.once(),true);
 return result;
}
test('mapping direct, owner source and Classroom keep delays without an extra request',async()=>{
 const student={public_id:'a',erp_course_class_id:'1',erp_student_contact_id:'c',status:'approved',source_state:'active'};
 for(const status of [429,503])for(const route of ['mapping','source','classroom']){
  let calls=0;
  const fetcher=async()=>{calls++;return new Response(null,{status,headers:{'Retry-After':'120'}});};
  const params={url:'https://example.test',fetcher,metadata,auth:{getAccessToken:async()=>'test'}};
  if(route==='source')params.ownerSource=createReading67OwnerSource({...params,context:{snapshot:async()=>({students:[student],memberships:[student]})},allowedClassIds:['1']});
  if(route==='classroom')params.ownerSource={member:async()=>({courseId:'classroom'})};
  assert.deepEqual(await run(createReading67HomeworkOwner(params)),['pending',route==='classroom'?'HOMEWORK_HTTP_'+status:'OWNER_SOURCE_UNAVAILABLE',120]);
  assert.equal(calls,1);
 }
});
test('job preserves backoff, hard stops, missing and unrelated failures',async()=>{
 for(const [code,attempts,retryAfter,delay,status='pending'] of [
  ['DOC_HTTP_429',0,'120',120],['DOC_HTTP_429',1,'120',300],['DOC_HTTP_503',2,'120',900],
  ['DOC_HTTP_429',4,'120',3600],['DOC_HTTP_429',0,new Date(now+121000).toUTCString(),121],
  ['DOC_HTTP_403',0,'120',2,'blocked'],['OWNER_MISMATCH',0,'120',2,'blocked'],
  ['HOMEWORK_NOT_FOUND',0,'720',300],['DOC_RETRY',0,'120',2],['DOC_TIMEOUT',0,undefined,60]
 ]){
  const owner={resolve:async()=>{throw Object.assign(new Error(code),{code,retryAfter});}};
  assert.deepEqual(await run(owner,attempts),[status,code,delay]);
 }
});
