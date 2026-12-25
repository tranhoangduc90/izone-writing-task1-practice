import test from 'node:test';
import assert from 'node:assert/strict';
import {createReading67CtaDispatcher as dispatch, createReading67CtaRegistrar as registrar} from '../src/reading-listening67/web-homework-cta.js';
import {createReading67Homework} from '../src/reading-listening67/web-homework.js';

const mismatch='DOCUMENT_OWNER_MISMATCH';
const stale='CLASSROOM_HOMEWORK_SUBMITTED_LINK_UNVERIFIED';
const deny=code=>{throw Object.assign(new Error(code),{code})};
const event={doc_id:'synthetic-doc'};
const row=(code,checkLegacyOwner)=>({code,registerCta:registrar({owner:{checkLegacyOwner}})});
const docs={read:async()=>({documentId:event.doc_id,tabs:[]})};

test('Mixed authorization stops before reading in either order',async()=>{
  const rows=[row('a'),row('b',async()=>{})];
  for(const registrars of [rows,[...rows].reverse()]){
    const run=dispatch({docs:{read:()=>assert.fail('unexpected read')},registrars});
    await assert.rejects(run(event),{code:'DOC_IDENTITY_MISMATCH'});
  }
});

test('A narrower registrar can defer to a verified one',async()=>{
  const order=[];
  const registrars=[row('a',()=>deny(mismatch)),row('b',()=>doc=>order.push(doc.documentId))];
  const result=await dispatch({docs,registrars})(event);
  assert.equal(result.status,'not_applicable');
  assert.deepEqual(order,[event.doc_id]);
});

test('Only custody denials permit trying the next registrar',async()=>{
  for(const code of [mismatch,stale,'DOC_HTTP_403']){
    let calls=0;
    const guard=err=>({authorize:async()=>{calls++;deny(err)}});
    const registrars=[{code:'a',registerCta:guard(code)},{code:'b',registerCta:guard(stale)}];
    const run=dispatch({docs:{read:()=>assert.fail('unexpected read')},registrars});
    await assert.rejects(run(event),{code:code==='DOC_HTTP_403'?code:stale});
    assert.equal(calls,code==='DOC_HTTP_403'?1:2);
  }
});

test('Registration rechecks the exact document before opening a transaction',async()=>{
  const metadata={code:'fixture',version:'v1'};
  const scope={...metadata,ownerId:'u',courseId:'c'};
  const target={...metadata,studentRef:'u',classId:'c',documentId:event.doc_id};
  const owner={verify:async()=>({...target,checkIssued:doc=>{
    assert.equal(doc.documentId,event.doc_id);
    deny(stale);
  }})};
  const db={transaction:()=>assert.fail('unexpected transaction')};
  const app=createReading67Homework({db,owner,docs,metadata,pageBase:'https://example.test/',
    planWrite:()=>assert.fail('unexpected planning')});
  await assert.rejects(app.register(scope,target),{code:stale});
  const plain=createReading67Homework({db,owner:{verify:async()=>target},docs,metadata,
    pageBase:'https://example.test/',planWrite:()=>deny('PLAN_REACHED')});
  await assert.rejects(plain.register(scope,target),{code:'PLAN_REACHED'});
});

test('Uniformly disabled registrars retain ordinary marker lookup',async()=>{
  const registrars=[row('a'),row('b')];
  assert.equal((await dispatch({docs,registrars})(event)).status,'not_applicable');
});
