import {createHash as cryptoHash} from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
test('Direct access checks the registered document and owner',async ctx=>{
 const saved={...process.env}
 ctx.after(()=>{for(const name of ['K67_DELIVERY_RULES','K67_NEW_SCOPES']){if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name]}})
 const {deliveryEvidence,directEvidence,enrollmentPolicy}=await import('../src/reading-listening67/delivery67.mjs')
 const now=Date.parse('2027-01-01T01:00:00Z')
 const pack={id:'LH6',code:'example',version:'v1'}
 const rule={...pack,revision:1,mode:'live',from:new Date(now).toISOString()}
 const member={courseId:'400',ownerId:'student'}
 const target={code:pack.code,version:pack.version,courseId:'100',courseWorkId:'200',studentRef:member.ownerId,classId:'400',submissionId:'300',googleUserId:'500',documentId:'file',tabId:'tab'}
 const baseline={target,id:'binding',created_at:new Date(now),verified_at:new Date(now),status:'verified',started_run_no:0}
 let reads=0
 const check=async({row={},doc='file',link='https://example.test',owner='500',policy={},who=member}={})=>{
  const lookup=directEvidence({db:{query:async(sql,params)=>{
    assert.deepEqual(params,[who.ownerId,who.courseId,'example','v1'])
    return {rows:[{...baseline,...row}]}
  }},metadata:pack,docs:{read:async documentId=>({documentId})},issuedLink:async()=> 'https://example.test',
   verify:async t=>{reads++;return {...t,googleUserId:owner}},
   locate:()=>({cta:{fragments:[{chars:[{style:{link:{url:link}}}]}]}})})
  const person={...who,[deliveryEvidence]:()=>lookup(who,doc)}
  return (await enrollmentPolicy(pack,person,who,{...rule,...policy},now,1))?.reason
 }
 assert.equal(await check(),'verified')
 assert.equal(await check({link:'https://example.test/other'}),'missing_link')
 assert.equal(await check({owner:'501'}),'missing_link')
 assert.equal(await check({row:{status:'pending'}}),'missing_link')
 const before=reads
 for(const field of ['studentRef','classId','version','code','courseId','courseWorkId','submissionId','tabId']){
  assert.equal(await check({row:{target:{...target,[field]:''}}}),'inconsistent_proof',field)
 }
 assert.equal(await check({doc:'fake'}),undefined)
 assert.equal(reads,before)
 assert.equal(await check({row:{started_run_no:1}}),'already_started')
 assert.equal(await check({row:{created_at:new Date(now-1)}}),undefined)
 assert.equal(await check({row:{created_at:new Date(now+1)}}),'invalid_time')
 assert.equal(await check({policy:{mode:'halt'},row:{created_at:new Date(now-1)}}),'disabled')
 assert.equal(await check({policy:{version:'other'}}),'version')
 assert.equal(reads,before)
 const hash=x=>cryptoHash('sha256').update(JSON.stringify(x)).digest('hex')
 const inspect=async({extra={},person={},row={},url='ok',checked={},actual='file',links=[['ok']],id='file',policy={},at=now,kind=pack,expected=true}={})=>{
  const probe=directEvidence({db:{query:async()=>({rows:[{...baseline,target:{...target,...extra},...row}]})},metadata:pack,
   docs:{read:async()=>({documentId:actual})},issuedLink:async()=>url,verify:async t=>{assert(url);return {...t,...checked}},
   locate:(doc,where)=>{assert.deepEqual(where,{document_id:'file',tab_id:'tab',code:'example'});return ({cta:{fragments:links.map(a=>({chars:a.map(u=>({style:u?{link:{url:u}}:{}}))}))}})}})
  const subject={...member,...person,[deliveryEvidence]:()=>probe(member,id)}
  return enrollmentPolicy(kind,subject,member,{...rule,...policy},at,1)
 }
 for(const sourceMode of ['classroom_homework','explicit_test_fixture'])assert.equal(await inspect({extra:{sourceMode}}),undefined)
 assert.equal(await inspect({row:{target:null}}),undefined)
 for(const x of [{row:{verified_at:null}},{url:null},{checked:{documentId:'x'}},{actual:'x'},{links:[]},{links:[[]]},{links:[['ok','x']]},{links:[['ok'],['x']]},{links:[[null]]}])
  assert.equal((await inspect(x)).reason,'missing_link')
 for(const person of [{courseId:'401'},{ownerId:'other'}])assert.equal((await inspect({person})).reason,'inconsistent_proof')
 for(const extra of [{courseId:'x1'},{courseId:'1x'},{courseId:'0'},{courseId:1},{googleUserId:' '},{googleUserId:1},{submissionId:1},{documentId:''}])
  assert.equal((await inspect({extra,id:null})).reason,'inconsistent_proof')
 for(const created_at of [0,'invalid',-1])assert.equal((await inspect({row:{created_at}})).reason,'invalid_time')
 assert.equal((await inspect({policy:{code:'bad'}})).reason,'version')
 const key=JSON.stringify(['assignment','400','example','100','200'])
 assert.equal((await inspect({policy:{disabled:[key]}})).reason,'disabled')
 const result=await inspect({row:{created_at:now-1},policy:{include:[key]}})
 assert.equal(result.reason,'verified')
 const delivery=hash(['LH6','v1',key])
 assert.equal(result.receipt.correlation,hash(['100','200','listening_homework','example']))
 assert.equal(result.receipt.proof,hash(['binding',delivery,'student','500','300','file','tab']))
 assert.equal(result.receipt.registeredAt,new Date(now-1).toISOString())
 const rh=await inspect({kind:{...pack,id:'RH6'}})
 assert.equal(rh.receipt.correlation,hash(['100','200','reading_homework','example']))
 const empty=await inspect({url:'',links:[['ok']]})
 assert.equal(empty.reason,'missing_link')
 let callback
 const saveTimer=global.setTimeout
 try{
 global.setTimeout=(fn,ms)=>{assert.equal(ms,2500);callback=fn;queueMicrotask(fn);return 1}
 const delayed={...member,[deliveryEvidence]:async()=>({target,binding:'demo',registeredAt:now,started:0,verify:()=>new Promise(resolve=>saveTimer(()=>resolve(true),10))})}
 const timeout=await enrollmentPolicy(pack,delayed,member,rule,now,1)
 assert.equal(timeout.reason,'verification_timeout')
 assert(callback)
 }finally{global.setTimeout=saveTimer}
})
