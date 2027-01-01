// Compare the existing CTA report with the owning services' entry logs.
// Pure reduction. Persist the returned state with the read-only report, not in a learner DB.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const id=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const validTime=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x))
const checks=new Set(['missing_version','wrong_version','unknown_pack','wrong_product','template_changed','ambiguous_template','check_publication','recheck_revision','missing_source','source_conflict','check_roster','check_individual_copy','check_issued_link','unobserved'])
const areas=new Set(['catalog','assignment_template','issued_document','class_membership','source_and_scan_log'])
export function reconcile({asOf,delivery,entries,previous,readbacks=[]}){
 if(!validTime(asOf)||!Array.isArray(readbacks))throw Error('REPORT_INPUT')
 const until=Date.parse(asOf)
 if(previous&&(!validTime(previous.asOf)||Date.parse(previous.asOf)>until))throw Error('REPORT_ORDER')
 const active=new Map(),events=[],unknown=new Set(),seen=new Set()
 for(const prior of previous?.active??[]){
  if(!id(prior.id)||!validTime(prior.since)||active.has(prior.id))throw Error('REPORT_STATE')
  active.set(prior.id,prior)
 }
 const add=(kind,correlation,scope,reason,inspect)=>{
  const key=digest([kind,correlation,scope])
  seen.add(key)
  const old=active.get(key)
  if(old?.reason===reason||old?.reason==='conflicting_decision')return
  const item={id:key,kind,correlation,scope,reason,inspect,since:asOf}
  active.set(key,item)
  events.push({...item,action:old?'changed':'opened'})
 }
 const ready=new Set(),waiting=new Set()
 if(!Array.isArray(delivery))unknown.add('delivery')
 else for(const row of delivery){
  const c=row?.correlation,o=row?.outcome
  if(!id(c)){unknown.add('delivery');continue}
  if(o!=='links_verified_check_entry')waiting.add(c)
  if(checks.has(o))add('delivery',c,null,o,areas.has(row.inspect)?row.inspect:'source_and_scan_log')
  else if(o==='links_verified_check_entry')ready.add(c)
  else if(!['schedule_removed','awaiting_publication','awaiting_registration'].includes(o))unknown.add('delivery')
 }
 const decisions=new Map()
 if(!Array.isArray(entries))unknown.add('entries')
 else for(const e of entries){
  if(e?.event!=='k67_entry_committed'){
   if(!['k67_entry_reused','k67_delivery_observed'].includes(e?.event))unknown.add('entries')
   continue
  }
  const {scope,correlation,reason}=e
  if(!id(scope)||!id(correlation)||!validTime(e.at)||Date.parse(e.at)>until){unknown.add('entries');continue}
  const key=correlation+scope
  if(decisions.has(key)&&decisions.get(key)!==reason){
   add('entry',correlation,scope,'conflicting_decision','service_entry_log')
   continue
  }
  decisions.set(key,reason)
  if(!['standard','needs_support','disabled'].includes(reason))
   add('entry',correlation,scope,'inspect_evidence','service_entry_log')
 }
 // Missing log lines, disappearance from a scan, or a later grant do not resolve an incident.
 for(const proof of readbacks){
  const item=active.get(proof?.id)
  if(!item||seen.has(item.id)||unknown.size||proof.correlation!==item.correlation||proof.scope!==item.scope)continue
  if(!validTime(proof.at)||Date.parse(proof.at)<=Date.parse(item.since)||Date.parse(proof.at)>until)continue
  if(proof.verified!==true||!id(proof.receipt)||!ready.has(item.correlation)||waiting.has(item.correlation))continue
  if(item.kind==='entry'&&proof.preserved!==true)continue
  active.delete(item.id)
  events.push({...item,action:'verified',receipt:proof.receipt,at:proof.at})
 }
 return {asOf,active:[...active.values()],events:[...new Map(events.map(x=>[x.id,x])).values()],unknown:[...unknown],
  deliveries:unknown.has('delivery')?null:[...active.values()].filter(x=>x.kind==='delivery').length,
  runs:unknown.has('entries')?null:[...active.values()].filter(x=>x.kind==='entry').length}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 console.log(JSON.stringify(reconcile(JSON.parse(readFileSync(0,'utf8')))))
