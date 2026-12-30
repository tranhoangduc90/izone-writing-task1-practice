import test from 'node:test';
import assert from 'node:assert/strict';
import {recordUnitReview} from '../src/reading-listening67/web-unit-cycle.mjs';
const reject=[{targetId:'E2',field:'unit_audit',code:'AI_CONTENT_REJECTED'}];
function observe(state,call,status,span=null,issues=reject) {
 const units=['a','b'].map(unit_id=>({unit_id,status,student_span:span}));
 units.push({unit_id:'c',status:'present',student_span:'mùa hè'});
 return recordUnitReview(state,[{target_id:'E2',unit_audit:call==='2'?units.reverse():units}],issues,call);
}
test('E2 restart, invalid status ignored, unchanged third unit excluded',()=>{
 const state={version:'v'};
 assert.deepEqual(observe(state,'1','absent'),[]);
 assert.deepEqual(observe(state,'2','present','cây và nước'),[]);
 assert.deepEqual(observe(state,'3','partial'),[]);
 const saved=JSON.parse(JSON.stringify(state));
 const signals=observe(saved,'4','absent');
 assert.deepEqual(signals.map(s=>s.unitId),['a','b']);
 assert.deepEqual(observe(saved,'4','absent'),[]);
 assert.deepEqual(signals[0].alternatives.map(u=>u.status),['present','absent']);
});
test('new evidence, negation, position, version and resolved review break recurrence',()=>{
 for(const [before,after] of [['có','không có'],['x > y','x < y'],[{start:1,end:4},{start:2,end:5}]]){
  const state={version:'v'};
  observe(state,'1','present',before);observe(state,'2','absent');
  assert.deepEqual(observe(state,'3','present',after),[]);
 }
 for(const mode of ['version','resolved']){
  const state={version:'v'};
  observe(state,'1','absent');observe(state,'2','present','cây');
  if(mode==='version')state.version='w';else observe(state,'x','present','cây',[]);
  assert.deepEqual(observe(state,'3','absent'),[]);
 }
});
test('same named unit and criterion rejected by two different checks, no evidence change',()=>{
 const state={version:'v',roundPolicy:{repeatCriterion:true}};
 const issue=(...reasons)=>[{...reject[0],reasons}];
 const first=issue('[a|detail] Còn thiếu chi tiết về cây.');
 assert.deepEqual(observe(state,'1','absent',null,first),[]);
 assert.deepEqual(observe(state,'1','absent',null,first),[]);
 const changed=issue('[a|detail] Cần nêu rõ loại cây bản địa.');
 const second=observe(JSON.parse(JSON.stringify(state)),'2','absent',null,changed);
 assert.deepEqual(second.map(x=>[x.unitId,x.reason]),[['a','repeated_rejection']]);
 assert.deepEqual(observe(state,'3','absent',null,issue('[a|meaning] Sai nghĩa của ý này.')),[]);
 assert.deepEqual(observe(state,'4','present','cây',issue('[a|meaning] Sai nghĩa của ý này.')),[]);
});
test('narrowing unresolved criteria must allow another independent review',()=>{
 const state={version:'v',roundPolicy:{repeatCriterion:true}};
 const reasons=['[a|meaning] Nhầm ý về loại cây bản địa.','[a|detail] Thiếu chi tiết về cây.'];
 observe(state,'1','absent',null,[{...reject[0],reasons}]);
 assert.deepEqual(observe(state,'2','absent',null,[{...reject[0],reasons:reasons.slice(1)}]),[]);
});

test('adding a new criterion is not a second identical rejection',()=>{
 const state={version:'v',roundPolicy:{repeatCriterion:true}};
 const reasons=['[a|detail] Thiếu chi tiết về cây.','[a|meaning] Nhầm ý về loại cây bản địa.'];
 observe(state,'1','absent',null,[{...reject[0],reasons:reasons.slice(0,1)}]);
 assert.deepEqual(observe(state,'2','absent',null,[{...reject[0],reasons}]),[]);
});
test('spaces separate words and ordered evidence keeps boundaries',()=>{
 for(const [a,b] of [['ab cd','abcd'],[['a','b'],['b','a']]]){
  const state={version:'v'};
  observe(state,'1','present',a);
  observe(state,'2','absent');
  assert.deepEqual(observe(state,'3','present',b),[]);
 }
 const legacy={version:'v',roundPolicy:{repeatCriterion:true}};
 observe(legacy,'1','absent');
 for(const entry of Object.values(legacy.unitReview))delete entry.samples[0].criteria;
 assert.deepEqual(observe(legacy,'2','absent'),[]);
 assert.deepEqual(recordUnitReview(legacy,[{target_id:'E2'}],reject,'3'),[]);
});
