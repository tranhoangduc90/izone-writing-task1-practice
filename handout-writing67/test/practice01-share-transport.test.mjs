import test from 'node:test';
import assert from 'node:assert/strict';
import {createPractice01ShareClient,createPractice01ShareServer} from '../src/writing-practice01-share-transport.mjs';

const id='6b167d60-5f90-83ec-a605-c072766db2e3';
const path='/share/'+id;
const key='Q51TestToken_1234567890_1234567890_123456789012';
const auth={Authorization:'Bearer '+key};

test('reader serves one fixed host and requires the private service grant',async t=>{
  const logs=[];
  const service=createPractice01ShareServer({key,readPublic:async url=>{
    logs.push(url);
    return {messages:[{id:'first',role:'user',text:'My stance is limited.'}]};
  }});
  await new Promise(resolve=>service.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>service.close(resolve)));
  const local='http://127.0.0.1:'+service.address().port;
  assert.equal((await fetch(local+path)).status,403);
  assert.equal((await fetch(local+path+'?URL=https://elsewhere.example',{headers:auth})).status,404);
  assert.equal((await fetch(local+path,{method:'POST',headers:auth})).status,404);
  assert.deepEqual(logs,[]);
  const client=createPractice01ShareClient({endpoint:'http://share-reader:8078',key,fetcher:(url,options)=>
    fetch(local+new URL(url).pathname,options)});
  assert.deepEqual((await client('https://www.chatgpt.com'+path)).messages,
    [{id:'first',role:'user',text:'My stance is limited.'}]);
  assert.deepEqual(logs,['https://chatgpt.com'+path]);
});

test('reader client rejects a substituted outbound target and preserves attachment handling',async()=>{
  assert.throws(()=>createPractice01ShareClient({endpoint:'https://example.com',key}),{code:'Q51_SHARE_READER_CONFIG_INVALID'});
  const client=createPractice01ShareClient({endpoint:'http://share-reader:8078',key,fetcher:async()=>
    Response.json({detail:'FIRST_USER_ATTACHMENT_ONLY'},{status:422})});
  await assert.rejects(()=>client('https://chatgpt.com'+path),{shareReadDetail:'FIRST_USER_ATTACHMENT_ONLY'});
});
