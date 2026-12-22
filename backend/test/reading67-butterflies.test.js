import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyProgress, advance, publicPre, publicProgress, validateConclusions, keys,
} from '../src/reading-listening67/butterflies-progress.js';
import {selectRelease} from '../src/reading-listening67/butterflies-runtime.js';
import {
  contextualOracles, checkButterfliesAudit, parseButterfliesPolicy,
} from '../src/reading-listening67/butterflies-criteria.js';

// Synthetic exercises. Real policies, student responses and correct answers stay on the server.
const repeat = (n, f) => Array.from({length:n}, (_,i)=>f(i));
const exercise = () => ({
  labels:['TRUE','TRUE','TRUE'], conclusion:'TRUE', evidence:[['A2','A1'],['B2'],['A2']],
  hint:'Recheck the line', text:'Sample', explanation:'hidden sample', view:[0,1,2,3,['what','where','when']],
});
const pack = {
  contentVersion:'main-2',version:'pre-1',sampleNeeds:['what','where','when'],
  quiz:repeat(6,i=>({view:'choose',key:i%2,reason:'hidden quiz'})),
  mini:repeat(4,exercise), examples:repeat(3,exercise),anchor:{index:3,stop:'D2',missing:'Giờ chiếu'},
};
const record = () => ({
  a:['TRUE','TRUE','TRUE','TRUE','D2','Giờ chiếu'],
  ref:[{section:'A',evidence:['A1','A2']},{section:'B',evidence:['B2']},{section:'A',evidence:['A2']}],
});
const state = (i=0) => ({
  selections:repeat(4,record),samples:repeat(3,record),quick:{index:i,selected:i%2,correctCount:6},
  completed:[true,true,true,true],
});
const run = (p,action,index=0,input=state(index)) => advance(pack,p,{action,index,state:input});
const show = p => publicProgress({run_no:1,progress:p,revision:1,entered:false},pack);

test('Butterflies scopes canary and progress to the active lesson and account',()=>{
  const policy=selectRelease({rollout:'canary',courseIds:['42']});
  assert.ok(policy('42'));
  assert.ok(policy('classroom-33-111','42'));
  assert.ok(!policy('43',null));
  assert.ok(!selectRelease({rollout:'off'})('42'));
  assert.ok(selectRelease({rollout:'all'})('44'));
  assert.throws(()=>selectRelease({rollout:'canary'}));
  assert.throws(()=>selectRelease({rollout:'canary',courseIds:['*']}));
  const scope={ownerId:'a',courseId:'42',code:'sample'};
  for(const field of Object.keys(scope)) assert.notDeepEqual(keys(scope,pack), keys({...scope,[field]:'other'},pack));
  for(const field of ['version','contentVersion']) assert.notDeepEqual(keys(scope,pack), keys(scope,{...pack,[field]:'other'}));
});

test('Public Pre contains no keys or explanations before a successful server check',()=>{
  const p=emptyProgress();
  assert.doesNotMatch(JSON.stringify([publicPre(pack),show(p)]),/hidden|"key"|"labels"|"conclusion"/);
  const input=state();
  input.quick.selected=1;
  assert.ok(run(p,'quick',0,input));
  assert.equal(show(p).quiz,0);
  assert.deepEqual(p.state.completed,[false,false,false,false]);
  assert.equal(show(p).explanations.quiz[0],null);
  assert.equal(run(p,'quick',0),'');
  assert.equal(show(p).explanations.quiz[0],'hidden quiz');
  assert.equal(show(p).explanations.quiz[1],null);
});

test('Require all six quiz and four reading checks, independently of tutorial or client flags',()=>{
  for (const [quiz,mini] of [[5,4],[6,3],[6,4]]) {
    const p=emptyProgress();
    for(let i=0;i<quiz;i++) assert.equal(run(p,'quick',i),'');
    for(let i=0;i<mini;i++) assert.equal(run(p,'mini',i),'');
    assert.equal(show(p).examples,0);
    const forged=state();forged.selections[0].a[0]='FALSE';
    run(p,'save',0,forged);
    assert.equal(p.state.selections[0].a[0],'TRUE');
    if(quiz===6 && mini===4) assert.equal(run(p,'enter'),'');
    else assert.throws(()=>run(p,'enter'),e=>e.code==='BUTTERFLIES_PRE_REQUIRED');
  }
});

test('Mini accepts a line set in either order, rejects duplicates, gaps, extras, wrong section and missing search stop',()=>{
  for(const evidence of [['A1','A1'],['A1'],['A2','A1','A3'],['A1','B2']]){
    const input=state(),p=emptyProgress();
    input.selections[0].ref[0].evidence=evidence;
    assert.ok(run(p,'mini',0,input));
    assert.equal(show(p).mini,0);
  }
  for(const [index,value] of [[4,'C1'],[5,'']]) {
    const input=state(),p=emptyProgress();
    input.selections[3].a[index]=value;
    assert.ok(run(p,'mini',3,input));
    assert.equal(show(p).mini,0);
  }
  assert.equal(run(emptyProgress(),'mini',0),'');
});

test('Require a conclusion consistent with the three labels, never supply the answer',()=>{
  const content={questions:[{number:1,chunks:['x','y','z'].map(labelTarget=>({labelTarget})),targets:{conclusion:'end'}}]};
  const check=(x,y,end)=>validateConclusions(content,{x,y,z:'TRUE',end});
  for(const [x,y,d] of [['TRUE','TRUE','TRUE'],['FALSE','TRUE','FALSE'],['TRUE','NOT GIVEN','NOT GIVEN']]){
    assert.doesNotThrow(()=>check(x,y,d));
    assert.throws(()=>check(x,y,d==='TRUE'?'FALSE':'TRUE'),e=>e.code==='BUTTERFLIES_CONCLUSION_CONFLICT');
  }
  assert.throws(()=>check('FALSE','NOT GIVEN','FALSE'));
});

test('Audit isolates responses across jobs, rejects unsupported certainty and invented quotations',()=>{
  const t={kind:'evidence',id:'x.evidence',question:1,oracle:{reference_label:'FALSE',source_context:[{text:'The event starts in July.'}]}};
  const profile=answer=>contextualOracles([t],new Map([[t.id,{source_text_original:answer}]]))[t.id];
  assert.equal(profile('starts in July').passage_only,true);
  assert.equal(profile('They changed the date from June to July.').passage_only,undefined);
  assert.equal(t.oracle.passage_only,undefined);
  const issues=[];
  const audit=(answer,span,status='present')=>checkButterfliesAudit({
    target:{target_id:'x',student_response:answer},oracle:{reference_label:'NOT GIVEN'},
    raw:{unit_audit:[{unit_id:'meaning',status,student_span:span}],why_student_wrong:''},
    decision:{verdict:'correct'},add:(id,field,key)=>issues.push(key),required:[],
  });
  audit('Không có thông tin','Không có thông tin');
  audit('No reason was given','absent');
  audit('Reason','Reason','uncertain');
  assert.deepEqual(issues,['AI_UNSUPPORTED_CLAIM','AI_QUOTE_NOT_EXACT','AI_RECHECK_UNIT']);
  assert.throws(()=>parseButterfliesPolicy('{}'),/PIN_MISMATCH/);
});

test('Search stop and missing information get separate hints, including blanks and retries',()=>{
  const i=pack.anchor.index, p=emptyProgress();
  const attempt=(stop,missing)=>{
    const input=state();
    input.selections[i].a.splice(4,2,stop,missing);
    return run(p,'mini',i,input);
  };
  for (const [stop,missing] of [['C2','Giờ chiếu'],['','Giờ chiếu'],['D2','Lý do đổi giờ'],['D2',''],['C2','Lý do đổi giờ'],[null,null]]) {
    const hint=attempt(stop,missing);
    assert.equal(hint.includes('từ khóa'),stop!==pack.anchor.stop);
    assert.equal(hint.includes('kéo dài bao lâu'),missing!==pack.anchor.missing);
    assert.equal(hint.includes('đúng loại thông tin'),missing===pack.anchor.missing);
    assert.equal(hint.includes('đúng chốt chặn'),stop===pack.anchor.stop);
    assert.doesNotMatch(hint,/D2|Giờ chiếu|hidden sample/);
    assert.equal(show(p).mini,0);
    assert.equal(show(p).explanations.mini[i],null);
  }
  assert.equal(attempt(pack.anchor.stop,pack.anchor.missing),'');
  assert.equal(show(p).mini,1);
  assert.equal(show(p).explanations.mini[i],'hidden sample');
});

test('mini distinguishes evidence errors and confirms only verified parts',()=>{
  function retry(lines,label='TRUE'){
    const input=state(),p=emptyProgress();
    input.selections[0].ref[0].evidence=lines;
    input.selections[0].a[0]=label;
    const message=run(p,'mini',0,input);
    assert.equal(show(p).mini,0);
    assert.doesNotMatch(message,/A1|A2|hidden sample/);
    return message;
  }
  assert.match(retry(['A1']),/thêm/);
  for(const ids of [['A1','A2','A3'],['A3','A2','A1']]){
    assert.ok(suggestsRemovingExtra(retry(ids)), 'guide removal of irrelevant evidence');
  }
  assert.match(retry(['A1','A3']),/thay/i);
  assert.match(retry(['A3'],'FALSE'),/chọn lại.*nhãn/i);
  assert.match(retry(['A1','A2'],'FALSE'),/dẫn chứng.*đúng.*nhãn/i);
});

// A focused language check for this exercise, not a general semantic grader.
// Exclude the separate lesson hint so it cannot mask an incorrect instruction.
function suggestsRemovingExtra(message) {
  const hint=message.split(pack.mini[0].hint)[0].normalize('NFC').toLowerCase();
  return !/(đừng|không nên|không cần (?:phải )?(?:bỏ|loại|xóa)|giữ (?:nguyên|lại tất cả)|tìm thêm)/u.test(hint)
    && /(?:bỏ bớt|bỏ|loại bỏ|loại|xóa) (?:các )?câu (?:không cần thiết|thừa|không liên quan)/u.test(hint);
}

test('extra evidence guidance accepts paraphrases and rejects contradictory advice',()=>{
  for(const text of ['Em đã tìm đủ dẫn chứng. Hãy loại câu không liên quan.', 'Bỏ câu thừa.']){
    assert.ok(suggestsRemovingExtra(text));
  }
  for(const text of ['Đừng bỏ bớt câu nào.', 'Đừng bỏ bớt câu thừa.', 'Hãy tìm thêm. Recheck the line. Bỏ câu thừa.']){
    assert.equal(suggestsRemovingExtra(text),false);
  }
});

test('a learner can repair surplus evidence in either order on the same attempt',()=>{
  for(const fixed of [['A2','A1'],['A1','A2']]){
    const p=emptyProgress(),input=state();
    input.selections[0].ref[0].evidence=['A1','A2','A3'];
    assert.ok(suggestsRemovingExtra(run(p,'mini',0,input)));
    assert.equal(show(p).mini,0);
    assert.equal(show(p).explanations.mini[0],null);
    input.selections[0].ref[0].evidence=fixed;
    assert.equal(run(p,'mini',0,input),'');
    assert.equal(show(p).mini,1);
  }
});

test('Mini rejects correct lines in the wrong section and unrelated lines in the right section',()=>{
  for(const [section,evidence] of [['B',['A1','A2']],['A',['A1','A3']]]){
    const input=state(),p=emptyProgress();
    input.selections[0].ref[0]={section,evidence};
    assert.ok(run(p,'mini',0,input));
    assert.equal(show(p).mini,0);
  }
});

const checkConclusion=answers=>validateConclusions({
  questions:[{number:7,chunks:['x','y','z'].map(labelTarget=>({labelTarget})),targets:{conclusion:'end'}}]
},answers);

test('Incomplete answers defer the conflict check',()=>{
  for(const missing of ['end','x']){
    const answers={x:'TRUE',y:'FALSE',z:'TRUE',end:'TRUE'};
    delete answers[missing];
    assert.doesNotThrow(()=>checkConclusion(answers));
  }
});

test('Labels and conclusion tolerate case and surrounding whitespace independently',()=>{
  for(const value of [' false ','false',' FALSE ']){
    const answers={x:'FALSE',y:'TRUE',z:'TRUE',end:'FALSE'};
    assert.doesNotThrow(()=>checkConclusion({...answers,x:value}));
    assert.doesNotThrow(()=>checkConclusion({...answers,end:value}));
  }
});

test('Conflict identifies the question and distinguishes mixed labels from a wrong conclusion',()=>{
  for(const [y,kind] of [['TRUE','conclusion'],['NOT GIVEN','mixed']]){
    assert.throws(()=>checkConclusion({x:'FALSE',y,z:'TRUE',end:'TRUE'}),{
      code:'BUTTERFLIES_CONCLUSION_CONFLICT',status:422,details:{question:7,kind}
    });
  }
});
