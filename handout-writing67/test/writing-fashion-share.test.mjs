import test from 'node:test';
import assert from 'node:assert/strict';
import { FASHION_TOPIC, FASHION_SHARE_POLICY, verifyFashionConversation } from '../src/writing-fashion-homework.mjs';

const messages = [
  {id:'open', role:'assistant', text:FASHION_TOPIC},
  {id:'analysis', role:'user', text:'Trả lời vì sao và tích cực hay tiêu cực về việc chạy theo mốt.'},
  {id:'brainstorm', role:'user', text:'Áp lực hòa nhập và quảng cáo. Người mua dễ bị áp lực chi tiêu.'},
  {id:'opinion', role:'user', text:'Nhìn chung đây là xu hướng tiêu cực.'},
  {id:'ideas', role:'user', text:'Áp lực hòa nhập, quảng cáo, chi tiêu quá mức, rác thải quần áo.'},
  {id:'summary', role:'assistant', text:'Thân 1 nói áp lực hòa nhập và quảng cáo. Thân 2 nêu chi tiêu quá mức và rác thải quần áo.'},
];
const quote = (id, text) => ({id, quote:text});
const milestones = [
  {stage:'analysis', answers:[quote('analysis','vì sao và tích cực hay tiêu cực')]},
  {stage:'brainstorm', answers:[quote('brainstorm','Người mua dễ bị áp lực chi tiêu.')]},
  {stage:'ideas', reasons:[quote('ideas','Áp lực hòa nhập'),quote('ideas','quảng cáo')],
    effects:[quote('ideas','chi tiêu quá mức'),quote('ideas','rác thải quần áo')]},
  {stage:'opinion', stance:'negative', answers:[quote('opinion','xu hướng tiêu cực')]},
  {stage:'summary', id:'summary'},
];
const verify = (rows=messages, evidence=milestones) => verifyFashionConversation({messages:rows}, async()=>({milestones:evidence}));

test('Fashion accepts a final idea choice after the opinion when the summary follows', async()=>{
  const reply=await verify();
  assert.equal(reply.status,'accepted');
  assert.equal(reply.policy,FASHION_SHARE_POLICY);
  assert.equal(reply.stance,'negative');
});

test('Fashion starter and a missing final summary stay locked', async()=>{
  assert.equal((await verify(messages.slice(0,1))).stage,'analysis');
  assert.equal((await verify(messages,milestones.filter(m=>m.stage!=='summary'))).stage,'summary');
});

test('Fashion rejects an old summary and a choice attributed to the chatbot', async()=>{
  const early = [...messages.slice(0,4),messages[5],messages[4]];
  assert.equal((await verify(early)).stage,'summary');
  const invalid = milestones.map(m=>m.stage==='ideas'?{...m,reasons:[quote('summary','áp lực hòa nhập'),m.reasons[1]]}:m);
  await assert.rejects(verify(messages,invalid), {code:'SHARE_EVIDENCE_INVALID'});
});
