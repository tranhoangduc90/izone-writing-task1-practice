import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preview,continueGroup,receive} from '../isolated/supplement.mjs';
const opening='Hướng dẫn học viên luyện theo đề được giao và chờ câu trả lời. '.repeat(4);
const link=n=>'https://chatgpt.com/share/00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const item=(...n)=>({assignment:'A',links:n.map(link)});
const batch=(...groups)=>({version:2,groups});
function fixture(){
 const inputs=new Map(),queue=new Map();
 const put=(n,text)=>inputs.set(link(n),{messages:[text,'Hãy đưa ra ví dụ minh họa.','Một ví dụ mới','Giải thích vì sao em chọn ví dụ này.'].map((text,i)=>({text,id:String(i+1),role:i%2?'assistant':'user'}))});
 for(let i=1;i<=11;i++)put(i,opening);
 const ctx={classCode:'IC2314',studentId:'1',name:'An',assignments:new Map([['A',{opening,version:'v1'}]]),
 read:async url=>inputs.get(url),enqueueOnce:async record=>{if(!queue.has(record.key))queue.set(record.key,record);return {key:record.key}}};
 return {ctx,queue,put};
}
test('one resumed exercise and a separate one create exactly two jobs after retry',async()=>{
 const {ctx,queue,put}=fixture();
 put(2,(await continueGroup(item(1),ctx)).message);
 const b=batch(item(1,2),item(3));
 const real=ctx.enqueueOnce;
 ctx.enqueueOnce=async r=>{const receipt=await real(r);if(r.links.length===2)throw Error();return receipt};
 assert.deepEqual(await receive(b,ctx),{title:'2 bài · 3 link',results:['unknown','received']});
 ctx.enqueueOnce=real;
 assert.deepEqual((await receive(b,ctx)).results,['received','received']);
 assert.deepEqual([...queue.values()].map(x=>[x.links.length,x.messages.length]),[[2,6],[1,4]]);
 assert.deepEqual((await receive(batch(item(2,1),item(3)),ctx)).results,['review','received']);
 assert.deepEqual((await receive(b,{...ctx,studentId:'2'})).results,['review','received']);
 assert.equal(queue.size,3);
});
test('separate submissions stay separate, even with identical display names',async()=>{
 const {ctx,queue}=fixture();
 for(const n of [3,10,11]){
  const b=batch(...Array.from({length:n},(_,i)=>item(i+1)));
  if(n>10)assert.throws(()=>preview(b,ctx));
  else assert.equal((await receive(b,ctx)).results.filter(x=>x==='received').length,n);
 }
 assert.equal(queue.size,10);
 assert.throws(()=>preview(batch(item(1),item(1)),ctx));
 assert.throws(()=>preview(batch(item(1)),{...ctx,studentId:''}));
 assert.throws(()=>preview({records:[]},ctx));
});
