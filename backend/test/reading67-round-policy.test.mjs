import assert from 'node:assert/strict';
import {policyForSubmission} from '../src/reading-listening67/web-round-policy.mjs';
const scope={ownerId:'demo',courseId:'course',code:'67-reading-green-roofs',version:'v1'};
const pin='a'.repeat(64);
const grader={validationVersion:'current',pins:{sha256:pin}};
const since='2026-12-30T00:00:00.000Z';
const config={since,version:'v1',validation:'current',pin,measure:true,observeCycles:true,unitRule:true,
  reviewRouteReady:true,resolveUnits:true,allowFence:true,strictJson:'true'};
async function policy(overrides={},receipt={eligible:true,current_receipt:true},code=scope.code){
 const tx={async query(sql,args){
   assert.deepEqual(args,['demo','course',code,'v1',2,since,5]);
   return {rows:[receipt]};
 }};
 return policyForSubmission(tx,{...scope,code},{run_no:2,revision:5},grader,JSON.stringify({[code]:{...config,...overrides}}));
}
assert.deepEqual(await policy(),{revision:1,since,measure:true,observeCycles:true,unitRule:true});
for(const wrong of [{version:'old'},{pin:'b'.repeat(64)},{validation:'old'},{since:'2026-12-30'},{since:'2026-02-30T00:00:00.000Z'}])
 assert.equal(await policy(wrong),undefined);
for(const receipt of [{eligible:false,current_receipt:true},{eligible:true,current_receipt:false},{eligible:null,current_receipt:null}])
 assert.equal(await policy({},receipt),undefined);
assert.equal(await policy({},undefined,'listening'),undefined);
assert.deepEqual(await policy({},undefined,'67-reading-the-desolenator'),{revision:1,since,measure:true});

const tx4={query:async()=>({rows:[{eligible:true,current_receipt:true}]})};
const mounted=(read,who=grader)=>policyForSubmission(tx4,scope,{run_no:2,revision:5},who,'@mounted',read);
let enabled=JSON.stringify({[scope.code]:{...config,focusedRepair:true}});
const reader=async (path,enc)=>{
 assert.equal(path,'/run/reading67-rounds/policy.json');
 assert.equal(enc,'utf8');
 return enabled;
};
const admitted=await mounted(reader);
assert.equal(admitted.focusedRepair,true);
enabled='{}';
assert.equal(await mounted(reader),undefined);
assert.equal(admitted.focusedRepair,true);
const newSince='2026-12-31T00:00:00.000Z';
const switched={...config,since:newSince,dispatch:'reading67-once-v1',adjudication:true,previous:config};
async function switchedPolicy(start,receipt=true,value=switched){
  const tx={query:async(sql,args)=>({rows:[{eligible:start>=args[5],current_receipt:receipt}]})};
  return policyForSubmission(tx,scope,{run_no:2,revision:5},grader,JSON.stringify({[scope.code]:value}));
}
assert.deepEqual(await switchedPolicy(since),await policy());
assert.equal((await switchedPolicy(newSince)).bounded,true);
assert.equal(await switchedPolicy(since,false),undefined);
assert.equal(await switchedPolicy('2026-12-29T00:00:00.000Z'),undefined);
assert.equal(await switchedPolicy(since,true,{...switched,previous:{...config,dispatch:'reading67-once-v1'}}),undefined);
assert.equal(await switchedPolicy(since,true,{...switched,previous:{...config,pin:'d'.repeat(64)}}),undefined);
assert.equal((await switchedPolicy(newSince,true,{...switched,adjudication:false})).resolveUnits,undefined);
for(const value of ['{','null',JSON.stringify({[scope.code]:{...config,since:[since]}})]){
 enabled=value;
 assert.equal(await mounted(reader),undefined);
}
assert.equal(await mounted(async()=>{throw Error('unavailable')}),undefined);
for(const malformed of ['x'+pin,pin+'x']){
 enabled=JSON.stringify({[scope.code]:{...config,pin:malformed}});
 assert.equal(await mounted(reader,{...grader,pins:{sha256:malformed}}),undefined);
}
