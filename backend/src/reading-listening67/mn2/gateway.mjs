import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {checkTable} from './checks.mjs';
const t='reading_listening67.matching_dispatch';
const hash=x=>createHash('sha256').update(x).digest('hex');
function ensure(ok){if(!ok)throw Error('MATCHING_RECEIPT')}
export async function configuredGateway(db,plan){
 const raw=await readFile(plan.graderPath);
 ensure(hash(raw)===plan.graderSha256);
 const endpoint=new URL(JSON.parse(raw).nodes.find(n=>n.name.startsWith('AI chính')).parameters.url);
 ensure(endpoint.origin==='https://ducizone.ddns.net'&&!endpoint.username&&!endpoint.password);
 await db.query('SELECT call_id FROM '+t+' LIMIT 0');
 return matchingGateway(db,async (body,signal)=>{
  const res=await fetch(endpoint,{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  ensure(res.ok);
  return res.json();
 });
}
export function matchingGateway(db,transport){
 return {strict:true,maxPromptBytes:5500,async call({model,prompt,cells,job,vote,signal}){
  const first=vote===1;
  ensure(model===(first?'gpt-6-luna':'gpt-6.2-sol')&&Buffer.byteLength(prompt)<=5500);
  const alias=first?'gemini-3.5-flash-lite':'gemini-3.6-flash';
  const call=randomUUID(),part=cells[0].startsWith('names.speech.')?'speech':cells[0].startsWith('info.')?'info':'question';
  const slice=part+':'+hash(JSON.stringify([...cells].sort())).slice(0,16);
  await db.transaction(async tx=>{
   const scope=[job.owner_id,job.course_id,job.assignment_code,job.content_version,job.run_no];
   await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[JSON.stringify(scope)]);
   const {rows}=await tx.query(`SELECT id FROM ${checkTable} WHERE id=$1 AND lease_token=$2 AND status='processing' AND deadline_at>now() AND lease_until>now() FOR UPDATE`,[job.id,job.lease_token]);
   ensure(rows.length===1);
   const r=await tx.query(`SELECT count(*)::int n,bool_or(d.receipt IS NULL) unknown FROM ${t} d JOIN ${checkTable} c ON c.id=d.check_id WHERE c.owner_id=$1 AND c.course_id=$2 AND c.assignment_code=$3 AND c.content_version=$4 AND c.run_no=$5`,scope);
   // Nén trước nộp chỉ sử dụng phần tự động, không dùng bốn vị trí của phân xử và giáo viên.
   if(r.rows[0].n>=8||r.rows[0].unknown)throw Error('MATCHING_REVIEW');
   await tx.query(`INSERT INTO ${t}(check_id,part,vote,call_id,prompt_hash,model) VALUES ($1,$2,$3,$4,$5,$6)`,[job.id,slice,vote,call,hash(prompt),model]);
  });
  signal.throwIfAborted();
  const r=await transport({reading67_once:{call_id:call,model_id:alias,thinking_level:'medium',prompt}},signal);
  const m=r?.gatewayMeta,a=m?.attempts?.[0],u=r?.usageMetadata,c=r?.candidates?.[0];
  const key='gateway:'+call,b=Buffer.from(hash('reading67-homework-once-v1:'+key).slice(0,32),'hex');
  b[6]=b[6]&15|80;b[8]=b[8]&63|128;
  ensure(m?.operation_key===key&&m.operation_id?.replaceAll('-','')===b.toString('hex')&&m.provider==='openai'&&m.dispatcher_worker==='openai'&&m.fallback_used===false&&!m.fallback_model&&!m.fallback_provider&&m.requested_gemini_model===alias&&m.output_kind==='plain'&&m.model===model&&r.modelVersion===model);
  ensure(m.attempts.length===1&&a?.status==='success'&&a.attempt_id&&a.attempt_id===m.attempt_id&&a.provider==='openai'&&a.model===model);
  ensure([u?.promptTokenCount,u?.candidatesTokenCount].every(n=>Number.isSafeInteger(n)&&n>0)&&u.totalTokenCount===u.promptTokenCount+u.candidatesTokenCount);
  await db.query(`UPDATE ${t} SET receipt=$2 WHERE call_id=$1 AND receipt IS NULL`,[call,JSON.stringify({operation:m.operation_id,attempt:m.attempt_id,tokens:u.totalTokenCount})]);
  ensure(r.candidates.length===1&&c.finishReason==='STOP'&&c.content.parts.length===1);
  return {text:c.content.parts[0].text,tokens:u.totalTokenCount};
 }};
}
