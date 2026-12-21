import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import rules from './athletes-and-stress-demo/feedback.js';
const asset=name=>readFileSync(new URL('./athletes-and-stress-demo/'+name,import.meta.url),'utf8');
export const lesson=JSON.parse(asset('lesson.js').trim().replace(/^window.lesson=/,'').replace(/;$/,''));
export const code='67-reading-athletes-and-stress',version=lesson.version+'-sc3';
export const review=rules(lesson);
export const topics=['19','20','21','22','A','B'];
export const groups=Object.fromEntries(lesson.questions.map(({number,targets:t})=>[number,
 [t.leader,t.supporter,t.supporter.replace(/supporter$/,'paraphrase'),...([20,21].includes(number)?['l6.sc.q'+number+'.polarity.diagnostic']:[])]]));
export const ids=[...new Set([...lesson.targets.map(t=>t.id),...Object.values(groups).flat()])];
if(ids.length!==34||lesson.targets.length!==28)throw Error('SC_SCHEMA');
export const checkVersion='sc-keyword-1';
export const pins={workflowVersion:'sc3',sha256:createHash('sha256').update(asset('feedback.js')+version+['grade.mjs','semantic.mjs'].map(file=>readFileSync(new URL(file,import.meta.url),'utf8')).join('')).digest('hex')};
export function fail(code,status=422){throw Object.assign(Error(code),{code,status})}
export function inspectWeb(f){
 if(!f||Object.getPrototypeOf(f)!==Object.prototype||Object.keys(f).some(id=>!ids.includes(id)||typeof f[id]!=='string'||f[id].length>(id.endsWith('.paraphrase')?15002:5000)))fail('FIELDS');
 const targets=ids.map(target_id=>{
  const value=(f[target_id]||'').trim();
  const ok=value&&(!target_id.endsWith('.answer')||!/[\s]/.test(value))&&
   (!target_id.endsWith('.location')||/^[A-F]$/.test(value))&&
   (!target_id.endsWith('.diagnostic')||['Tích cực','Tiêu cực'].includes(value));
  return {target_id,source_text:value,source_text_original:value,observed_state:ok?'answered':'unanswered'};
 });
 const answered=new Set(targets.filter(t=>t.observed_state==='answered').map(t=>t.target_id));
 const filled=lesson.targets.filter(t=>answered.has(t.id)&&(t.kind!=='supporter'||answered.has(t.id.replace(/supporter$/,'paraphrase')))).length;
 return {parsed:{targets},completeness:{filled_cells:filled,total_cells:28,expected_cells:28,minimum_required:28,eligible_for_grading:answered.size===34}};
}
export const score=f=>lesson.questions.filter(q=>f[q.targets.answer]?.trim().toLowerCase()===review.answers[q.number][0]).length;
export function makeCheck(q,f,prior){
 const group=groups[q];
 if(!Array.isArray(group)||!group.every(id=>f[id]?.trim())||(group.length===4&&!['Tích cực','Tiêu cực'].includes(f[group[3]])))fail('ANALYSIS_REQUIRED');
 const pair=group.slice(0,2).map(id=>f[id].trim());
 if(prior?.ready&&prior.pin===checkVersion&&pair.every((x,i)=>x===prior.pair[i]))return prior;
 const outcomes=review.checkPair(q,...pair).map(r=>r.ok?{ok:true}:r);
 return {id:randomUUID(),pin:checkVersion,first:prior?.first||pair,firstOutcomes:prior?.firstOutcomes||outcomes,
  pair,ready:true,tries:1,readingFeedback:true,outcomes,at:new Date().toISOString()};
}
export function checked(body,q){
 const c=body.checks?.[q];
 return c?.ready&&c.pin===checkVersion&&c.pair.every((v,i)=>body.answers[groups[q][i]]?.trim()===v);
}
export function snapshot(input,prev){
 const answers=input.fields;
 inspectWeb(answers);
 const flags=input.flags||[],annotations=input.notes||[];
 if(!Array.isArray(annotations)||annotations.some(a=>!a||typeof a.note!=='string'||!Number.isInteger(a.start)||!Number.isInteger(a.end)||a.start<0||a.end<=a.start||!lesson.paragraphs.some(p=>p.id===a.paragraph&&a.end<=p.text.length)))fail('ANNOTATIONS');
 if(!Array.isArray(flags)||flags.some(n=>!Number.isInteger(n)||n<0||n>9)||!Array.isArray(annotations)||annotations.length>500)fail('ANNOTATIONS');
 const checks=structuredClone(prev.checks||{});
 const body={answers,annotations,flags,notes:'',checks,step:Number.isInteger(input.step)&&input.step>=0&&input.step<10?input.step:0};
 for(const [q,c] of Object.entries(checks)){
  if(!checked(body,q))c.ready=false;
  if(c.ready&&Array.isArray(input.read)&&input.read.includes(q))c.readingFeedback=false;
 }
 return body;
}
export function validateSubmit(body){
 if(!inspectWeb(body.answers).completeness.eligible_for_grading)fail('INCOMPLETE');
 for(const q of Object.keys(groups))if(!checked(body,q)||body.checks[q].readingFeedback)fail('CHECK_REQUIRED');
}