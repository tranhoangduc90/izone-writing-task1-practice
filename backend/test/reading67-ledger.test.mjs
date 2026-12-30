import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createBudget,reserve,verifyLedger} from '../src/reading-listening67/web-dispatch-budget.mjs';
import {reviewDigest} from '../src/reading-listening67/web-review-case.mjs';
import {createReviewStore,queueDocument,confirmDocument} from '../src/reading-listening67/web-review-store.mjs';

const a={id:randomUUID(),owner_id:randomUUID(),course_id:'6',assignment_code:'green',content_version:'v',input_hash:'raw',grader_hash:'pin',job_id:'job'};
const j={attemptId:a.id,jobId:'job',ownerId:a.owner_id,inputHash:'raw',graderHash:'pin'};
const s={version:'v1',round:2,roundPolicy:{bounded:true}};
const budget=()=>createBudget(a,s.version);
test('durable grant, matching receipt, exact version and ordering before publication',async()=>{
 const ledger=[];
 let b=budget();
 for(let i=1;i<=2;i++){
  const e={part:'normal',validationVersion:s.version,promptHash:'c'.repeat(64),callId:randomUUID(),phase:'initial'};
  b=reserve(b,a,ledger,e);
  ledger.push({job_id:j.jobId,round_no:i,call_id:e.callId,status:'applied',phase:e.phase,prompt_hash:e.promptHash,metadata:e,has_response:true});
 }
 const run=(rows=ledger,job=j,state=s,dispatch_budget=b,replay)=>verifyLedger({
  query:async sql=>({rows:sql.includes('web_attempt')?[{...a,dispatch_budget}]:rows})
 },job,state,replay);
 await run();
 for(const state of [null,{...s,roundPolicy:null}])await assert.rejects(run(ledger,j,state),/ledger_identity/);
 await assert.rejects(run([],j,{...s,version:'other',round:0},budget()),/ledger_identity/);
 await run([{...ledger[0],status:'failed'},ledger[1]]);
 for(const change of [{ownerId:'wrong'},{inputHash:'wrong'},{graderHash:'wrong'},{jobId:'wrong'}])
  await assert.rejects(run(ledger,{...j,...change}),/ledger_/);
 for(const change of [{version:'wrong'},{roundPolicy:{bounded:false}},{round:3},{round:'2'}])
  await assert.rejects(run(ledger,j,{...s,...change}),/ledger_/);
 for(const change of [{revision:2},{identity:'changed'},{slots:b.slots.slice(1)},{slots:Array(13).fill(b.slots[0])}]){
  await assert.rejects(run(ledger,j,s,{...b,...change}),/ledger_/);
 }
 for(const change of [{has_response:false},{job_id:'other'},{call_id:'other'},{round_no:0},{status:'received'},{status:'unknown'},
   {status:'calling'},{prompt_hash:'d'.repeat(64)},{metadata:{...ledger[1].metadata,part:'human'}},
   {metadata:{...ledger[1].metadata,revisionHash:'a'.repeat(64)}}]){
  await assert.rejects(run([ledger[0],{...ledger[1],...change}]),/ledger_receipt/);
 }
 const last={...ledger[1],status:'received'},entries=[ledger[0],last],prev={...s,round:1};
 await run(entries,j,prev,b,last);
 await assert.rejects(run(entries,j,prev,b,ledger[0]),/ledger_receipt/);
 await assert.rejects(run(ledger,j,prev,b,last),/ledger_receipt/);
 await assert.rejects(run(entries,j,{...prev,comparison:true},b,last),/ledger_receipt/);
 await assert.rejects(run(entries.map(x=>({...x,status:'received'})),j,prev,b,last),/ledger_receipt/);
});
test('full approval is tied to actor, scope, revision and both independent checks',async()=>{
 const revision=reviewDigest(s),subject='assigned',last={subject,id:'ok',kind:'final',revision};
 const d={subject,actionId:'ok',revision};
 const mk=()=>({...a,dispatch_budget:{...budget(),slots:[{part:'human'},{part:'human'}]},state:s,
  review:{status:'checking',attemptId:a.id,jobId:j.jobId,holder:subject,history:[{...last}]}});
 let current=mk(),allow=true,assigned=subject;
 const store=createReviewStore({db:{},subject:()=>assigned,forPin:()=>({pins:{sha256:'pin'}})});
 store.bindAuthority(async(c,o,u)=>allow&&c===a.course_id&&o===a.owner_id&&[subject,'different'].includes(u));
 const check=(x=d)=>store.check({query:async()=>({rows:[current]})},j,x);
 assert.equal(await check(),true);
 assigned='replacement';assert.equal(await check(),false);assigned=subject;
 current.review.holder='different';
 assert.equal(await check({...d,subject:'different'}),false);
 current=mk();
 for(const edit of [{subject:'someone'},{revision:'old'},{actionId:'wrong'}])assert.equal(await check({...d,...edit}),false);
 for(const edit of [{kind:'draft'},{subject:'someone'},{id:'previous'},{revision:'old'}]){
  current=mk();Object.assign(current.review.history[0],edit);
  assert.equal(await check(),false);
 }
 for(const edit of [{status:'open'},{holder:'someone'}]){
  current=mk();Object.assign(current.review,edit);assert.equal(await check(),false);
 }
 current=mk();current.state={...s,value:{edited:true}};assert.equal(await check(),false);
 for(const p of [[],['human'],['normal','human'],['human','human','human']]){
  current=mk();current.dispatch_budget.slots=p.map(part=>({part}));assert.equal(await check(),false);
 }
 current=mk();allow=false;assert.equal(await check(),false);
});
test('no closure for stale, foreign or unverified document; exactly one after matching readback',async()=>{
 const binding={...a},doc={id:'doc',event_key:'outcome:job:v1:complete',payload:{attemptId:a.id,reviewAttempt:a.id}};
 let current={...a,review:{status:'checking',jobId:j.jobId,attemptId:a.id,revision:1,history:[]},job_status:'done'};
 let writes=0;
 const tx={query:async(sql,args)=>{
   if(sql.startsWith('SELECT data'))return {rows:[{data:current.review}]};
   if(sql.startsWith('SELECT a.*')){
    const {owner_id,course_id,assignment_code,content_version}=current;
    assert.deepEqual(args,[a.id,owner_id,course_id,assignment_code,content_version]);
    return {rows:[current]};
   }
   if(sql.includes('INSERT INTO reading_listening67.web_review_case')){
    current.review=JSON.parse(args[2]);writes++;return {rows:[{attempt_id:a.id}]};
   }
   return {rows:[]};
 }};
 for(const bad of [null,{...doc,event_key:'outcome:wrong:v1'},{...doc,payload:{attemptId:'wrong'}}]){
  current.review.status='checking';
  await queueDocument(tx,j,bad);
  assert.equal(current.review.status,'technical');
  assert.equal(current.review.documentId,null);
 }
 current.review.status='checking';
 await queueDocument(tx,j,doc);assert.equal(current.review.status,'document');assert.equal(current.review.documentId,doc.id);
 for(const absent of [null,{...current,review:null}]){
   await assert.rejects(confirmDocument({query:async()=>({rows:[absent]})},doc,binding),/DOC_IDENTITY_MISMATCH/);
 }
 const original=structuredClone(current);
 const base=writes;
 for(const edit of [{job_status:'queued'},{job_id:'other'},{id:'wrong'}]){
  current={...original,...edit};await assert.rejects(confirmDocument(tx,doc,binding),/DOC_IDENTITY_MISMATCH/);
 }
 current=original;
 for(const edit of [{id:'other'},{event_key:'outcome:other:'},{payload:{...doc.payload,attemptId:'other'}}])
  await assert.rejects(confirmDocument(tx,{...doc,...edit},binding),/DOC_IDENTITY_MISMATCH/);
 assert.equal(writes,base);await confirmDocument(tx,doc,binding);assert.equal(current.review.status,'closed');
 await assert.rejects(confirmDocument(tx,doc,binding),/DOC_IDENTITY_MISMATCH/);
 assert.equal(writes,base+1);
 const code='67-reading-athletes-and-stress',sc={...doc,event_key:'sc3:'+a.id,payload:{...doc.payload,version:'v'}};
 current={...a,job_status:'done',review:{...original.review,status:'checking'},assignment_code:code,content_version:'v-sc3'};
 const scBinding={...binding,assignment_code:code};
 await queueDocument(tx,j,sc);assert.equal(current.review.status,'document');
 await confirmDocument(tx,sc,scBinding);assert.equal(current.review.status,'closed');
});
