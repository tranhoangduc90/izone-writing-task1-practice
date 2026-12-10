import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {analyzeReadingStop,verifyReadingPractice} from '../src/reading-listening67/web-share-practice.js';
import {readSpeakingShare} from '../src/reading-listening67/vendor/speaking-share-reader.js';

test('Reading Share reads an Octane transcript with a pending empty final assistant frame', async t => {
 const share = 'https://chatgpt.com/share/11111111-1111-4111-8111-111111111111';
 const question = 'Nén câu này.';
 const feedback = 'Hãy giữ đúng ý chính.';
 const rows = [
  {frame: {id: '1', role: 'user', text: question}},
  {frame: {id: '2', role: 'assistant'}, source: {markdown: '', dil: {fallbackMarkdown: feedback}}},
  {frame: {id: '3', role: 'user', text: 'Tôi thử lại.'}},
 ];
 const pending = {frame: {id: '4', role: 'assistant'}, source: {markdown: '', dil: {kind: 'dil', status: 'pending', fallbackMarkdown: ''}}};
 let activeRows = [...rows, pending];
 const direct = t.mock.method(https, 'get', (url, options, callback) => {
  const html = `<!doctype html><script id="octane-conversation-transcript">${JSON.stringify({rows: activeRows})}</script>`;
  const response = Readable.from([Buffer.from(html)]);
  Object.assign(response, {statusCode: 200, headers: {}});
  callback(response);
  return new EventEmitter();
 });
 const fallback = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
 const read = await readSpeakingShare(share);
 assert.equal(read.source, 'direct');
 assert.deepEqual(read.messages.map(({id, text}) => [id, text]), [['1', question], ['2', feedback], ['3', 'Tôi thử lại.']]);
 assert.equal(direct.mock.callCount(), 1);
 assert.equal(fallback.mock.callCount(), 0);

 const file = {kind: 'file', name: 'huong-dan', key: 'test-file'};
 const attachmentOnly = {frame: {...rows[0].frame, text: '', fileAttachments: [file]}};
 activeRows = [attachmentOnly, ...rows.slice(1)];
 await assert.rejects(() => readSpeakingShare(share), {
  shareReadReason: 'OCTANE_MESSAGE_INVALID',
  shareReadDetail: 'FIRST_USER_ATTACHMENT_ONLY',
 });
 activeRows = [rows[0], rows[1], {...attachmentOnly, frame: {...attachmentOnly.frame, id: '3'}}];
 await assert.rejects(() => readSpeakingShare(share), error =>
  error.shareReadReason === 'OCTANE_MESSAGE_INVALID' && error.shareReadDetail === undefined);
 activeRows = [{frame: {...rows[0].frame, fileAttachments: [file]}}, ...rows.slice(1)];
 assert.equal((await readSpeakingShare(share)).messages[0].text, question);

 for (const invalidRows of [
  [{frame: {...rows[0].frame, text: '', fileAttachments: []}}, ...rows.slice(1)],
  [...rows, {...pending, source: {markdown: '', dil: {...pending.source.dil, status: 'complete'}}}],
  [...rows.slice(0, 2), pending, rows[2]],
  [...rows, {...pending, frame: {role: 'assistant'}}],
  [...rows, {...pending, frame: {...pending.frame, id: '2'}}],
  [rows[0], pending],
 ]) {
  activeRows = invalidRows;
  await assert.rejects(() => readSpeakingShare(share), {shareReadReason: 'OCTANE_MESSAGE_INVALID'});
 }
});

// Existing stopping-rule tests only supplied plain JSON. Real providers may wrap JSON
// in Markdown; this must neither quarantine an unfinished practice nor bypass evidence.
const practice=[
 {role:'assistant',text:'[Level 2 – Band 6.0]\nMany students take the bus to school.\nNén câu này bằng tiếng Việt.'},
 {role:'user',text:'Học sinh.'},
 {role:'assistant',text:'Chưa đạt. Em thử nén lại câu trên.'},
 {role:'user',text:'Xe buýt.'},
 {role:'assistant',text:'Chưa đạt. Em thử lại một lần nữa.'},
 {role:'user',text:'Đi học.'},
 {role:'assistant',text:'Chưa đạt. Em vẫn thiếu ý về phương tiện.'},
];
const stopText='Hôm nay chúng ta tạm nghỉ để tránh quá tải.';
const messages=[...practice,{role:'assistant',text:stopText}];
const target='Reading nén cấp 1';
const events=[
 {questionId:'t1',answerId:'t2',assessmentId:'t3',level:2,outcome:'incorrect'},
 {questionId:'t3',answerId:'t4',assessmentId:'t5',level:2,outcome:'incorrect'},
 {questionId:'t5',answerId:'t6',assessmentId:'t7',level:2,outcome:'incorrect'},
];
const value={stopped:true,matched:true,confidence:.99,reason:'mercy_rule',candidateId:'m7',events};
const call=raw=>async()=>new Response(JSON.stringify({candidates:[{content:{parts:[{thought:true,text:'ignore this'},{text:raw}]}}]}));
for(const fenced of [false,true]){
 const encode=v=>fenced?'\n```json\n'+JSON.stringify(v)+'\n```\n':JSON.stringify(v);
 test(`Reading Share ${fenced?'fenced':'plain'} JSON: unfinished remains rejected and valid stop retains evidence`,async()=>{
  const stop=(m,t)=>analyzeReadingStop(m,t,call(encode({stopped:false,context:'sufficient'})));
  const result=await verifyReadingPractice({messages},target,async()=>({completed:false,confidence:.99}),stop);
  assert.equal(result.status,'rejected');assert.equal(result.evidence,null);
  assert.match(result.message,/tiếp tục luyện/);
  const accepted=await analyzeReadingStop(messages,target,call(encode(value)));
  assert.equal(accepted.quote,stopText);assert.equal(accepted.reason,'mercy_rule');
  assert.equal(accepted.events.length,3);
  for(const invalid of [{...value,candidateId:'m99'},{...value,matched:false},{...value,confidence:.2}]){
   await assert.rejects(()=>analyzeReadingStop(messages,target,call(encode(invalid))),{code:'SHARE_EVIDENCE_INVALID'});
  }
 });
}
test('Reading Share malformed or empty JSON is an explicit analysis failure, never accepted',async()=>{
 for(const raw of ['', '```json\n{"stopped":', 'null', '[]']){
  await assert.rejects(()=>analyzeReadingStop(messages,target,call(raw)),{code:'SHARE_RESULT_INVALID'});
 }
});

test('Reading Share selects the exact paragraph when one message has two stopping candidates',async()=>{
 const final='**Hôm nay dừng buổi** để tránh quá\ttải.';
 const chat=[...practice,{role:'assistant',text:'Có thể tạm nghỉ giữa hai câu.\r\n\r\n'+final}];
 const checked=await analyzeReadingStop(chat,target,async(url,options)=>{
  const {prompt}=JSON.parse(options.body);
  const candidates=JSON.parse(prompt.match(/<CANDIDATES>([\s\S]*?)<\/CANDIDATES>/u)[1]);
  assert.deepEqual(candidates.map(candidate=>candidate.id),['m7.p1','m7.p2']);
  return call(JSON.stringify({...value,candidateId:'m7.p2'}))(url,options);
 });
 assert.equal(checked.quote,final);
 assert.equal(checked.message,8);
 await assert.rejects(()=>analyzeReadingStop(chat,target,call(JSON.stringify(value))),{code:'SHARE_EVIDENCE_INVALID'});
});
