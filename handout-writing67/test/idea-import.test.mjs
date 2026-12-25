import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rememberClears,canFillIdea} from '../src/idea-import.mjs';

test('an empty idea is importable only when untouched',()=>{
  for(const activity of ['lesson5','lesson7','lesson9']){
    for(const field of ['idea1','idea2']){
      const other=field==='idea1'?'idea2':'idea1';
      const before={responses:{[field]:'a'}};
      const after={activity,responses:{[field]:'  ',[other]:''}};
      assert.equal(canFillIdea(before,field,new Set()),false);
      assert.equal(canFillIdea(after,field,new Set([field])),false);
      assert.equal(canFillIdea(after,field,new Set()),true);
      rememberClears(before,after);
      assert.deepEqual(after.clearedIdeas,{[field]:true});
      assert.equal(canFillIdea(after,field,new Set()),false);
      assert.equal(canFillIdea(after,other,new Set()),true);
      rememberClears({responses:{[other]:'b'}},after);
      assert.deepEqual(after.clearedIdeas,{idea1:true,idea2:true});
    }
  }
  for(const [activity,a,b] of [['lesson8','a',''],['lesson9','a','b'],['lesson9','  ',''],['lesson9','','']]){
    const after={activity,responses:{idea1:b}};
    rememberClears({responses:{idea1:a}},after);
    assert.equal(after.clearedIdeas,undefined);
  }
});
test('legacy draft missing a key',()=>{
  const after={activity:'lesson9',responses:{}};
  assert.equal(canFillIdea(after,'idea1',new Set()),true);
  rememberClears({responses:{idea1:'a'}},after);
  assert.deepEqual(after.clearedIdeas,{idea1:true});
});
