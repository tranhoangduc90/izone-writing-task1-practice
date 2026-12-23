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

import {createHomeworkSharedStatusWriter} from '../src/reading-listening67/web-homework-shared-writer.js';
import {createReading67GoogleDocs} from '../src/reading-listening67/web-homework-docs.js';

test('Docs read and write keep the server delay, no local retry',async()=>{
 const methods=[];
 const docs=createReading67GoogleDocs({getAccessToken:async()=>'test'},{fetcher:async(_url,options)=>{
  methods.push(options.method);
  return new Response(null,{status:429,headers:{'Retry-After':'120'}});
 }});
 const expected={code:'DOC_HTTP_429',retryAfter:'120'};
 await assert.rejects(docs.read('doc'),expected);
 await assert.rejects(docs.write('doc',{revisionId:'revision',requests:[]}),expected);
 assert.deepEqual(methods,['GET','POST']);
});
test('lost response and throttled readback preserve longest wait and never write twice',async()=>{
 let attempt=null,writes=0,reads=0,verified=0;
 const db={query:async(sql,args)=>{
  if(sql.startsWith('SELECT'))return {rows:[{shared_docs_attempt:attempt}]};
  assert.match(sql,/shared_docs_attempt=\$3/);
  attempt=JSON.parse(args[2]);
  return {rows:[{id:'job'}]};
 }};
 const account={role:'primary',ensureIdentity:async()=>{},read:async()=>{
  reads++;
  if(reads===2||reads===3)throw Object.assign(new Error(),{code:'DOC_HTTP_429',retryAfter:'120'});
  return {documentId:'doc',revisionId:'rev',done:reads===4};
 },write:async()=>{
  writes++;throw Object.assign(new Error(),{uncertain:true,code:'DOC_HTTP_503',retryAfter:'240'});
 }};
 const writer=createHomeworkSharedStatusWriter({db,product:'reading-homework',accounts:{primary:account},withDocumentLock:async(_,fn)=>fn()});
 const run=()=>writer({job:{id:'job',sequence:1,kind:'status',leaseId:'lease'},target:{documentId:'doc',tabId:'tab'},
  binding:{document_id:'doc',tab_id:'tab'},planWrite:doc=>({verified:doc.done,revisionId:'rev',requests:[{insertText:{location:{tabId:'tab'},text:'ok'}}]}),
  acknowledge:async()=>{verified++;}});
 for(const seconds of [240,120]){
  const start=Date.now();
  await assert.rejects(run(),error=>{
   assert.equal(error.code,'DOC_NEEDS_RECONCILIATION');
   const until=Date.parse(error.retryAfter);
   assert.ok(until>=start+seconds*1000&&until<=Date.now()+seconds*1000);
   return true;
  });
  assert.equal(writes,1);assert.equal(verified,0);assert.equal(attempt.accountRole,'primary');
 }
 await run();
 assert.deepEqual([writes,reads,verified],[1,4,1]);
});
test('CTA keeps only future deadlines and parses HTTP dates containing digits',()=>{
 for(const value of ['0','  ',null,new Date(now-60000).toUTCString()]){
  assert.equal(googleRetryAfterAt(value,now),undefined);
 }
 for(const value of ['1 Jan 2030 00:00:00 GMT','Tue, 01 Jan 2030 00:00:00 +0000']){
  assert.equal(googleRetryAfterAt(value,now),Date.UTC(2030,0,1));
 }
 assert.equal(withRetryAfter(new Error(),{status:429,headers:{}}).retryAfter,undefined);
});
test('successful write without confirmation retains no invented delay, journal optional',async()=>{
 for(const trace of [false,true]){
  const events=[];
  const capture=trace?{read:()=>events.push('read'),write:()=>events.push('write'),emit:e=>events.push(e)}:undefined;
  const account={role:'primary',ensureIdentity:async()=>{},read:async()=>({documentId:'d',revisionId:'rev'}),write:async()=>{}};
  const db={query:async()=>({rows:[{id:'job',shared_docs_attempt:null}]})};
  const writer=createHomeworkSharedStatusWriter({db,product:'listening-homework',accounts:{primary:account},withDocumentLock:async(_,fn)=>fn()});
  await assert.rejects(writer({capture,job:{kind:'status',id:'job',sequence:1,leaseId:'lease'},
   target:{documentId:'d',tabId:'tab'},binding:{document_id:'d',tab_id:'tab'},
   planWrite:()=>({verified:false,revisionId:'rev',requests:[{insertText:{location:{tabId:'tab'},text:'ok'}}]})}),e=>{
    assert.equal(e.code,'DOC_NEEDS_RECONCILIATION');
    assert.equal(e.retryAfter,undefined);
    return true;
   });
  assert.deepEqual(events,trace?['read','write','write_received','read']:[]);
 }
});
