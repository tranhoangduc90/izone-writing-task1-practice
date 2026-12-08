import assert from 'node:assert/strict';
import test from 'node:test';
import {createPractice01SyntheticCheck} from '../src/writing-practice01-synthetic-check.mjs';
import {PRACTICE01_STARTER,PRACTICE01_TOPIC} from '../src/writing-practice01-share.mjs';

const example='https://chatgpt.com/share/00000000-0000-0000-0000-000000000068';
const pId='679d9e8f-0794-404d-803b-3bcf44e9eb7e';
const sections=purpose=>({id:purpose,role:'assistant',text:PRACTICE01_TOPIC});
function storeFor(url) {
  const session={ref:'test',practice:{id:pId,leaseToken:'lease',status:'processing',url}};
  return {session, async claimLesson4Share(){return session;},async edit(_ref,fn){return fn(session);}};
}

test('the QA job neither reads unapproved Share links nor pays the analyzer for them',async()=>{
  const store=storeFor('https://chatgpt.com/share/00000000-0000-0000-0000-000000000069');
  const unexpected=()=>assert.fail('An unapproved link left the synthetic lab');
  await createPractice01SyntheticCheck({store,allowedExample:example,readShare:unexpected,callAI:unexpected})();
  assert.equal(store.session.practice.status,'retry');
  assert.equal(store.session.practice.errorCode,'SHARE_EXAMPLE_REQUIRED');
});

test('the QA job rejects the starter before reading and requires a distinct configured example',async()=>{
  const store=storeFor(PRACTICE01_STARTER);
  const unexpected=()=>assert.fail('A starter link entered the evaluator');
  assert.throws(()=>createPractice01SyntheticCheck({store,allowedExample:PRACTICE01_STARTER,readShare:unexpected,callAI:unexpected}),{code:'SHARE_EXAMPLE_REQUIRED'});
  await createPractice01SyntheticCheck({store,allowedExample:example,readShare:unexpected,callAI:unexpected})();
  assert.equal(store.session.practice.status,'rejected');
  assert.equal(store.session.practice.stage,'starter');
});

test('the analyzer is bound to the submitted practice ID and completed dialogue',async()=>{
  const store=storeFor(example);
  const readShare=async url=>{
    assert.equal(url,example);
    return {messages:[sections('starter'),{id:'student',role:'user',text:'I disagree when people must reach an agreement.'}]};
  };
  const callAI=async ({operationKey})=>{
    assert.equal(operationKey,'handout-writing67:practice01-q51-share:'+pId);
    return {outputText:JSON.stringify({milestones:[]})};
  };
  await createPractice01SyntheticCheck({store,allowedExample:example,readShare,callAI})();
  assert.equal(store.session.practice.status,'rejected');
  assert.equal(store.session.practice.stage,'analysis');
});
