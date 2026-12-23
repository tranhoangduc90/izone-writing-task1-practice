import test from 'node:test';
import assert from 'node:assert/strict';
import {sync} from './source.mjs';
import * as reading from '../../backend/src/reading-listening67/share-chain.mjs';
import * as writing from '../../handout-writing67/src/share-chain.mjs';

test('both Docker inputs must be current', () => sync());
const row = (id, text) => ({id: String(id), role: id % 2 ? 'user' : 'assistant', text});
const first = [row(1,'x'.repeat(100)),row(2,'Question A'),row(3,'SOS'),row(4,'y'.repeat(15))];
const next = (api, rows) => [
  row(1, api.resumeText(rows,'lesson').message), row(2,'Ready'), row(3,'SOS'), row(4,'z'.repeat(15)),
];
for (const [name, api] of Object.entries({reading,writing})) {
  test(name + ' preserves single-link attachment and multi-link order', async () => {
    const a = {messages:first, files:['fixture']};
    const b = {messages:next(api,first)};
    const c = {messages:next(api,[...first,...b.messages.slice(2)])};
    const read = (keys, scope='lesson') => api.readChain(keys, async key => ({a,b,c})[key],scope);
    assert.equal(await read(['a']),a);
    const chain = await read(['a','b','c']);
    assert.deepEqual(chain.messages.map(m=>m.sourceIndex),[0,0,0,0,1,1,2,2]);
    assert.deepEqual(chain.continuation.map(x=>[x.begin,x.end]),[[0,4],[4,6],[6,8]]);
    // Multi-link results only expose messages and continuation in the original API.
    assert.deepEqual(Object.keys(chain).sort(),['continuation','messages']);
    for (const keys of [[],['b'],['a','c'],['a','a'],['a','b','c','d'],['a','missing'],['b','a']])
      await assert.rejects(read(keys), {code:'SHARE_CONTINUATION_INVALID'});
    await assert.rejects(read(['a','b'],'another'), {code:'SHARE_CONTINUATION_INVALID'});
    const last = b.messages.pop();
    await assert.rejects(read(['a','b']));
    b.messages.push(last);
    assert.equal((await read(['a','b'])).messages.length,6);
    b.messages[0].create_time = 1;
    const timed = {messages:first.map(m=>({...m,create_time:2}))};
    await assert.rejects(api.readChain(['a','b'],async k=>k==='a'?timed:b,'lesson'));
  });
  test(name + ' rejects stale drafts, normalized duplicates and invalid saved counts', () => {
    const save = (saved,links=[' A ','b','C'],prev=null) => api.revise(prev,{links,saved,version:0},s=>s.trim());
    const draft = save(2);
    assert.deepEqual(draft,{links:['a','b','c'],version:1,saved:2});
    assert.throws(()=>save(1,undefined,draft),{code:'SHARE_DRAFT_CONFLICT',status:409});
    assert.throws(()=>save(0,[' A ','a']),{code:'SHARE_DUPLICATE'});
    for (const count of [-1,0.5,3]) assert.throws(()=>save(count));
    assert.throws(()=>save(2,['a']));
    assert.equal(save(0,[]).saved,0);
    assert.throws(()=>save(0,['a','b','c','d']),{code:'SHARE_URL_INVALID'});
  });
  test(name + ' checks exact message and merged length limits', async () => {
    const extra = 60000 - api.resumeText(first,'lesson').message.length;
    const padded = n => [row(1,'x'.repeat(100+n)),...first.slice(1)];
    assert.equal(api.resumeText(padded(extra),'lesson').message.length,60000);
    assert.throws(()=>api.resumeText(padded(extra+1),'lesson'),{code:'SHARE_TOO_LONG'});
    const b = next(api,first);
    const remaining = 160000 - [...first,b[2]].reduce((s,m)=>s+m.text.length,0);
    const read = n => api.readChain(['a','b'],async k=>({messages:k==='a'?first:[...b.slice(0,3),row(4,'t'.repeat(n))]}),'lesson');
    assert.equal((await read(remaining)).messages.length,6);
    await assert.rejects(read(remaining+1),{code:'SHARE_TOO_LONG'});
  });
}
test('reading retains SOS context and accepts old handovers, writing keeps its original format', async () => {
  const read = (api, origin) => api.readChain(['a','b'],async key=>({messages:key==='a'?first:next(origin,first)}),'lesson');
  assert.match(reading.resumeText(first,'lesson').message,/Question A/);
  assert.doesNotMatch(writing.resumeText(first,'lesson').message,/Question A/);
  assert.equal((await read(reading,writing)).messages.length,6);
  await assert.rejects(read(writing,reading));
});

test('rejects invalid lists before reading any source', async () => {
  for (const api of [writing,reading]) for (const urls of [[],['a','a'],['a','b','c','d']]) {
    let calls=0;
    await assert.rejects(api.readChain(urls,async()=>{calls++;},'lesson'),{code:'SHARE_CONTINUATION_INVALID'});
    assert.equal(calls,0);
  }
});

test('reading validates each role, both trimmed formats and the last timestamp', async () => {
  const read = (a,b) => reading.readChain(['a','b'],async key=>({messages:key==='a'?a:b}),'lesson');
  const invalid = {code:'SHARE_CONTINUATION_INVALID'};
  for (const api of [reading,writing]) {
    const a = first.map(m=>({...m,text:m.text+'  ',create_time:m.id==='4'?20:5}));
    const b = next(api,a);
    b[0].text='  '+b[0].text.trim()+'\r\n';
    for (const time of [undefined,0,20,21]) {
      b[0].create_time=time;
      assert.equal((await read(a,b)).messages.length,6);
    }
    b[0].create_time=10;
    await assert.rejects(read(a,b),invalid);
    const missingEarlier = a.map(m=>m.id==='2'?{...m,create_time:undefined}:m);
    await assert.rejects(read(missingEarlier,b),invalid);
    for (const time of [undefined,0]) {
      const untimed = a.map(m=>({...m,create_time:time}));
      assert.equal((await read(untimed,b)).messages.length,6);
    }
    b[0].create_time=20;
    for (let i=0;i<4;i++) {
      const swapped = b.map((m,j)=>j===i?{...m,role:m.role==='user'?'assistant':'user'}:m);
      await assert.rejects(read(a,swapped),invalid);
      await assert.rejects(read(a,b.slice(0,i)),invalid);
    }
  }
});
