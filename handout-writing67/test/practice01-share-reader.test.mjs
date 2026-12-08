import test from 'node:test';
import assert from 'node:assert/strict';
import { readPractice01PublicShare } from '../src/writing-practice01-share-reader.mjs';

const id='6b167d60-5f90-83ec-a605-c072766db2e3';
const url='https://chatgpt.com/share/'+id;

test('accepts a canonical public Share and retains only role, message reference, and text', async()=>{
  let received;
  const value=await readPractice01PublicShare('https://chat.openai.com/share/'+id+'?source=test',async input=>{
    received=input;
    return {source:'direct',conversationTitle:'Test metadata',messages:[
      {role:'user',id:'one',text:'I disagree. Yet numeracy matters in some settings.',create_time:100},
      {role:'assistant',id:'two',text:'Your conclusion states the condition.',create_time:101},
    ]};
  });
  assert.equal(received,url);
  assert.deepEqual(Object.keys(value),['messages']);
  assert.deepEqual(value.messages.map(message=>Object.keys(message)),[['id','role','text'],['id','role','text']]);
});

test('rejects outside hosts without fetching and reports malformed transcripts', async()=>{
  const fetch=()=>assert.fail('Invalid URLs must be stopped before reading');
  for(const input of ['https://example.com/share/'+id,'http://chatgpt.com/share/'+id,url+'/../other','https://other@chatgpt.com/share/'+id]) {
    await assert.rejects(()=>readPractice01PublicShare(input,fetch),{code:'SHARE_URL_INVALID'});
  }
  await assert.rejects(()=>readPractice01PublicShare(url,async()=>({messages:[]})),{code:'SHARE_TRANSCRIPT_INVALID'});
});
