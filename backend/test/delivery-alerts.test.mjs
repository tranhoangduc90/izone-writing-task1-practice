import assert from 'node:assert/strict'
import test from 'node:test'
import {reconcile} from '../ops/k67-cta-runtime/delivery-alerts.mjs'
test('K67: correlate delivery and entry alerts and require verified recovery',()=>{
 const correlation='1'.repeat(64),scope='a'.repeat(64),at='2026-12-31T06:10:00Z'
 const asOf='2026-12-31T06:15:00Z',later='2026-12-31T06:20:00Z'
 const d={correlation,outcome:'wrong_version',inspect:'catalog',course_id:'private'}
 const e={correlation,scope,event:'k67_entry_committed',reason:'missing_link',at,student:'private'}
 const input={asOf,delivery:[d,d],entries:[e,e]}
 const a=reconcile(input)
 assert.equal(a.deliveries,1);assert.equal(a.runs,1)
 assert.equal(a.events.length,2);assert.equal(a.active.length,2)
 assert.deepEqual(a.events.map(x=>[x.kind,x.action,x.reason,x.inspect]),[['delivery','opened','wrong_version','catalog'],['entry','opened','inspect_evidence','service_entry_log']])
 assert(!JSON.stringify(a).includes('private'))
 assert.deepEqual(reconcile({...input,previous:a}).events,[])
 const proofs=a.active.map(x=>({...x,at:later,verified:true,receipt:'b'.repeat(64),preserved:true}))
 const ready={...d,outcome:'links_verified_check_entry'}
 const ok={asOf:later,delivery:[ready],entries:[],previous:a,readbacks:proofs}
 const gap=reconcile({...ok,delivery:null,entries:null})
 assert.deepEqual(gap.unknown,['delivery','entries'])
 assert.equal(gap.deliveries,null);assert.equal(gap.runs,null)
 assert.deepEqual(gap.active,a.active);assert.deepEqual(gap.events,[])
 const still=x=>assert.deepEqual(reconcile({...ok,...x}).active,a.active)
 for(const change of [{at:asOf},{verified:false},{scope:'b'.repeat(64)},{correlation:'2'.repeat(64)},{receipt:null},{at:'2030-01-01T00:00:00Z'},{at:'bad'}])still({readbacks:proofs.map(p=>({...p,...change}))})
 still({readbacks:[]});still({delivery:[]});still({delivery:[d,ready]})
 still({entries:[{...e,event:'legacy'}]})
 still({entries:[{...e,at:'bad'}]})
 still({entries:[{...e,at:'2030-01-01T00:00:00Z'}]})
 still({delivery:[{...d,outcome:'awaiting_publication'}]})
 const partial=reconcile({...ok,readbacks:proofs.map(p=>({...p,preserved:false}))})
 assert.equal(partial.runs,1);assert.equal(partial.deliveries,0)
 const done=reconcile({...ok,previous:gap})
 assert.deepEqual(done.active,[])
 assert.deepEqual(done.events.map(x=>x.action),['verified','verified'])
 assert.deepEqual(reconcile({...ok,previous:done}).events,[])
 for(const reason of ['standard','needs_support','disabled'])assert.equal(reconcile({asOf,delivery:[ready],entries:[{...e,reason}]}).runs,0)
 const conflict=reconcile({asOf,delivery:[],entries:[e,{...e,reason:'standard'}]})
 assert.equal(conflict.active[0].reason,'conflicting_decision')
 assert.throws(()=>reconcile({...input,asOf:'2026-12-31'}))
 assert.throws(()=>reconcile({...input,previous:done}))
 assert.equal(conflict.active[0].inspect,'service_entry_log')
 const latest={...e,at:asOf}
 const row=(entries,extra={})=>reconcile({asOf,delivery:[ready],entries,...extra})
 assert.equal(row([latest]).runs,1)
 for(const f of [{at:'x'},{scope:null},{correlation:null},{at:later}]){
  const result=row([{...e,...f}])
  assert.deepEqual(result.unknown,['entries'])
  assert.equal(result.runs,null)
  assert.equal(result.events.length,0)
 }
 const other={...e,scope:'b'.repeat(64),reason:'standard'}
 const pair=row([e,other])
 assert.equal(pair.runs,1)
 assert.equal(pair.active[0].reason,'inspect_evidence')
 const pair2=row([e,{...e,scope:other.scope}])
 assert.equal(pair2.runs,2)
 assert.notEqual(pair2.active[0].id,pair2.active[1].id)
 const unresolved=row([e],{previous:conflict})
 assert.deepEqual(unresolved.active,conflict.active)
 assert.deepEqual(unresolved.events,[])
 const stillWrong=reconcile({...ok,entries:[e]})
 assert.equal(stillWrong.runs,1)
 assert.equal(stillWrong.deliveries,0)
 assert.deepEqual(stillWrong.active,[a.active[1]])
 assert.deepEqual(row([e],{previous:pair}).events,[])
})
