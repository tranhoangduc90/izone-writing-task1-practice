import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
test('Classroom requires current evidence and recovers lost acknowledgements',async ctx=>{
 const saved={...process.env}
 ctx.after(()=>{for(const name of ['K67_DELIVERY_RULES','K67_NEW_SCOPES']){if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name]}})
 const {enrollmentPolicy,deliveryEvidence,ruleFor,recordEntry}=await import('../src/reading-listening67/delivery67.mjs')
 const now=Date.parse('2027-01-01T01:00:00Z'),iso=x=>new Date(now+x).toISOString()
 const pack={id:'LH6',version:'v1',code:'example'}
 const r={...pack,from:iso(0),revision:1,mode:'live'}
 const member={courseId:'400',ownerId:'original'}
 const t={classId:'classroom-101-202',courseId:'101',courseWorkId:'202',studentRef:'copy',authorityClassId:400,authorityStudentRef:'original',sourceMode:'classroom_homework',code:'example',version:'v1',googleUserId:'333',submissionId:'444',documentId:'file',templateDocumentId:'template',tabId:'t'}
 const person={classroomHomework:true,ownerId:'copy',courseId:t.classId}
 const proof={registeredAt:now,sourceAt:now,observedVersion:iso(0),linkVerified:true}
 const key=JSON.stringify(['400',t.classId])
 const ask=({target={},rule={},data={},who={},p=pack}={})=>enrollmentPolicy(p,{...person,[deliveryEvidence]:async()=>({...proof,target:{...t,...target},...data}),...who},member,{...r,...rule},now)
 const reason=async x=>(await ask(x))?.reason
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
 const {receipt}=await ask()
 const delivery=hash(['LH6','v1','400',t.classId])
 assert.deepEqual(receipt,{delivery,version:'v1',revision:1,source:'classroom',registeredAt:iso(0),sourceAt:iso(0),observedVersion:iso(0),correlation:hash(['101','202','listening_homework','example']),proof:hash([delivery,'copy','original','333','444','file','t','template',now])})
 assert.equal((await ask({p:{...pack,id:'RH3'}})).receipt.correlation,hash(['101','202','reading_homework','example']))
 assert.equal(await reason(),'verified')
 for(const field of Object.keys(t))assert.equal(await reason({target:{[field]:' '}}),'inconsistent_proof',field)
 for(const [courseId,courseWorkId] of [['xclassroom-101','202'],['101','classroom-1-2'],['01','202'],['101','02'],['0','202'],['101','0'],['101','202x'],['x101','202'],['1','2']]){
  const classId='classroom-'+courseId+'-'+courseWorkId
  assert.equal(await reason({target:{courseId,courseWorkId,classId},who:{courseId:classId}}),courseId==='1'?'verified':'inconsistent_proof')
 }
 assert.equal(await reason({who:{[deliveryEvidence]:null}}),'missing_proof')
 assert.equal(await reason({who:{[deliveryEvidence]:async()=>null}}),'missing_registration')
 assert.equal(await reason({who:{[deliveryEvidence]:async()=>{throw Error()}}}),'registration_unavailable')
 for(const x of [false,undefined,'true'])assert.equal(await reason({data:{linkVerified:x}}),'missing_link')
 for(const data of [{registeredAt:0},{registeredAt:now+1},{sourceAt:0},{sourceAt:now+1},{observedVersion:iso(1)},{observedVersion:iso(-1)},{observedVersion:'invalid'},{observedVersion:iso(0).slice(0,-1)}])assert.equal(await reason({data}),'invalid_time')
 for(const [rule,want] of [[{version:'x'},'version'],[{code:'x'},'version'],[{invalid:true},'configuration'],[{disabled:[key]},'disabled'],[{disabled:['other']},'verified'],[{from:iso(1)},undefined],[{from:iso(1),include:[key]},'verified'],[{from:iso(1),mode:'halt'},'disabled']])assert.equal(await reason({rule}),want)
 for(const extra of [{from:'bad'},{revision:0},{revision:1.2},{mode:'other'},{disabled:[1]},{include:'x'}])assert.deepEqual(ruleFor(pack,JSON.stringify({LH6:{...r,...extra}})),{invalid:true})
 for(const mode of ['live','observe','halt'])assert.equal(ruleFor(pack,JSON.stringify({LH6:{...r,mode}})).mode,mode)
 for(const [decision,mode] of [['standard','ordinary'],['needs_support','review'],['pending','unavailable']]){
  for(const kind of ['new','lost','conflict']){
   let writes=0
   const prior={mode:'review',reason:'needs_support'}
   const db={query:async(sql,[k,state])=>{
    assert.equal(k,'key')
    if(sql.startsWith('INSERT')){
     writes++
     assert(sql.includes('ON CONFLICT DO NOTHING RETURNING state'))
     if(kind==='lost')throw Error('lost')
     return {rows:kind==='new'?[{state}]:[]}
    }
    assert(sql.startsWith('SELECT state FROM k67_support_progress WHERE scope=$1'))
    return {rows:[{state:prior}]}
   }}
   const got=await recordEntry(db,'key',decision,pack,receipt)
   assert.equal(writes,1)
   if(kind==='new'){
    assert(Number.isFinite(Date.parse(got.at)))
    assert.deepEqual(got,{mode,reason:decision,policy:'delivery-v1',pack:'LH6',...receipt,at:got.at})
   }else assert.equal(got,prior)
  }
 }

 for(const raw of ['null','[]','1','true','"abc"'])assert.deepEqual(ruleFor(pack,raw),{invalid:true})
 assert.equal(ruleFor(pack,'{}'),undefined)
 assert.equal(await enrollmentPolicy(pack,member,member,r,now),undefined)
 assert.equal(await reason({target:{googleUserId:33}}),'inconsistent_proof')
 for(const fail of [true,false]){
  const missing={query:async sql=>{
   if(sql.startsWith('INSERT')&&fail)throw Error('reply-lost')
   return {rows:[]}
  }}
  await assert.rejects(recordEntry(missing,'key','standard',pack,receipt),e=>e.message===(fail?'reply-lost':'K67_ENTRY_UNKNOWN'))
 }
 const logs=[],original=console.info
 try{
  console.info=x=>logs.push(JSON.parse(x))
  for(const lost of [false,true]){
   const db={query:async(sql,[key,state])=>{
    if(lost&&state)throw Error('lost')
    return {rows:[{state:state||{reason:'pending'}}]}
   }}
   await recordEntry(db,'key','standard',pack,receipt)
  }
 }finally{console.info=original}
 assert.equal(logs.length,2)
 assert.deepEqual({...logs[0],at:null},{at:null,event:'k67_entry_committed',reason:'standard',scope:'key',pack:pack.id,delivery,revision:1,correlation:receipt.correlation})
 assert.deepEqual({...logs[1],at:null},{at:null,event:'k67_entry_recovered',reason:'pending',scope:'key',pack:pack.id})

})
