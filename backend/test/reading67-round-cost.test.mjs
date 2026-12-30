import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeRounds} from '../src/reading-listening67/web-round-cost.mjs';
const row={call_id:'a',round_no:2,phase:'repair',status:'applied',response:{gatewayMeta:{operation_id:'x',attempt_id:'z'}},metadata:{targets:['E2','D1']}};
const ledger={operation_id:'x',attempts:[{attempt_id:'y'},{attempt_id:'z'}],input_tokens:37,output_tokens:25,reasoning_tokens:10,estimated_cost:'0.004'};
test('one shared operation, two attempts, replay and duplicated join',()=>{
  const t=summarizeRounds([row,row,{...row,call_id:'b'}],[ledger]);
  assert.deepEqual(t,{requests:1,additional:1,unknown:0,unmatched:0,replays:1,input:37,output:25,missingUsage:0,estimatedCost:0.004,unpriced:0,groups:[{phase:'repair',input:37,output:25,cost:0.004,attempts:2,targets:['E2','D1'],purpose:'repair'}]});
});
test('unknown outcomes and mismatched receipts are separate',()=>{
  const t=summarizeRounds([row,{...row,call_id:'b',status:'unknown'}],[{...ledger,attempts:[{attempt_id:'wrong'}]}]);
  assert.equal(t.requests,0);assert.equal(t.unknown,1);assert.equal(t.unmatched,1);
  assert.throws(()=>summarizeRounds([row,{...row,phase:'review'}],[ledger]),/CONFLICTING/);
  assert.throws(()=>summarizeRounds([row],[ledger,ledger]),/AMBIGUOUS/);
});
test('missing price and usage differ from explicit zero',()=>{
  for(const price of [null,undefined,'',false,' ','-1',-1,Infinity,0,'0']){
    const t=summarizeRounds([{...row,phase:'initial',round_no:1}],[{...ledger,input_tokens:null,estimated_cost:price}]);
    assert.equal(t.additional,0);assert.equal(t.missingUsage,1);
    assert.equal(t.groups[0].input,null);
    assert.equal(t.unpriced,[0,'0'].includes(price)?0:1);
  }
});

test('coercible amount containers do not make an invoice',()=>{
 for(const estimated_cost of [[],['1'],true,null])assert.equal(summarizeRounds([row],[{...ledger,estimated_cost}]).unpriced,1);
});
