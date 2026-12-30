import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedProvider,providerMismatch,replayProviderFailure} from '../src/reading-listening67/web-provider-contract.mjs';
const model='gpt-6.2-sol', requested='gemini-3.6-flash';
const id='12345678-abcd-4123-9000-123456789abc';
const other='12345678-abcd-4123-9000-123456789abd';
const attempt={attempt_id:id,status:'success',model,provider:'openai'};
const good={model,requested_gemini_model:requested,attempt_id:id,operation_id:other,operation_key:'gateway:'+id,output_kind:'plain',fallback_used:false,provider:'openai',dispatcher_worker:'openai',attempts:[attempt]};
function check(m,legacy=true,pin=requested,version=model){return approvedProvider({gatewayMeta:m,modelVersion:version},pin,legacy);}
test('only confirmed direct route or pinned legacy worker',()=>{
 assert.equal(approvedProvider(null,requested,true),false);
 assert.equal(check({...good,requested_gemini_model:'other'},true,'other'),false);
 for(const operation_id of ['x'+other,other+'x'])assert.equal(check({...good,operation_id}),false);
 assert.equal(check(good,false),true);
 assert.equal(check(good,true,'wrong'),false);
 assert.equal(check(good,true,requested,'wrong'),false);
 for(const key of Object.keys(good)){
  const wrong={...good};delete wrong[key];assert.equal(check(wrong),false,key);
  assert.equal(check({...good,[key]:'other'}),false,key);
 }
 for(const field of ['fallback_provider','fallback_model','worker','thinking_level','model_id'])
   assert.equal(check({...good,[field]:model}),false,field);
 for(const attempts of [[null],[],[attempt,attempt],{0:attempt,length:1},...Object.keys(attempt).map(k=>[{...attempt,[k]:'bad'}])])
   assert.equal(check({...good,attempts}),false);
 for(const bad of [null,undefined,[],false,'x',1])assert.equal(check(bad),false);
 for(const patch of [{fallback_used:true},{fallback_used:0},{operation_id:id},{operation_key:'gateway:X'},{operation_key:'unknown:'+id},{operation_id:[id]},{operation_key:[id]},{attempt_id:'bad',attempts:[{...attempt,attempt_id:'bad'}]}])
   assert.equal(check({...good,...patch}),false);
 for(const legacy of [{worker:'worker'},{worker:'worker',provider:'google'}]){
  assert.equal(check(legacy),true);
  assert.equal(check(legacy,false),false);
  for(const field of [{fallback_used:true},{dispatcher_worker:'openai'},{requested_gemini_model:requested},{provider:'vercel'}])assert.equal(check({...legacy,...field}),false);
 }
});
test('provider error replay is restricted to untouched initial response',()=>{
 const error='GRADER_PROVIDER_CHANGED';
 const s={phase:'repair',lastRepairError:{message:error},issues:[{targetId:null}]};
 assert.ok(providerMismatch({code:error}));
 assert.ok(providerMismatch({message:error}));
 assert.ok(!providerMismatch({message:'invalid'}));
 assert.ok(!providerMismatch(undefined));
 assert.ok(replayProviderFailure(s));
 for(const patch of [{issues:null},{phase:'review'},{lastRepairError:{}},{aiValue:{}},{value:{}},{approved:{a:true}},{targetRetries:1},{issues:[]},{issues:[{targetId:'a'}]},{issues:[{targetId:null},{targetId:null}]}])
  assert.ok(!replayProviderFailure({...s,...patch}));
 assert.ok(!replayProviderFailure(null));
});
