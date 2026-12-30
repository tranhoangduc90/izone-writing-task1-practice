import assert from 'node:assert/strict';
import {reviewerEvidence} from '../src/reading-listening67/web-review-evidence.mjs';
const state={version:'index',sourceDigest:'d'};
const prepared={operationId:'op',rawSourceDigest:'d',rawAnswers:{A:'Đất giữ nước. Đất hấp thụ nước.',B:'Đất giữ nước.'}};
const grader={sourceValidationVersion:'index'};
const c=reviewerEvidence(state,prepared,grader);
const edit=student_span=>({kind:'submit',patches:[{id:'A',field:'unit_audit',value:[{student_span}]}]});
const encoded=c.action(edit('Đất giữ nước.')).patches[0].value[0];
assert.equal(c.show('A',encoded).student_span,'Đất giữ nước.');
assert.throws(()=>c.show('B',encoded),/REVIEW_QUOTE/);
for(const quote of ['Đất','nước','Đất giữ','t giữ nước','Cây','']) {
 if(quote==='Đất giữ')assert.equal(c.show('A',c.action(edit(quote)).patches[0].value[0]).student_span,quote);
 else assert.throws(()=>c.action(edit(quote)),/REVIEW_QUOTE/);
}
assert.equal(c.action(edit(null)).patches[0].value[0].student_span,null);
assert.throws(()=>reviewerEvidence({...state,sourceDigest:'e'},prepared,grader).action(edit('Đất giữ')),/REVIEW_QUOTE/);
assert.deepEqual(reviewerEvidence(state,prepared,{}).action(edit('nước')),edit('nước'));
