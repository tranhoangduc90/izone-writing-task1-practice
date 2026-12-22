import test from 'node:test';
import assert from 'node:assert/strict';
import {readingStudentView} from '../src/reading-listening67/reading-student-view.mjs';
const c='l4.paragraph.c.level_1';
function create(k=c,units=Array(5).fill('present'),status='correct',opts={}){
 const headings=k.startsWith('L3.');
 const scope={code:headings?'67-reading-the-desolenator':'67-reading-green-roofs'};
 const vote={signature:'match',units,result:{status},evidence:'confidential'};
 const item={status,modelAnswer:'SAMPLE',reason:'RAW'};
 const row={attemptId:'now',runNo:1,graderHash:'h',status:'done',snapshot:{answers:{[k]:'test'}},
   createdAt:new Date(),result:{pins:{workflowVersion:'r11.2'},feedback:{[k]:item}}};
 const cells={[k]:{phase:'final',result:{status},votes:[vote,vote]}};
 const store={attempt:async()=>row,feedbackCells:async()=>cells,previousStatuses:async()=>new Map(),...opts};
 const check=async()=>(await readingStudentView(store,headings).attempt(scope,'now')).result.feedback[k];
 return {row,cells,store,check,scope};
}
const missing=i=>Array.from({length:5},(_,n)=>n===i?'absent':'present');
test('C1 đã có ý giữ nước, chỉ thiếu quan hệ giữa độ sâu đất và đa dạng cây',async()=>{
 const f=await create(c,missing(4),'partial').check();
 assert.match(f.coaching.ask,/đất.*cây/iu);
 assert.doesNotMatch(f.coaching.ask,/giữ nước/i);
 assert.match(f.coaching.good,/trữ nước/);
});
for(const headings of [false,true])for(const p of headings?'CDEFG':'ABCDE')for(const level of [1,2]){
 const id=headings?'L3.L'+level+'.'+p:'l4.paragraph.'+p.toLowerCase()+'.level_'+level;
 test(id+' từng ý, đồng thuận, đảo nghĩa, không lộ mẫu',async()=>{
  const found=new Set();
  for(let i=0;i<5;i++){
   const f=await create(id,missing(i),'partial').check();
   assert.equal(f.status,'partial');assert.ok(f.coaching.good);
   assert.match(f.coaching.issue,/thiếu/);
   found.add(f.coaching.issue);
   assert.ok(f.coaching.read.startsWith('Đoạn '+p+', tìm “'));assert.ok(f.coaching.ask.includes('?'));
   assert.doesNotMatch(JSON.stringify(f),/SAMPLE|confidential|RAW|undefined|votes/);
   const bad=missing(i);bad[i]='contradicted';
   const g=await create(id,bad,'incorrect').check();
   assert.match(g.coaching.issue,/trái/);
  }
  assert.equal(found.size,5);
  const right=await create(id).check();assert.deepEqual(Object.keys(right.coaching),['good']);
  const wrong=await create(id,Array(5).fill('absent'),'incorrect').check();
  assert.equal(wrong.coaching.good,undefined);assert.match(wrong.coaching.issue,/trọng tâm/);
 });
}
test('Thiếu đồng thuận, chờ kiểm và dữ liệu cũ không tạo nhận xét mới',async()=>{
 const {row,cells,check,store}=create(c,missing(2),'partial');
 cells[c].votes.pop();assert.equal((await check()).coaching,undefined);
 cells[c].votes.push(cells[c].votes[0]);row.result.pins.workflowVersion='older';
 assert.equal((await check()).coaching,undefined);
 const current=row.result.feedback;row.status='processing';row.result=null;
 store.readPartial=async()=>({confirmed:current,cells,ids:[c,'L3.L1.C']});
 assert.ok((await check()).coaching.issue);assert.equal((await check()).modelAnswer,undefined);
});
test('Giữ quyền mẫu theo store và nhắc tự đối chiếu khi vẫn đạt 85',async()=>{
 const a=create(c,missing(4),'partial');
 assert.equal((await a.check()).modelAnswer,undefined);
 a.store.previousStatuses=async()=>new Map([[c,'incorrect']]);
 assert.equal((await a.check()).modelAnswer,'SAMPLE');
 const u=missing(0);u[0]='contradicted';
 const f=await create(c,u,'correct').check();assert.equal(f.status,'correct');assert.match(f.coaching.good,/trái/);
});
test('Gợi ý của ô dùng lại chỉ dựa vào câu trả lời trùng, cùng bài, cùng lượt làm và bộ chấm',async()=>{
 const {row,cells,store,check,scope}=create(c,missing(2),'partial');
 const older=structuredClone(row);older.attemptId='older';
 store.learnerHistory=async()=>[{attemptId:'future'},row,older];
 store.attempt=async(s,id)=>{assert.equal(s,scope);assert.notEqual(id,'future');return id==='now'?row:older};
 store.feedbackCells=async(s,id)=>{assert.equal(s,scope);return id==='older'?cells:{}};
 assert.ok((await check()).coaching);
 older.graderHash='different';assert.equal((await check()).coaching,undefined);
 older.graderHash=row.graderHash;older.snapshot.answers[c]='edited';assert.equal((await check()).coaching,undefined);
 older.snapshot.answers[c]='test';older.runNo=2;assert.equal((await check()).coaching,undefined);
});
test('Không gắn gợi ý nén cho đáp án chọn hoặc tiêu đề',async()=>{
 for(const k of ['l4.mcq.q10.answer','L3.H.C'])assert.equal((await create(k).check()).coaching,undefined);
});