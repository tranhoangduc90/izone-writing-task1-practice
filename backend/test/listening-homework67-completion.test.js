import test from 'node:test';
import assert from 'node:assert/strict';
import {hasAnswerContent} from '../src/listening-homework67/answer-content.js';
test('Horton Castle counts one S10 only when either part contains an answer',()=>{
 const values=['',' ','...','—','…','___','N/A','na','\u200b','.\r\n…','\u2060'];
 for(const a of values)for(const b of values){
  const raw='(a) '+a+'\n(b) '+b;
  assert.equal(hasAnswerContent(raw),false,JSON.stringify(raw));
 }
 for(const raw of ['(a) word\n(b) ...','(a) —\r\n(b) 1','(a) an\nexample\n(b) ','legacy answer','(a) ...\n(b) …\n(c) C'])assert.equal(hasAnswerContent(raw),true,raw);
 for(const raw of ['(a) …\r\n(b) —','Lựa chọn: \n\nDẫn chứng: …','(a) …\n(b) —\n(c) ...'])assert.equal(hasAnswerContent(raw),false,raw);
});
test('Legacy prefixes are text, bare labels and placeholders are not',()=>{
 for(const s of ['prefix (a) ...\n(b) ...','prefix Lựa chọn: ...\nDẫn chứng: ...'])assert.equal(hasAnswerContent(s),true);
 for(const s of ['(a)...\n(b)...','Lựa chọn:...\nDẫn chứng:...','Lựa chọn: ...\nDẫn chứng: ... — ...'])assert.equal(hasAnswerContent(s),false);
});
