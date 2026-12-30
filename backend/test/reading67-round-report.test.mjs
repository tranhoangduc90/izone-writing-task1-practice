import assert from 'node:assert/strict';
import test from 'node:test';
import {serviceReport} from '../src/reading-listening67/web-round-report.mjs';
const instant=s=>new Date(1800000000000+s*1000).toISOString();
const row={jobId:'one',status:'done',createdAt:instant(0),finishedAt:instant(3),verifiedAt:instant(7),additional:9};
const report=rows=>serviceReport(rows,instant(60));
test('separate result and readback latency, unknown coverage, one incident per job',()=>{
 const b={...row,jobId:'two',finishedAt:instant(5),verifiedAt:null,additional:10,configError:true};
 const c={jobId:'three',status:'needs_review',createdAt:instant(4),reviewSince:instant(12),cycle:true,unknown:true};
 const t=report([row,b,c]);
 assert.equal(t.completionRate,2/3);
 assert.deepEqual(t.toResult,{medianMs:4000,p95Ms:4900,n:2});
 assert.deepEqual(t.toDocument,{medianMs:7000,p95Ms:7000,n:1});
 assert.equal(t.missingDoc,1);
 assert.equal(t.held,1);
 assert.equal(t.holdAge.p95Ms,48000);
 assert.equal(t.reviewMinutes,null);
 assert.deepEqual(t.alerts,[{jobId:'two',reasons:['configuration','volume'],resolved:false},{jobId:'three',reasons:['cycle','unknown'],resolved:false}]);
 assert.equal(report([{...row,cycle:true,reviewMinutes:0}]).alerts[0].resolved,true);
 assert.equal(report([{...row,reviewMinutes:0}]).reviewMinutes,0);
});
test('missing, future, reordered or duplicate observations',()=>{
 assert.equal(report([]).completionRate,null);
 assert.equal(report([]).toResult.p95Ms,null);
 assert.throws(()=>report([row,row]),/INVALID_JOB_ID/);
 for(const wrong of [{verifiedAt:instant(2)},{verifiedAt:instant(61)},{finishedAt:instant(-1)},{finishedAt:instant(61)},{createdAt:instant(61)},{createdAt:'2026-12-30'},{reviewMinutes:-1}])
   assert.throws(()=>report([{...row,...wrong}]));
});

test('unverified outcomes keep the incident open',()=>{
 assert.equal(report([{...row,cycle:true,verifiedAt:null}]).alerts[0].resolved,false);
 assert.throws(()=>report([{...row,createdAt:new Date(instant(0))}]),/INVALID_INSTANT/);
});
