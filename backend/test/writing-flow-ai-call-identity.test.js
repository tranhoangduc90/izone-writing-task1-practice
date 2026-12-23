// Nhận vào: yêu cầu gọi AI của một cặp và một nhóm câu giả.
// Việc chính: xác nhận biên nhận database mang lại đầy đủ mã cặp, bước, lượt và nhóm.
// Trả ra: phép thử đạt; lỗi định danh hiện rõ trước khi workflow ghép kết quả.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../src/writing-flow-crypto.js';
import { createWritingFlowAiCall } from '../src/writing-flow-ai-call.js';

test('biên nhận lần gọi AI giữ định danh nhóm khi bắt đầu và ghi kết quả', async () => {
  const pairId = '11111111-1111-4111-8111-111111111111';
  const revision = 'a'.repeat(64);
  const attemptId = '22222222-2222-4222-8222-222222222222';
  const batchIndex = 4;
  const operationKey = 'writing:request-demo:4';
  const renewals = [];
  const reuseLookups = [];
  const client = {
    async query(sql, values) {
      if (sql.includes('UPDATE writing_flow.stage_result AS s')) {
        renewals.push(values);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('SELECT submission_revision,status')) return {
        rowCount: 1, rows: [{ submission_revision: revision, status: 'running' }],
      };
      if (sql.includes('SELECT a.request_key')) return {
        rowCount: 1, rows: [{ request_key: 'request-demo', status: 'sent',
          stage_status: 'running' }],
      };
      if (sql.includes('SELECT call_id,prompt_sha256')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT call_id,result_ciphertext')) {
        reuseLookups.push(values);
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INSERT INTO writing_flow.ai_call')) return {
        rowCount: 1, rows: [{ call_id: '33333333-3333-4333-8333-333333333333' }],
      };
      if (sql.includes('SELECT submission_revision FROM writing_flow.pair')) return {
        rowCount: 1, rows: [{ submission_revision: revision }],
      };
      if (sql.includes('SELECT call_id,status,operation_key')) return {
        rowCount: 1, rows: [{ call_id: '33333333-3333-4333-8333-333333333333',
          status: 'sent', operation_key: operationKey, result_sha256: null }],
      };
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const service = createWritingFlowAiCall({
    pool: { connect: async () => client }, encryptionKey: '11'.repeat(32),
  });
  const scope = { pairId, revision, stageKey: 'main', attemptId, batchIndex };
  const started = await service.start({ ...scope, prompt: 'Đề thử không có dữ liệu riêng.' });
  assert.deepEqual({ pairId: started.pairId, revision: started.revision,
    stageKey: started.stageKey, attemptId: started.attemptId,
    batchIndex: started.batchIndex, operationKey: started.operationKey },
  { ...scope, operationKey });
  const finished = await service.finish({ ...scope, operationKey,
    outcome: 'succeeded', result: { items: [] } });
  assert.deepEqual({ pairId: finished.pairId, revision: finished.revision,
    stageKey: finished.stageKey, attemptId: finished.attemptId,
    batchIndex: finished.batchIndex, operationKey: finished.operationKey },
  { ...scope, operationKey });
  assert.deepEqual(renewals, [
    [pairId, 'main', attemptId, 600],
    [pairId, 'main', attemptId, 600],
  ]);
  assert.equal(reuseLookups.length, 1);
  assert.equal(reuseLookups[0][0], pairId);
});

for (const [status,recovered] of [['running',false],['pending',true],['needs_review',true],['replaced',true]]) {
  test('AI receipt after expiry: '+status,async()=>{
    const writes=[];
    const client={async query(sql,values){
      const one=value=>({rowCount:1,rows:[value]});
      if(sql.includes('SELECT submission_revision'))return one({submission_revision:'rev',status:'running'});
      if(sql.includes('SELECT call_id,status'))return one({call_id:'call',operation_key:'key',
        status:recovered?'failed':'sent',error_code:recovered?'STAGE_TIMEOUT':null});
      if(sql.includes('UPDATE writing_flow.stage_result AS s')){
        assert.match(sql,/lease_expires_at > clock_timestamp/u);
        return {rowCount:0,rows:[]};
      }
      if(sql.includes('SELECT s.cycle_no'))return status==='replaced'?{rowCount:0,rows:[]}:one({status,cycle_no:2});
      if(/UPDATE writing_flow|INSERT INTO writing_flow/u.test(sql))writes.push([sql,values]);
      return one({});
    },release(){}};
    const api=createWritingFlowAiCall({pool:{connect:async()=>client},encryptionKey:'11'.repeat(32)});
    const pending=api.finish({pairId:'pair',attemptId:'attempt',batchIndex:0,revision:'rev',
      operationKey:'key',stageKey:'main',outcome:'succeeded',result:{text:'synthetic'}});
    if(status==='replaced'){
      await assert.rejects(pending,{code:'AI_STAGE_LEASE_MISMATCH'});
      assert.equal(writes.length,0);
      return;
    }
    assert.equal((await pending).status,'late');
    assert.equal(writes.filter(([q])=>q.includes('manual_review')).length,status==='needs_review'?0:1);
    assert.equal(writes.some(([q])=>q.includes("status='succeeded'")||q.includes('INSERT INTO writing_flow.handoff')),false);
    assert.equal(writes[0][1][2].includes('synthetic'),false);
  });
}

test('Only an identical timeout receipt may replay as late',async()=>{
  const result={sample:42};
  const digest=sha256(JSON.stringify(result));
  const scope={pairId:'pair',attemptId:'attempt',batchIndex:0,revision:'rev',operationKey:'key',stageKey:'main'};
  for(const [status,code,hash,outcome,expected] of [
    ['failed','STAGE_TIMEOUT',digest,'succeeded','late'],
    ['failed','STAGE_TIMEOUT','different','succeeded','reject'],
    ['failed','OTHER',digest,'succeeded','reject'],
    ['failed','OTHER',null,'succeeded','reject'],
    ['failed','STAGE_TIMEOUT',null,'failed','reject'],
    ['unknown','STAGE_TIMEOUT',digest,'succeeded','reject'],
    ['unknown','OTHER',null,'succeeded','reject'],
    ['sent',null,null,'failed','failed'],
    ['succeeded',null,digest,'succeeded','succeeded']
  ]){
    const writes=[];
    const client={async query(sql){
      const row=v=>({rowCount:1,rows:[v]});
      if(sql.includes('SELECT submission_revision'))return row({submission_revision:'rev',status:'running'});
      if(sql.includes('SELECT call_id,status'))return row({call_id:'call',operation_key:'key',
        status,error_code:code,result_sha256:hash});
      if(sql.includes('UPDATE writing_flow')||sql.includes('SELECT s.cycle_no'))writes.push(sql);
      return row({});
    },release(){}};
    const api=createWritingFlowAiCall({pool:{connect:async()=>client},encryptionKey:'11'.repeat(32)});
    const action=api.finish({...scope,outcome,result});
    if(expected==='reject')await assert.rejects(action,{code:'AI_CALL_ALREADY_FINISHED'});
    else assert.deepEqual(await action,{...scope,callId:'call',status:expected,alreadyRecorded:expected!=='failed'});
    assert.equal(writes.length,expected==='failed'?1:0);
  }
});
