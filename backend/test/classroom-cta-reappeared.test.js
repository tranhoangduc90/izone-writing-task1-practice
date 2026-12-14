import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createCtaActivation} from '../src/reading-listening67/classroom-cta-activation.js';
import {createCtaActivationStore,activationKey} from '../src/reading-listening67/classroom-cta-activation-store.js';

const sourceVersion='2026-12-03T01:23:45.000Z';
const newer='2026-12-05T01:23:45.000Z';
const sql='reading_listening67.cta_activation_target';
const writing='writing_homework';
const label='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP ';
const products={
  writing_homework:'hw-writing-67-sample',writing_fast_food:'hw-writing-67-fast-food',
  reading_homework:'67-reading-sample',listening_homework:'67-listening-sample',
  reading_practice:'67-practice-reading_fixture',listening_practice:'67-practice-listening_fixture',
  speaking_homework:'67-speaking-fixture',
};
const fail=code=>{throw Object.assign(Error(code),{code});};

test('Disappearance and return of an already issued personal CTA',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('CREATE ROLE reading_listening67_api; CREATE SCHEMA reading_listening67;');
  await db.exec(await readFile(new URL('../../docs/migrations/2026-12-13-k67-cta-activation.sql',import.meta.url),'utf8'));
  const pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
  let serial=100;
  async function sample(product=writing,initial=true){
    let now=Date.now()+60000;
    const clock=()=>now;
    const id=String(++serial);
    const row={courseId:'601',courseWorkId:id,assignmentCode:products[product],product,sourceVersion,runId:randomUUID()};
    const receipt=product.startsWith('writing_')?{assignmentId:'aid_'+id,contentVersion:1}:{version:'v1'};
    const documentId='fixture_document_'+id;
    const source={documentId,classroom:{submissionId:'700'+id,studentId:'401',sourceVersion},submissionState:'CREATED'};
    const key=activationKey(row,source);
    const title=label+(product==='reading_homework'?'READING':'LISTENING')+'\n';
    const p=(startIndex,content,url)=>({startIndex,paragraph:{elements:[{startIndex,textRun:{
      content,textStyle:url?{link:{url}}:{}}}]}});
    const marker=p(1+title.length,row.assignmentCode+'\n');
    const document={documentId,revisionId:'r1',tabs:[{tabProperties:{tabId:'t1'},documentTab:{
      body:{content:[p(1,title,'https://example.invalid/entry'),marker]}}}]};
    const store=createCtaActivationStore({pool,clock}),logs=[];
    const flags={checks:0,writes:0,lookups:0,proof:{},scope:0};
    const load=async()=>{flags.lookups++;return document;};
    const read=async()=>{
      flags.checks++;
      if(flags.error)fail(flags.error);
      if(flags.race)await flags.race();
      return {ok:true,documentId,assignmentCode:row.assignmentCode,...receipt,status:'verified',wrote:false,...flags.proof};
    };
    const provider=product.startsWith('writing_')?{inspectCopy:async()=>({linkStatus:'current',...await read(),
      status:flags.proof.status??'eligible'})}:product==='speaking_homework'?{verifyCopy:read}:
        product.endsWith('_practice')?{readVerifiedCopy:read}:{readVerified:read};
    const select=async()=>(await db.query('select * from '+sql+' where target_hash=$1',[key])).rows[0];
    const fresh=()=>createCtaActivation({store,docs:{read:load},lockDocument:async(id,fn)=>fn(),clock,log:r=>logs.push(r)});
    const execute=()=>fresh().execute({row,receipt,source,product:provider,checkScope:async()=>{
      if(++flags.scope===flags.closedAt)fail('CTA_SCOPE_NOT_OWNED');
    },task:async()=>{flags.writes++;fail('UNEXPECTED_WRITE');}});
    const sync=(copies=[source],complete=true)=>store.sync(row,receipt,copies,complete);
    await store.record(row,{receipt});
    await sync();
    if(initial){
      // All probes run without a writer. A first returned/submitted state represents a known valid receipt.
      source.submissionState='RETURNED';
      assert.equal((await execute()).status,'verified');
      source.submissionState='CREATED';
      assert.equal(flags.writes,0);
      flags.checks=flags.scope=flags.lookups=0;
    }
    const prior=await select();
    await sync([]);
    assert.equal((await select()).status,'gone');
    const comeBack=async()=>{await sync();return select();};
    return {key,row,receipt,source,marker,document,flags,store,logs,prior,select,sync,comeBack,execute,
      advance:()=>{now+=600000;}};
  }
  for(const product of Object.keys(products))await t.test(product+' demands a fresh product proof after a complete list, including after restart',async()=>{
    const f=await sample(product);
    await f.sync([f.source],false);
    assert.equal((await f.select()).status,'gone');
    const pending=await f.comeBack();
    assert.equal(pending.status,'review');assert.equal(pending.reason,'CTA_COPY_REAPPEARED_READBACK');
    assert.equal((await f.execute()).status,'verified');
    const after=await f.select();
    assert.equal(after.status,'verified');assert.equal(after.reason,null);
    for(const k of ['target_hash','position_hash','source_version','pin','attempts','verified_at','first_seen'])
      assert.deepEqual(after[k],f.prior[k],k);
    assert.equal(f.flags.checks,1);assert.equal(f.flags.writes,0);
    assert.ok(f.logs.some(l=>l.stage==='activation_reconciled'&&l.previousReason==='CTA_COPY_REAPPEARED_READBACK'));
  });
  await t.test('a copy without an original proof, a different version or a different owner is never reconciled',async()=>{
    for(const d of ['missing','version','coursework','prior-review']){
      const f=await sample(writing,d!=='missing');
      if(d==='version')f.receipt.contentVersion=2;
      if(d==='coursework')f.source.classroom.sourceVersion=f.row.sourceVersion=newer;
      if(d==='prior-review')await db.query("update "+sql+" set status='review',reason='DOC_TARGET_CHANGED' where target_hash=$1",[f.key]);
      assert.equal((await f.comeBack()).reason,'DOC_TARGET_CHANGED');
      await assert.rejects(f.execute(),/DOC_TARGET_CHANGED/);assert.equal(f.flags.checks+f.flags.writes,0);
    }
    const f=await sample();
    for(const change of [{documentId:'new'},{classroom:{...f.source.classroom,studentId:'999'}},
      {classroom:{...f.source.classroom,submissionId:'888'}}]){
      const other={...f.source,...change};const state=await f.sync([other]);
      assert.equal((await f.select()).status,'gone');assert.equal(state.get(activationKey(f.row,other)).status,'pending');
    }
  });
  await t.test('position, current link, recipient, template and source conflicts remain blocked',async()=>{
    for(const issue of ['position','conflict','identity','version','missing','submission','doc','source','invalid']){
      const f=await sample();
      await f.comeBack();
      if(issue==='position')f.marker.startIndex++;
      if(issue==='conflict')f.flags.proof.linkStatus='conflict';
      if(issue==='identity')f.flags.proof.assignmentId='other';
      if(issue==='version')f.flags.proof.contentVersion=9;
      if(issue==='missing')f.flags.proof.linkStatus='missing';
      if(issue==='submission')Object.assign(f.flags.proof,{status:'review',readOnlyVerified:true});
      if(issue==='doc')f.document.documentId='other';
      if(issue==='source')f.row.sourceVersion=f.source.classroom.sourceVersion=newer;
      if(issue==='invalid')f.flags.error='CTA_WRITING_OWNER_REVIEW_REQUIRED';
      await assert.rejects(f.execute());
      const after=await f.select();
      assert.equal(after.status,'review');assert.notEqual(after.reason,'CTA_COPY_REAPPEARED_READBACK');
      const count=f.flags.checks;
      await assert.rejects(f.execute());assert.equal(f.flags.checks,count);assert.equal(f.flags.writes,0);
    }
  });
  await t.test('submitted proof and awaiting a learner are not permission to edit or act as the student',async()=>{
    const f=await sample();await f.comeBack();f.source.submissionState='TURNED_IN';
    f.flags.proof={status:'review',readOnlyVerified:true};
    assert.equal((await f.execute()).status,'verified');assert.equal(f.flags.writes,0);
    const a=await sample('listening_practice');await a.comeBack();
    a.flags.proof={confirmationState:'awaiting_student'};
    assert.equal((await a.execute()).status,'verified');
    assert.equal((await a.select()).reason,'CTA_AWAITING_SELF_CONFIRMATION');assert.equal(a.flags.writes,0);
  });
  await t.test('quota waits survive restart and no unresolved result takes a write path',async()=>{
    const f=await sample('reading_homework');await f.comeBack();
    f.flags.error='DOC_HTTP_429';await assert.rejects(f.execute(),/DOC_HTTP_429/);
    assert.equal((await f.select()).status,'review');
    await assert.rejects(f.execute());assert.equal(f.flags.checks,1);
    f.advance();delete f.flags.error;
    assert.equal((await f.execute()).status,'verified');assert.equal(f.flags.writes,0);
  });
  await t.test('losing class scope, a missing target or a changed source during read cannot confirm the proof',async()=>{
    for(const issue of ['scope','gone','version','work']){
      const f=await sample();await f.comeBack();
      if(issue==='scope')f.flags.closedAt=2;
      if(issue==='gone')f.flags.race=()=>f.sync([]);
      if(issue==='version')f.flags.race=()=>f.store.sync(f.row,{...f.receipt,contentVersion:3},[f.source]);
      if(issue==='work')f.flags.race=()=>f.store.record({...f.row,sourceVersion:newer},{receipt:f.receipt});
      await assert.rejects(f.execute());
      const after=await f.select();assert.notEqual(after.status,'verified');assert.equal(f.flags.writes,0);
    }
  });
});
