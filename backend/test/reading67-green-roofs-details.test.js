import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readingStudentView} from '../src/reading-listening67/reading-student-view.mjs';
import {releasedDetails} from '../src/reading-listening67/green-roofs-details.mjs';

const scope = {code:'67-reading-green-roofs',version:'green-roofs-nen-2-cap-20261029-v1'};
const path = process.env.READING67_GREEN_ROOFS_DETAILS_FILE;
const data = path && JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const letters = data ? [data.C[1],data.C[5],data.E[1],data.E[5]].map(s=>s[0]) : [...'ABCD'];
const feedback = Object.fromEntries(letters.map((modelAnswer,i)=>['l4.mcq.q'+(10+i)+'.answer',{status:'incorrect',modelAnswer,reason:'test'}]));
const row = {attemptId:'now',createdAt:new Date(),snapshot:{answers:{}},status:'done',result:{feedback},runNo:1};
const view = (patch={},context={},headings=false,partial=null)=>readingStudentView({
  attempt:async()=>({...row,...patch}), previousStatuses:async()=>new Map(), readPartial:async()=>partial,
},headings).attempt({...scope,...context},'now');
const hidden = obj=>assert.ok(!JSON.stringify(obj).includes('choiceDetails'));

test('Do not add the lesson key to unrelated, unfinished or incompatible attempts',async()=>{
  for(const args of [[{status:'queued'}],[{status:'failed'}],[{contentVersion:'old'}],[{attemptId:'other'}],
    [{},{code:'other'}],[{},{version:'old'}],[{},{},true],[{result:{feedback:{}}}],
    [{result:{feedback:Object.fromEntries(Object.keys(feedback).map(k=>[k,{modelAnswer:'B',status:'incorrect'}]))}}]]) {
    hidden(await view(...args));
  }
  hidden(await view({status:'processing'},{},false,{confirmed:feedback,ids:Object.keys(feedback)}));
  const unauthorized = readingStudentView({attempt:async()=>{throw Error('denied')}},false);
  await assert.rejects(unauthorized.attempt(scope,'now'),/denied/);
  if (!path) hidden(await view());
});
test('Both student views preserve the private paragraphs and stored result',{skip:!path},async()=>{
  for (const response of [await view(),releasedDetails(scope,'now',row)]) {
    for (const [n,key] of [[10,'C'],[12,'E']]) {
      const actual=response.result.feedback['l4.mcq.q'+n+'.answer'].choiceDetails;
      assert.ok(JSON.stringify(actual)===JSON.stringify(data[key]));
      assert.equal(actual.length,n===10?20:22);
    }
    assert.equal(Object.values(response.result.feedback).filter(x=>x.choiceDetails).length,2);
  }
  hidden(row);
});
