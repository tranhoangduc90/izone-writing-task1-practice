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

const fashionStarter = {id:'starter', role:'user', text:`Hướng dẫn phân tích và tìm ý cho đề: **${FASHION_TOPIC}**`};
const openingWithoutTopic = {id:'open', role:'assistant', text:'Đề bài của chúng ta là:\n\nĐầu tiên, đề yêu cầu em làm những gì?'};
const promptOpenedConversation = [fashionStarter, openingWithoutTopic, ...messages.slice(1)];

test('Fashion checks a chat whose first prompt contains the exact topic and excludes that prompt from evidence', async()=>{
  const reply = await verifyFashionConversation({messages:promptOpenedConversation}, async({messages:eligible})=>{
    assert.deepEqual(eligible.map(message=>message.id),messages.map(message=>message.id));
    return {milestones};
  });
  assert.equal(reply.status,'accepted');
  assert.equal(reply.stance,'negative');
});

test('Fashion still requires the learner to analyze the prompt topic', async()=>{
  assert.equal((await verify(promptOpenedConversation,milestones.slice(1))).stage,'analysis');
  assert.equal((await verify(promptOpenedConversation.slice(0,2))).stage,'analysis');
  const quotedPrompt = milestones.map(m=>m.stage==='analysis'
    ? {...m,answers:[quote('starter','the latest fashion')]}
    : m);
  await assert.rejects(verify(promptOpenedConversation,quotedPrompt),{code:'SHARE_EVIDENCE_INVALID'});
});

test('Fashion rejects a different prompt and a topic pasted partway through the chat', async()=>{
  const wrongTopic = {...fashionStarter,text:'Why do people wear school uniforms?'};
  const unrelatedOpening = {...openingWithoutTopic,text:'Let us analyze school uniforms.'};
  for (const rows of [
    [wrongTopic, openingWithoutTopic, ...messages.slice(1)],
    [{...wrongTopic,id:'earlier-user'}, {...unrelatedOpening,id:'earlier-assistant'}, ...promptOpenedConversation],
  ]) {
    const reply=await verifyFashionConversation({messages:rows}, async()=>{
      assert.fail('Wrong topic should stop before analysis');
    });
    assert.equal(reply.stage,'topic');
  }
});
