import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createK67ClassReader,withK67EnrollmentCheck,createK67ClassroomScope} from '../src/reading-listening67/classroom-cta-scope.js';

const pair={erpClassId:'800721',courseId:'123469',classCode:'IC800721',fresh:true,observedAt:'2026-12-13T01:00:00Z'};
test('New classes arrive without restart. Shared scheduled reader and manual filter use one coherent snapshot',async()=>{
  let rows=[pair],count=0;
  const readClasses=createK67ClassReader({query:async sql=>{
    assert.match(sql,/FROM mapping\.k67_cta_classes/);count++;return {rows};
  }});
  const read=createK67ClassroomScope({readClasses,getPortal:()=>assert.fail('second catalog'),
    getMappings:()=>assert.fail('second pair'),getClassroomCourse:async id=>({id,name:'Test',courseState:'ACTIVE'})});
  assert.equal((await read()).courses.length,1);
  const newer={...pair,erpClassId:'32544',courseId:'943215',classCode:'IC32544'};
  rows.push(newer);
  assert.equal((await read()).courses.length,2);
  assert.deepEqual((await read({classCode:newer.classCode})).courses.map(c=>c.courseId),[newer.courseId]);
  assert.equal(count,3);
  rows=[pair];
  await assert.rejects(read({classCode:newer.classCode}),/OUTSIDE_SCOPE/);
  rows=[pair,{...newer,courseId:pair.courseId}];
  await assert.rejects(read(),/SOURCE_INVALID/);
  rows=[{...pair,fresh:false}];await assert.rejects(read(),/SOURCE_STALE/);
  rows=[];await assert.rejects(read(),/SOURCE_EMPTY/);
});
test('New enrollment alone needs fresh ERP evidence, revoked and changed pairs cannot enroll',async()=>{
  const now=Date.now(),observedAt=new Date(now-5000).toISOString();
  let calls=0,rows=[pair],code=pair.classCode,at=observedAt;
  const check=withK67EnrollmentCheck({enrollScope:x=>{calls++;return x.observedAt;}},
    createK67ClassReader({query:async()=>({rows})}),async id=>{
      assert.equal(id,pair.erpClassId);
      return {status:'completed',data:{cols:[{name:'payload'}],rows:[[{schemaVersion:1,source:'portal_erp_live',
        observedAt:at,count:1,classes:[{erpClassId:id,classCode:code,courseId:5,courseShortName:'67',status:'on_going',
          classDeletedAt:null,courseDeletedAt:null}]}]]}};
    },()=>now);
  assert.equal(await check.enrollScope(pair),observedAt);
  rows=[{...pair,courseId:'998'}];await assert.rejects(check.enrollScope(pair),/ENROLLMENT_CHANGED/);
  rows=[pair];code='IC9999';await assert.rejects(check.enrollScope(pair),/ENROLLMENT_CHANGED/);
  code=pair.classCode;at=new Date(now-660000).toISOString();await assert.rejects(check.enrollScope(pair),/SOURCE_STALE/);
  await assert.rejects(check.enrollScope({...pair,erpClassId:'1;'}),/SOURCE_INVALID/);
  assert.equal(calls,1);
});
test('Both clocks, Handout and Q51 use the same discovery entry point',async()=>{
  const read=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
  const main=await read('backend/scripts/serve-k67-cta-runtime.mjs');
  assert.match(main,/createCtaActivation\(\{[^}]*\breadClasses\b/);
  assert.match(main,/createK67CtaStack\(\{[^}]*\breadClasses\b/);
  for(const p of ['lesson5-course67-roster.sql','sync-q51-k67-term-releases.py']){
    const text=await read('handout-writing67/ops/'+p);
    assert.match(text,/FROM mapping\.k67_cta_classes/);
    assert.doesNotMatch(text,/JOIN mapping\.classroom_course_mapping/i);
  }
});
