// Server-only. Hold the entire approved maximum. Token readings are never invoices.
import {dispatchOnce} from './shared.mjs';
import {createHash,randomUUID} from 'node:crypto';
const digest=x=>createHash('sha256').update(x).digest('hex');
const model='gemini-3.6-flash',positive=x=>Number.isSafeInteger(x)&&x>0;
function guard(ok,msg='SC3_BLOCKED'){if(!ok)throw Error(msg)}
export async function installQuota(db) {
 await (db.exec?.bind(db)??db.query.bind(db))(`CREATE TABLE IF NOT EXISTS sc3_ai_budget (
 batch text PRIMARY KEY, ceiling integer NOT NULL CHECK(ceiling BETWEEN 1 AND 24000),
 hold integer NOT NULL CHECK(hold>0), expires timestamptz NOT NULL, closed boolean NOT NULL DEFAULT false);
 CREATE TABLE IF NOT EXISTS sc3_ai_request (
 batch text NOT NULL REFERENCES sc3_ai_budget, ticket uuid PRIMARY KEY, key_hash text NOT NULL,
 field text NOT NULL, round integer NOT NULL, prompt_hash text NOT NULL, held integer NOT NULL CHECK(held>0),
 created timestamptz DEFAULT now(), sent timestamptz, confirmed timestamptz,
 input_tokens integer, output_tokens integer, elapsed integer, UNIQUE(batch,key_hash));`);
}
export function quotaGateway({db,batch,transport,eligible,maxMs=60000}){
 guard(typeof transport==='function'&&typeof eligible==='function'&&positive(maxMs)&&maxMs<=90000&&/^[a-z0-9-]{1,60}$/.test(batch));
 return {
 forJob(job,leaseToken){
  guard(typeof job==='string'&&job.length>0);
  const pending=new Map();
  const key=(field,i)=>digest(JSON.stringify([job,field,i]));
  async function reserve(field,i,{prompt,maxOutputTokens}){
   guard(/^l6\.sc\.[ab]\.level[12]$/.test(field)&&Number.isInteger(i)&&i>=1&&i<=4&&maxOutputTokens===2048&&
    typeof prompt==='string'&&prompt.trim()&&Buffer.byteLength(prompt)<=3000,'SCOPE');
   const hash=digest(prompt),ticket=randomUUID(),k=key(field,i);
   guard(await eligible({job,leaseToken,field,i,hash})===true,'INELIGIBLE');
   await db.transaction(async tx=>{
    const b=(await tx.query("SELECT * FROM sc3_ai_budget WHERE batch=$1 AND NOT closed AND expires>clock_timestamp() FOR UPDATE",[batch])).rows[0];
    guard(b&&b.hold>=1500,'CLOSED');
    const r=(await tx.query('SELECT COALESCE(sum(held),0) used,count(*) FILTER(WHERE confirmed IS NULL) uncertain FROM sc3_ai_request WHERE batch=$1',[batch])).rows[0];
    guard(Number(r.uncertain)===0,'UNCERTAIN');
    guard(Number(r.used)+(i===1?2:1)*b.hold<=b.ceiling,'CAP');
    const q=await tx.query('INSERT INTO sc3_ai_request(batch,ticket,key_hash,field,round,prompt_hash,held) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING ticket',[batch,ticket,k,field,i,hash,b.hold]);
    guard(q.rows.length===1,'DUPLICATE');
   });
   pending.set(k,{ticket,field,hash});
   return ticket;
  }
  async function post(req,[field,i],signal){
   const row=pending.get(key(field,i)),g=req.generation_config;
   guard(row&&!row.sent&&!signal.aborted&&digest(req.prompt)===row.hash&&req.model_id===model&&req.thinking_level==='medium'&&req.anh_minh_hoa===''&&
     g?.candidate_count===1&&g.response_mime_type==='application/json'&&g.max_output_tokens===2048,'DISPATCH');
   row.sent=true;
   const canSend=async()=>await eligible({job,leaseToken,field,i,hash:row.hash})===true&&!signal.aborted;
   guard(await canSend(),'INELIGIBLE');
   const q=await db.query("UPDATE sc3_ai_request r SET sent=now() FROM sc3_ai_budget b WHERE r.ticket=$1 AND b.batch=r.batch AND r.batch=$2 AND NOT b.closed AND b.expires>clock_timestamp() AND sent IS NULL RETURNING r.ticket",[row.ticket,batch]);
   guard(q.rows.length===1&&!signal.aborted,'CLOSED');
   // A delayed budget write can outlive the claim. Keep the hold for reconciliation.
   const result=await dispatchOnce(db,tx=>eligible({job,leaseToken,field,i,hash:row.hash},tx),signal,()=>transport({batch,ticket:row.ticket,field,round:i,hash:row.hash,model,prompt:req.prompt,maxOutputTokens:2048,signal}));
   const m=result?.gatewayMeta,u=result?.usageMetadata;
   const p=u?.promptTokenCount,n=u?.totalTokenCount,c=u?.candidatesTokenCount,t=u?.thoughtsTokenCount??0;
   guard(m?.operation_id===row.ticket&&m.model_id===model&&m.thinking_level==='medium'&&m.provider==='google'&&m.fallback_used===false&&
     m.attempts?.length===1&&m.attempts[0].status==='success'&&positive(p)&&positive(c)&&positive(n)&&Number.isSafeInteger(t)&&t>=0&&p<=4096&&n>=p+c+t&&n-p<=2048,'UNVERIFIED');
   row.receipt={p,n};return result;
  }
  async function record({id,ticket,tokens,elapsed}){
   const item=[...pending].find(([,v])=>v.ticket===ticket);
   guard(item&&item[1].field===id&&positive(tokens)&&item[1].receipt?.n===tokens&&Number.isSafeInteger(elapsed)&&elapsed>=0,'RECEIPT');
   const {p,n}=item[1].receipt;
   const ack=await db.query('UPDATE sc3_ai_request SET input_tokens=$2,output_tokens=$3,elapsed=$4,confirmed=now() WHERE ticket=$1 AND sent IS NOT NULL AND confirmed IS NULL RETURNING ticket',[ticket,p,n-p,elapsed]);
   guard(ack.rows.length===1,'READBACK');pending.delete(item[0]);
  }
  return {reserve,post,record,compact:true,maxOutputTokens:2048,timeoutMs:maxMs};
 }};
}