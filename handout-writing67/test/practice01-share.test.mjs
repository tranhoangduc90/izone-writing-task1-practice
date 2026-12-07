import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyPractice01Conversation, PRACTICE01_TOPIC, PRACTICE01_SHARE_POLICY, practice01ShareAnalyzer } from '../src/writing-practice01-share.mjs';
import { validateLesson } from '../src/lessons.mjs';
import { outlineRelation } from '../src/workflow.mjs';

const phrase = (id, quote) => ({ id, quote });
const message = (id, role, text) => ({ id, role, text });

const conversation = { messages: [
  message('1','user', PRACTICE01_TOPIC),
  message('2','assistant','What exactly do you need to compare?'),
  message('3','user','I need to decide which skill matters more in ordinary life. I generally disagree.'),
  message('4','assistant','Compare the two skills in one situation first.'),
  message('5','user','For a group trip, costs can be checked by one person, but people have to agree what everyone can afford.'),
  message('6','assistant','Which ideas will you use?'),
  message('7','user','Body 1: track shopping costs and check change when paying.'),
  message('8','user','Body 2: agree what each person can afford and resolve disputes about the plans.'),
  message('9','assistant','Your position is that communication matters more overall. Body 1: track shopping costs and check change. Body 2: negotiate a budget people can afford and resolve planning disputes.'),
] };

const correct = { milestones: [
  {stage:'analysis',answers:[phrase('3','which skill matters more in ordinary life')]},
  {stage:'brainstorm',answers:[phrase('5','people have to agree what everyone can afford')]},
  {stage:'opinion',stance:'disagree',answers:[phrase('3','I generally disagree')]},
  {stage:'ideas',body1:[phrase('7','track shopping costs'),phrase('7','check change when paying')],
    body2:[phrase('8','agree what each person can afford'),phrase('8','resolve disputes about the plans')]},
  {stage:'summary',id:'9',stanceQuote:'communication matters more overall',
    body1Quote:'track shopping costs and check change',body2Quote:'negotiate a budget people can afford and resolve planning disputes'},
] };

test('recognizes Q51 with a copied opening, four distinct selections and a stance stated earlier', async () => {
  const value = await verifyPractice01Conversation(conversation, async () => correct);
  assert.equal(value.status,'accepted');
  assert.equal(value.policy,PRACTICE01_SHARE_POLICY);
  assert.equal(value.stance,'disagree');
  assert.match(value.fingerprint,/^[a-f0-9]{64}$/);
});

test('rejects a different examination and a starter with no student dialogue', async () => {
  const doNotAnalyze = () => assert.fail('An unsupported transcript reached grading');
  const wrong = { messages: [message('1','assistant','Should children learn music?')] };
  assert.equal((await verifyPractice01Conversation(wrong,doNotAnalyze)).stage,'topic');
  const starter = { messages: [message('1','assistant',PRACTICE01_TOPIC)] };
  assert.equal((await verifyPractice01Conversation(starter,doNotAnalyze)).stage,'analysis');
});

test('requires evidence from the student and a summary after the last decision', async () => {
  const late = structuredClone(conversation);
  [late.messages[7],late.messages[8]] = [late.messages[8],late.messages[7]];
  assert.equal((await verifyPractice01Conversation(late,async () => correct)).stage,'summary');
  const forged = structuredClone(correct);
  forged.milestones[3].body1[0] = phrase('9','track shopping costs');
  await assert.rejects(() => verifyPractice01Conversation(conversation,async () => forged), {code:'SHARE_EVIDENCE_INVALID'});
  const duplicated = structuredClone(correct);
  duplicated.milestones[3].body2[0] = duplicated.milestones[3].body1[0];
  await assert.rejects(() => verifyPractice01Conversation(conversation,async () => duplicated), {code:'SHARE_EVIDENCE_INVALID'});
});

test('rejects final sheets without three distinct quotes in the final assistant message', async () => {
  const missing=structuredClone(correct);
  delete missing.milestones.at(-1).body2Quote;
  await assert.rejects(() => verifyPractice01Conversation(conversation,async () => missing), {code:'SHARE_EVIDENCE_INVALID'});
  const stale=structuredClone(correct);
  stale.milestones.at(-1).stanceQuote='I generally disagree';
  await assert.rejects(() => verifyPractice01Conversation(conversation,async () => stale), {code:'SHARE_EVIDENCE_INVALID'});
});

test('the analysis prompt requests Q51 stance values only', async () => {
  const analyze = practice01ShareAnalyzer(async ({prompt}) => {
    assert.match(prompt,/agree, disagree hoặc partly_agree/);
    assert.doesNotMatch(prompt,/positive hoặc negative/);
    assert.match(prompt,/stanceQuote, body1Quote, body2Quote/);
    return {outputText:JSON.stringify(correct)};
  });
  assert.deepEqual(await analyze({messages:conversation.messages}),correct);
});

test('registers distinct ideas and outline configurations and accepts a one-sided stance', async () => {
  for (const activity of ['practice01-ideas','practice01-outline']) {
    const definition = JSON.parse(await readFile(new URL('../lesson-definitions/'+activity+'.json',import.meta.url),'utf8'));
    const saved = validateLesson({...definition,classes:['LAB-Q51'],defaultClass:'LAB-Q51',promptVersion:activity+'-rubric-v1'},activity);
    assert.equal(saved.topic,PRACTICE01_TOPIC);
    assert.equal(saved.bodies.length,2);
  }
  const complete = {activity:'practice01-ideas',outlineOnly:true,responses:{stance:'disagree'},
    practice:{status:'accepted',policy:PRACTICE01_SHARE_POLICY},steps:{
      body1_topic:{status:'passed',direction:'disagree'},body2_topic:{status:'passed',direction:'disagree'},
    }};
  assert.equal(outlineRelation(complete),'passed');
  assert.equal(outlineRelation({...complete,responses:{stance:'agree'}}),'stance');
  assert.equal(outlineRelation({...complete,practice:{status:'queued'}}),'waiting');
});
