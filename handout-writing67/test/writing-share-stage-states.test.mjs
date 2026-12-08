import assert from 'node:assert/strict';
import test from 'node:test';
import { LESSON4_TOPIC, lesson4ShareAnalyzer, verifyLesson4Conversation } from '../src/writing-lesson4-share.mjs';
import { LESSON6_TOPIC } from '../src/writing-lesson6.mjs';
import { lesson6ShareAnalyzer, verifyLesson6Conversation } from '../src/writing-lesson6-share.mjs';

const assign = (names, selected, value) => Object.fromEntries(names.map(name=>[name,name===selected?value:'not_observed']));
const lesson4=['analysis','reasons','effects','ideas','opinion','summary'];
const lesson6=['analysis','brainstorm','ideas','opinion','summary'];
const input=topic=>({messages:[
  {id:'a',role:'assistant',text:topic},
  {id:'u',role:'user',text:'Em đang nghĩ nhanh và chưa chốt ý.'},
]});
const fake=answer=>async()=>answer;

for(const [lesson, topic, stages, verify] of [
  [4,LESSON4_TOPIC,lesson4,verifyLesson4Conversation],
  [6,LESSON6_TOPIC,lesson6,verifyLesson6Conversation],
]){
  test('Lesson '+lesson+' phân biệt còn thiếu mốc và ngữ cảnh bị cắt',async()=>{
    const data=input(topic);
    assert.equal((await verify(data,fake({milestones:[],stageStates:assign(stages,'','not_observed')}))).stage,'analysis');
    await assert.rejects(verify(data,fake({milestones:[],stageStates:assign(stages,'analysis','insufficient_context')})),
      {code:'SHARE_CONTEXT_INSUFFICIENT'});
    await assert.rejects(verify(data,fake({milestones:[],stageStates:assign(stages,'analysis','found')})),
      {code:'SHARE_EVIDENCE_INVALID'});
  });
}

test('mẫu prompt Writing dùng bằng chứng và lựa chọn cuối cho các thân bài',async()=>{
  const prompts=[];
  const callAI=async({prompt})=>{
    prompts.push(prompt);
    return {outputText:'{"milestones":[]}'};
  };
  await lesson4ShareAnalyzer(callAI)({topic:LESSON4_TOPIC,messages:[],stages:lesson4});
  await lesson6ShareAnalyzer(callAI)({messages:[]});
  for(const prompt of prompts) {
    assert.match(prompt,/stageStates/);
    assert.match(prompt,/insufficient_context/);
    assert.match(prompt,/not_observed/);
    assert.match(prompt,/lựa chọn.* cuối/i);
  }
});
