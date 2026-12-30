import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {sendOnce} from '../web-dispatch-budget.mjs';
import {code,version} from './lesson.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const maxOutputTokens=2048,timeoutMs=45000;

// Same pinned AI channel as the other K67 lessons. Do not publish its URL.
function channel(config){
 const bytes=readFileSync(config.graderPath);
 if(hash(bytes)!==config.graderSha256)throw Error('SC3_SOURCE');
 const node=JSON.parse(bytes).nodes.find(n=>n.name.startsWith('AI chính'));
 const endpoint=new URL(node.parameters.url);
 if(endpoint.origin!=='https://ducizone.ddns.net'||
    hash(endpoint.href)!=='decfaf29182ebfe441b6576517afb9648c07f2cbf5b4376605cadb3a187ff7d8')throw Error('SC3_ENDPOINT');
 return async(payload,signal,callId)=>{
  if(callId)return sendOnce(fetch,endpoint,'gemini-3.6-flash','medium',payload.prompt,callId,signal);
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal,
   headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  if(!response.ok)throw Error('SC3_SERVICE');
  return response.json();
 };
}

// The lease is worker-only. Never store it in results, receipts or provider requests.
export async function hasGradingLease(db,courses,job,leaseToken,shared,lock=false){
 if(typeof leaseToken!=='string'||!leaseToken)return false;
 const margin=shared?" + interval '55 seconds'":"";
 const started=performance.now();
 const {rows}=await db.query(
  "SELECT a.course_id,extract(epoch from (j.lease_until-clock_timestamp()))*1000 AS remaining_ms FROM reading_listening67.web_job j JOIN reading_listening67.web_attempt a ON a.id=j.attempt_id "+
  "WHERE j.id=$1 AND j.status='processing' AND j.lease_token=$4 AND j.lease_until>clock_timestamp()"+margin+
  " AND a.assignment_code=$2 AND a.content_version=$3"+(lock?" FOR UPDATE OF j NOWAIT":""),[job,code,version,leaseToken]);
 return rows.length===1&&courses.includes(String(rows[0].course_id))&&
  (!lock||Number(rows[0].remaining_ms)>performance.now()-started);
}

// Lock only through initiation. The provider response is awaited outside the transaction.
// Never re-enter dispatch, even if the transaction wrapper retries after a commit error.
export async function dispatchOnce(db,owned,signal,start){
 let pending,started=false;
 await db.transaction(async tx=>{
  if(started||signal?.aborted||!await owned(tx)||signal?.aborted)throw Error('SC3_LEASE');
  started=true;
  pending=Promise.resolve(start());
  pending.catch(()=>{}); // May reject before COMMIT. The caller still observes the original error.
 });
 return pending;
}

export function sharedGateway({db,config,courses}){
 const send=channel(config);
 return {...leasedGateway(db,courses,send),once(job,leaseToken,prompt,callId){
  const signal=AbortSignal.timeout(timeoutMs);
  return dispatchOnce(db,tx=>hasGradingLease(tx,courses,job,leaseToken,true,true),signal,
   ()=>send({prompt},signal,callId));
 }};
}

// The non-validation K67 worker holds an exclusive 15-minute lease. Expired
// jobs go to review. Never retry a failed POST or dispatch outside its lease.
export function leasedGateway(db,courses,send){
 return {forJob(job,leaseToken){
  let ticket=null,field,round=0;
  return {timeoutMs,maxOutputTokens,
   async reserve(id,i,{prompt,maxOutputTokens:limit}){
    if(ticket||!/^l6\.sc\.[ab]\.level[12]$/.test(id)||(field&&id!==field)||
       i!==round+1||i>4||limit!==maxOutputTokens||!prompt||Buffer.byteLength(prompt)>32768)
     throw Error('SC3_SCOPE');
    field=id;
    ticket={id,i,prompt,ready:false};
    if(!await hasGradingLease(db,courses,job,leaseToken,true))throw Error('SC3_LEASE');
    ticket.ready=true;
    return ticket;
   },
   async post(payload,[id,i],signal){
    if(!ticket?.ready||ticket.id!==id||ticket.i!==i||ticket.prompt!==payload.prompt||
       payload.model_id!=='gemini-3.6-flash'||payload.thinking_level!=='medium'||
       payload.generation_config?.max_output_tokens!==maxOutputTokens)throw Error('SC3_TICKET');
    ticket.ready=false;
    try{
     const result=await dispatchOnce(db,tx=>hasGradingLease(tx,courses,job,leaseToken,true,true),signal,()=>send(payload,signal));
     const m=result.gatewayMeta,usage=result.usageMetadata||result.usage||m?.usage;
     const tokens=usage?.totalTokenCount??usage?.total_tokens;
     if(m?.model_id!==payload.model_id||m.thinking_level!=='medium'||!m.worker||
        !m.dispatcher_worker||!Number.isSafeInteger(tokens)||tokens<1)throw Error('SC3_RESPONSE');
     // The shared channel can wrap its single JSON value in a Markdown block.
     // Only remove an enclosing fence. The judge still validates JSON and evidence.
     const part=result.candidates?.[0]?.content?.parts?.[0];
     const fenced=typeof part?.text==='string'&&/^\s*\x60{3}(?:json)?\s*([\s\S]+?)\s*\x60{3}\s*$/i.exec(part.text);
     if(fenced)part.text=fenced[1];
     return {...result,usageMetadata:{...usage,totalTokenCount:tokens}};
    }catch(error){
     if(error?.message==='SC3_LEASE')throw error;
     console.warn(JSON.stringify({event:'reading_sc3_unconfirmed',field,round:i}));
     throw Error('SC3_UNCONFIRMED');
    }
   },
   async record({ticket:receipt,elapsed,tokens}){
    if(!ticket||receipt!==ticket||ticket.ready)throw Error('SC3_RECEIPT');
    round=ticket.i;
    ticket=null;
    console.info(JSON.stringify({event:'reading_sc3_usage',field,round,elapsed,tokens}));
   }
  };
 }};
}
