// Independent worker processes. One embedded PostgreSQL instance owns the durable ledger.
// Transactions run through the actual validation store. The provider boundary is a local fixture.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {createBudget} from '../src/reading-listening67/web-dispatch-budget.mjs';
import {createValidationStore} from '../src/reading-listening67/web-validation-store.js';

if(process.send){
 process.send('ready');
 const [{url,part,phase,n,crash}]=await once(process,'message');
 const callId=randomUUID(),prompt='fake-'+n;
 const event={callId,status:'calling',part,phase,round:n,validationVersion:'v',
   promptHash:createHash('sha256').update(prompt).digest('hex'),...(n>10?{revisionHash:String(n).repeat(32)}:{})};
 const rpc=async data=>{process.send(data);return (await once(process,'message'))[0]};
 if(crash==='before')process.exit(41);
 const accept=await rpc(event);
 if(accept!==true){process.send({blocked:accept});process.disconnect();}
 else{
   if(crash==='reserved')process.exit(42);
   const r=await fetch(url,{method:'POST',body:callId});
   assert(r.ok);
   if(crash==='sent')process.exit(43);
   assert.equal(await rpc({callId,status:'received',response:{ack:callId}}),true);
   if(crash==='received')process.exit(44);
   assert.equal(await rpc({applied:callId}),true);
   process.disconnect();
 }
}else{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 const sends=[];
 const server=createServer(async (req,res)=>{
  let id='';for await(const chunk of req)id+=chunk;
  sends.push(id);res.writeHead(200).end();
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port;
 const schema='reading_listening67.';
 try{
  for(const file of ['2026-10-22-reading67-web.sql','2026-10-26-reading67-validation.sql','2026-12-30-reading67-dispatch.sql'])
    await db.exec(await readFile(new URL('../../docs/migrations/'+file,import.meta.url),'utf8'));
  const assertOwner=async(tx,j)=>{
   const result=await tx.query("SELECT id FROM "+schema+"web_job WHERE id=$1 AND attempt_id=$2 AND lease_token=$3 AND status='processing' FOR UPDATE",[j.jobId,j.attemptId,j.leaseToken]);
   assert.equal(result.rows.length,1);
  };
  async function trial(crash){
   const a={id:randomUUID(),owner_id:'fake',course_id:'1',assignment_code:'reading',content_version:'1',grader_hash:'g',input_hash:'i'};
   const j={jobId:randomUUID(),attemptId:a.id,leaseToken:randomUUID(),ownerId:a.owner_id,graderHash:'g',inputHash:'i',bounded:true};
   const first=sends.length;
   await db.query("INSERT INTO "+schema+"web_attempt(id,owner_id,course_id,assignment_code,content_version,draft_revision,snapshot,input_hash,grader_hash,completeness,dispatch_budget) VALUES($1,'fake','1','reading','1',1,'{}','i','g','{}',$2)",[a.id,JSON.stringify(createBudget(a,'v'))]);
   await db.query("INSERT INTO "+schema+"web_job(id,attempt_id,status,lease_token) VALUES($1,$2,'processing',$3)",[j.jobId,a.id,j.leaseToken]);
   const store=()=>createValidationStore({db,assertOwner});
   async function step(n,count=1,breakAt=null){
    const part=n<=8?'normal':n===9?'judge':n===10?'verify':'human',phase=n===9?'repair':'review';
    const state={round:n-1,roundPolicy:{bounded:true},version:'v',phase,...(n===9?{comparison:{}}:n===10?{comparisonReview:'one'}:n>10?{humanRevision:String(n).repeat(32)}:{})};
    if(!breakAt||n!==7)await store().checkpoint(j,state);
    const kids=await Promise.all(Array.from({length:count},async()=>{
     const child=fork(new URL(import.meta.url),[],{execArgv:[],stdio:['ignore','inherit','inherit','ipc']});
     await once(child,'message');return child;
    }));
    const result=kids.map(child=>new Promise((resolve,reject)=>{
      let held;
      child.on('error',reject);
      child.on('message',async msg=>{
       if(msg.blocked){held=msg.blocked;return;}
       try{
        if(msg.applied)await store().checkpoint(j,{...state,round:n,lastCallId:msg.applied});
        else await store().round(j,msg);
        child.send(true);
       }catch(e){
        if(e.code!=='AI_VALIDATION_NEEDS_REVIEW'){reject(e);child.kill();return;}
        child.send(e.details.reason);
       }
      });
      child.once('exit',code=>resolve(held||code));
    }));
    for(const child of kids)child.send({url,n,phase,part,crash:breakAt});
    return Promise.all(result);
   }
   for(let n=1;n<=(crash?6:12);n++){
     const race=[8,10,12].includes(n);
     const r=await step(n,race?2:1);
     assert.equal(r.filter(x=>x===0).length,1);
     assert.equal(sends.length-first,n);
     if(race)console.log('race',n,r);
   }
   if(crash){
     const [code]=await step(7,1,crash);
     assert.equal(code,{before:41,reserved:42,sent:43,received:44}[crash]);
     const recovered=await store().load(j);
     if(crash==='before')assert.deepEqual(await step(7),[0]);
     else if(crash==='received')assert.equal(recovered.received.response.ack,recovered.received.call_id);
     else {assert(recovered.unfinished);assert.deepEqual(await step(7),['receipt_pending']);}
     assert.equal(sends.length-first,crash==='reserved'?6:7);
     console.log('restart',crash,'provider',sends.length-first);
   }else{
     assert.deepEqual(await step(13,2),['total_limit','total_limit']);
     assert.equal(sends.length-first,12);
     console.log('blocked 13 x2, sends',sends.length-first);
   }
   const budget=(await db.query('SELECT dispatch_budget FROM '+schema+'web_attempt WHERE id=$1',[a.id])).rows[0].dispatch_budget;
   assert.equal(budget.slots.length,crash?7:12);
   assert.deepEqual(sends.slice(first),budget.slots.slice(0,sends.length-first).map(x=>x.callId));
  }
  for(const scenario of [null,'before','reserved','sent','received'])await trial(scenario);
 }finally{server.close();await db.close();}
}
