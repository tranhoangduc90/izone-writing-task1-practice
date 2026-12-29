import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lessonStep as step,heard,matches,supportKey} from './support67.js';
const item={prompt:'Letter?',answer:'A',hints:['first','detail'],why:'because'};
const p={id:'R16',code:'abc',version:'v1',items:[item,item,item],split:1};
test('grades and listening coverage',()=>{
 for(const v of ['b+a','A, B','a b'])assert(matches(v,'A + B'));
 for(const v of ['A','A+A','B C','A B C'])assert(!matches(v,'A + B'));
 assert(matches('Not given','NG'));
 assert(heard([[0,2],[2.014,3]],3.024));assert(!heard([[0,2],[2.016,3]],3));assert(!heard([[2,3]],3));assert(!heard([[0,2.974]],3));assert(heard([[0,2.975]],3));assert(!heard([[0,3]],NaN));
});
test('closed and empty scopes do not collide',()=>{
 assert.throws(()=>supportKey([null],p));assert.notEqual(supportKey(['a','bc'],p),supportKey(['ab','c'],p));
});
test('intro no clock, deadline, revision',()=>{
 const first=step(p,null,{action:'inspect'},0);
 assert.equal(first.state.started,null);
 let {state}=step(p,first.state,{action:'start',rev:0},100);
 assert.throws(()=>step(p,state,{action:'check',rev:0,value:'A'},200));
 for(const delay of [899999,900000,900001])assert.equal(step(p,state,{action:'inspect'},100+delay).state.stage,delay<900000?'task':'expired');
});
test('reading shows the explanation after three tries, second round requires all items',()=>{
 let s;function run(action,value,values){let r=step(p,s,{action,value,values,rev:s?.rev||0},100);s=r.state;return r.result}
 run('start');assert.equal(run('check','x').hint,'first');assert.equal(run('check','x').hint,'detail');
 const seen=run('check','x');assert.equal(seen.feedback.answer,'A');assert.equal(seen.feedback.ok,false);
 assert.equal(seen.first,0);assert.throws(()=>run('check','A'));run('next');
 assert.throws(()=>run('check',null,['A']));assert.throws(()=>run('check',null,['A','']));
 assert(!run('check',null,['X','A']).feedback);assert.equal(run('check','x').hint,'detail');assert.equal(run('check','x').feedback.answer,'A');
 assert(run('next').pending);assert(run('check').feedback.ok);assert.equal(run('next').stage,'done');
});
test('must listen then transcribe',()=>{
 const t={...p,id:'L8'};
 let s=step(t,null,{action:'start',rev:0},10).state;
 assert.throws(()=>step(t,s,{action:'check',value:'A',rev:s.rev},10));
 s=step(t,s,{action:'listen',ranges:[[0,1]],rev:s.rev},20,{0:{seconds:1}}).state;
 assert.throws(()=>step(t,s,{action:'check',value:'A',rev:s.rev},20));
 s=step(t,s,{action:'reveal',typed:'',rev:s.rev},20).state;
 for(let i=1;i<=4;i++){
  const trial=step(t,s,{action:'check',value:'X',rev:s.rev},30+i);
  assert.equal(trial.result.feedback,undefined);assert.equal(trial.result.tries,i);s=trial.state;
 }
 assert(step(t,s,{action:'check',value:'a',rev:s.rev},20).result.feedback.ok);
});

test('map draft, one result per answer, timed transition',()=>{
 const map={...p,id:'L19',map:'<svg/>',items:Array(8).fill(item),split:6};
 let a=step(map,null,{action:'start',rev:0},0).state;
 let b=step(map,a,{action:'draft',rev:1,fields:['A','','','','','E']},9);
 assert.equal(b.result.fields[5],'E');
 assert.throws(()=>step(map,b.state,{action:'draft',rev:2,fields:['A']},10));
 for(const now of [239999,240000,240001]){
  const {result}=step(map,b.state,{action:'inspect'},now);
  assert.equal(result.index,now<240000?0:6);
  assert.equal(result.first,0);
  if(now>=240000){assert.equal(result.clip,'passage');assert.equal(result.heard,false);assert.equal(result.fields,undefined)}
 }
});
test('the first six Map answers survive the four-minute boundary independently of reading feedback',()=>{
 const map={...p,id:'L23',map:'<svg/>',items:Array(8).fill(item),split:6};
 const first=step(map,null,{action:'start',rev:0},0).state;
 const seen=step(map,first,{action:'listen',ranges:[[0,2]],rev:1},20,{map:{seconds:2}}).state;
 const check=values=>step(map,seen,{action:'check',values,rev:2},22);
 for(const v of ['J','AA','',1,null])assert.throws(()=>check(['A','B','A','A','A',v]));
 const scored=check(['a',' A ','B','C','A','A']);
 assert.equal(scored.result.mapFirst,undefined);assert.equal(scored.result.feedback.ok,true);
 const timeout=step(map,scored.state,{action:'inspect'},240000);
 assert.equal(timeout.result.mapFirst,4);assert.equal(timeout.result.heard,false);
 assert.equal(timeout.result.round,2);assert.equal(timeout.result.map,null);
 assert.equal(step(map,timeout.state,{action:'inspect'},900000).result.mapFirst,4);
});
test('invalid listen and malformed pairs',()=>{
 for(const r of [null,[],[[0]],[[0,0]],[[0,-1]],[[0,NaN]],[[NaN,3]],[[0,3.026]],[[0,1],[1.016,3]],[[-1,3]],Array(201).fill([0,3])])assert.equal(heard(r,3),false);
 for(const d of [0,-1,Infinity])assert.equal(heard([[0,1]],d),false);
 assert(heard([[0,3.025]],3));assert(heard([[0,1],[1.015,3]],3));
 assert(!matches(null,'A'));assert(!matches('A'+' '.repeat(150),'A'));
 assert(matches('A'+' '.repeat(149),'A'));assert(!matches('A','B'));assert(!matches('b+c','B + D'));
});
test('check complete audio intervals and both sides of answer pairs',()=>{
 assert(matches('   B & A   ','A + B'));
 assert(!matches('A+B+C','A+B+C'));
 for(const d of [null,0,-.001,'1'])assert.equal(heard([[0,d||.01]],d),false);
 assert(!heard([[0,.01]],-.001));
 assert(!heard([[0,.01]],'0.01'));
 assert(!heard([],.01));
 assert(heard(Array(200).fill([0,1]),1));
 for(const bad of [null,{},'01',[0,1,2],[0,0],[.01,.01]]){
   assert.equal(heard([bad,[0,1]],1),false);
 }
});
test('require a stable nonempty versioned scope',()=>{
 for(const bad of [{},'abc',[],['a',null],['a',' '],['a',false]])assert.throws(()=>supportKey(bad,p),{code:'RELOAD_SUPPORT'});
 const hash=createHash('sha256').update(JSON.stringify(['one',1,p.code,p.version,'k67-dec26-r1'])).digest('hex');
 assert.equal(supportKey(['one',1],p),hash);
});
import {createHash} from 'node:crypto';
test('record the first answer exactly once and reject out-of-order navigation',()=>{
 for(const first of [true,false]){
  const a=step(p,null,{action:'start',rev:0},0).state;
  const b=step(p,a,{action:'check',value:first?'A':'B',rev:1},1);
  const r=first?b:step(p,b.state,{action:'check',value:'A',rev:2},2);
  assert.equal(r.result.first,Number(first));
  assert.equal(r.state.log[0].first,first);
  assert.throws(()=>step(p,r.state,{action:'other',rev:r.state.rev},3),{code:'RELOAD_SUPPORT'});
 }
 const map={...p,id:'L19',map:'svg',split:2};
 const a=step(map,null,{action:'start',rev:0},0).state;
 const b=step(map,a,{action:'listen',rev:1,ranges:[[0,1]]},1,{map:{seconds:1}}).state;
 const c=step(map,b,{action:'check',rev:2,values:['B','C']},2);
 assert.equal(c.result.feedback.ok,false);assert.equal(c.state.log[0].first,false);
 const d=step(map,c.state,{action:'next',rev:3},3).state;
 const e=step(map,d,{action:'check',rev:4},4).state;
 const f=step(map,e,{action:'next',rev:5},5).state;
 let g=step(map,f,{action:'listen',rev:6,ranges:[[0,1]]},6,{passage:{seconds:1}}).state;
 for(let i=1;i<=3;i++){
   const next=step(map,g,{action:'check',rev:g.rev,value:'B'},6+i);
   assert.equal(Boolean(next.result.feedback),i===3);g=next.state;
 }
});
test('next cannot skip an unanswered question',()=>{
 const a=step(p,null,{action:'start',rev:0},0).state;
 assert.throws(()=>step(p,a,{action:'next',rev:1},1),{code:'RELOAD_SUPPORT'});
});
