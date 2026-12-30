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
