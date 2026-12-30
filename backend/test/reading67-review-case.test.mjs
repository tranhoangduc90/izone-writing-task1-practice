import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {deadline,openCase,actOnCase} from '../src/reading-listening67/web-review-case.mjs';
const at=Date.parse('2027-01-08T11:40:00+07:00');
test('Vietnam work clock preserves minutes across lunch, weekend and closing boundary',()=>{
  for(const [from,hours,until] of [
    ['2027-01-08T11:40',2,'2027-01-08T14:40'],
    ['2027-01-08T11:40',8,'2027-01-11T11:40'],
    ['2027-01-08T15:00',2,'2027-01-08T17:00'],
    ['2027-01-08T17:00',2,'2027-01-11T10:00'],
    ['2027-01-09T11:00',8,'2027-01-11T17:00'],
    ['2027-01-11T12:10',2,'2027-01-11T15:00']]){
    assert.equal(deadline(Date.parse(from+':00+07:00'),hours),Date.parse(until+':00+07:00'));
  }
});
const state={version:'v1',issues:[{code:'AI_CONTENT_REJECTED',field:'unit_audit',targetId:'E2'}],
  openUnits:{E2:['tree','water']},aiValue:{results:[{target_id:'E2',unit_audit:['tree','water','summer'].map(unit_id=>({unit_id,status:'present'}))}]}};
const actor={authorized:true,subject:'demo',attemptId:'submission',final:true};
const budget={slots:[]};
const act=(c,kind,options={},who=actor)=>actOnCase(c,state,budget,who,{id:randomUUID(),revision:c.revision,kind,...options},at+1);
test('claim, draft, transfer and stale or unauthorized decisions',()=>{
  const a=openCase(state,'submission','job',at,'AI_VALIDATION_NEEDS_REVIEW');
  assert.equal(a.status,'waiting');
  assert.throws(()=>act(a,'claim',{}, {...actor,authorized:false}),/REVIEW_DENIED/);
  const b=act(a,'claim').next;
  assert.throws(()=>act(b,'claim'),/CASE_TAKEN/);
  assert.throws(()=>act(b,'draft',{revision:a.revision}),/STALE_REVIEW/);
  const c=act(b,'draft',{draft:'partial'}).next;
  assert.equal(c.draft.owner,actor.subject);
  assert.throws(()=>act(c,'release',{}, {...actor,subject:'other'}),/REVIEW_DENIED/);
  const d=act(c,'release').next;
  assert.equal(d.draft,undefined);
  assert.equal(d.opened,a.opened);
  assert.equal(d.updateBy,a.updateBy);
  assert.throws(()=>act(d,'claim',{id:b.history.at(-1).id}),/CHECK_RECEIPT/);
  assert.throws(()=>act(b,'final',{reason:'sufficient words',evidence:'cây'}),/REVIEW_LIMIT/);
});

test('strict case identity, transfer, action ownership and exact final limit',()=>{
 const s=openCase(state,'submission','job',at,'AI_VALIDATION_NEEDS_REVIEW');
 const b=act(s,'claim').next;
 const fields={reason:'Cần bổ sung mức độ.',evidence:'Cây',patches:[{id:'E2',field:'unit_audit',value:[
   {unit_id:'tree',status:'absent',student_span:null},{unit_id:'water',status:'absent',student_span:null}]}]};
 const before=structuredClone(state);
 const call=(slots,kind='final',update={},current=b,who=actor)=>actOnCase(current,state,{slots},who,
   {id:randomUUID(),kind,revision:current.revision,...fields,...update},at+1000);
 const check={part:'human'},regular={part:'normal'};
 for(const who of [null,{...actor,attemptId:'different'},{...actor,subject:''},{...actor,authorized:1},{...actor,authorized:false}]){
   assert.throws(()=>act(s,'claim',{},who),/REVIEW_DENIED/);
 }
 for(const c of [{...b,holder:null},{...b,status:'waiting'},{...b,status:'checking'}])assert.throws(()=>call([],'draft',{},c),/REVIEW_DENIED/);
 for(const c of [{...s,holder:actor.subject},{...s,status:'technical'}])assert.throws(()=>act(c,'claim'),/CASE_TAKEN/);
 assert.throws(()=>act({...s,source:'wrong'},'claim'),/STALE_REVIEW/);
 for(const slots of [[],[check],[check,regular],[check,check,check],[regular,regular]])
   assert.throws(()=>call(slots),/REVIEW_LIMIT/);
 assert.throws(()=>call([check,check],'submit'),/REVIEW_LIMIT/);
 assert.throws(()=>call([check,check],'final',{},b,{...actor,final:1}),/REVIEW_LIMIT/);
 assert.throws(()=>call([check,check],'final',{},b,{...actor,final:false}),/REVIEW_LIMIT/);
 for(const evidence of [null,7,{},'a',' x ','x'.repeat(1201)]) {
  assert.throws(()=>call([],'submit',{evidence}),{code:'REVIEW_REASON'});
 }
 for(const evidence of ['ab','x'.repeat(1200)]){
  assert.equal(call([],'submit',{evidence}).next.history.at(-1).evidence,evidence);
 }
 const out=call([regular,check,check]);
 assert.equal(out.candidate.humanFinal.subject,actor.subject);
 assert.equal(out.next.status,'checking');
 assert.equal(out.candidate.aiValue.results[0].unit_audit[2].status,'present');
 assert.deepEqual(state,before);
 const first=call([regular],'submit');
 assert(!first.candidate.humanFinal);
 assert.equal(call([check],'submit').next.status,'checking');
 assert.throws(()=>call([{part:'human',revisionHash:first.candidate.humanRevision}],'submit'),/NO_NEW_EVIDENCE/);
 assert.throws(()=>call([],'submit',{patches:[{...fields.patches[0],value:state.aiValue.results[0].unit_audit.slice(0,2)}]}),/NO_NEW_EVIDENCE/);
 assert.throws(()=>call([],'submit',{patches:[{...fields.patches[0],value:state.aiValue.results[0].unit_audit.slice(1)}]}),/LOCKED_UNIT/);
 assert.throws(()=>call([],'submit',{patches:[{...fields.patches[0],value:state.aiValue.results[0].unit_audit}]}),/UNIT_SCOPE/);
 assert.throws(()=>call([],'submit',{patches:[{...fields.patches[0],id:'U'}]}),/LOCKED_FIELD/);
 const missing=call([],'missing',{draft:'kept'});
 assert.equal(missing.next.reason,'MISSING_EVIDENCE');
 assert.equal(missing.next.draft.data,'kept');
 assert.equal(missing.next.updateBy,s.updateBy);
 assert.throws(()=>call([],'missing',{reason:'short'}),/REVIEW_REASON/);
});
