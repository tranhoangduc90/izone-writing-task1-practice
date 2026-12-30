import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createReading67WebStore} from '../src/reading-listening67/web-store.js';

const code='67-reading-green-roofs',pin='a'.repeat(64),version='demo-v1';
const scope={ownerId:'A',courseId:'one',code,version};
const db=new PGlite();
const grader={validationIdentity:(job,source)=>job+'#'+source,pins:{sha256:pin},validationVersion:'test',inspectWeb:answers=>({
  parsed:{targets:[{target_id:'E2',source_text:answers.E2,source_text_original:answers.E2,observed_state:'answered'}]},
  completeness:{eligible_for_grading:true,filled_cells:1}
})};
const body={answers:{E2:'example'},notes:'',annotations:[],flags:[],roundPolicy:{resolveUnits:true}};
const store=createReading67WebStore({db,grader});
const original=process.env.READING67_ROUND_POLICY;
const since='2026-01-01T00:00:00.000Z';
const configure=()=>{process.env.READING67_ROUND_POLICY=JSON.stringify({[code]:{version,pin,validation:'test',since,measure:true,resolveUnits:true}})};
const save=(owner,baseRevision)=>store.save(owner,{baseRevision,mutationId:randomUUID(),body});
const receipt=revision=>({revision,requestId:randomUUID()});
try {
 for(const name of ['2026-10-22-reading67-web.sql','2026-10-26-reading67-validation.sql'])
   await db.exec(await readFile(new URL('../../docs/migrations/'+name,import.meta.url),'utf8'));
 configure();
 await save(scope,0);
 await db.exec("UPDATE reading_listening67.web_mutation SET created_at='2025-12-31T23:59:59Z'");
 await save(scope,1);
 const newer={...scope,courseId:'two'};
 await save(newer,0);
 const first=await store.submit(scope,receipt(2));
 const request=receipt(1);
 const second=await store.submit(newer,request);
 delete process.env.READING67_ROUND_POLICY;
 const restarted=createReading67WebStore({db,grader});
 assert.equal((await restarted.submit(newer,request)).attemptId,second.attemptId);
 const jobs=[await restarted.claim(),await restarted.claim()];
 const find=id=>jobs.find(job=>job.attemptId===id);
 assert.equal((await restarted.validation.load(find(first.attemptId))).state,undefined);
 const current=find(second.attemptId);
 const {state}=await restarted.validation.load(current);
 assert.deepEqual(state.roundPolicy,{revision:1,since,measure:true});
 assert.equal(state.phase,'initial');
 assert.equal(state.inputFingerprint,current.jobId+'#'+current.inputHash);
 assert.notEqual(state.inputFingerprint,first.jobId+'#'+current.inputHash);
 await assert.rejects(restarted.validation.load({...current,ownerId:'B'}),{code:'JOB_LEASE_NOT_OWNED'});
 assert.equal(await restarted.claim(),null);
 console.log('Pinned only new draft, preserved old run and retry identity');
}finally{
 if(original===undefined)delete process.env.READING67_ROUND_POLICY;
 else process.env.READING67_ROUND_POLICY=original;
 await db.close();
}
