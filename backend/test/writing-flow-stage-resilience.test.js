import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWritingFlowHandoff } from '../src/writing-flow-handoff.js';
import test from 'node:test';
import { createWritingFlowStage, stageRetryPolicy } from '../src/writing-flow-stage.js';
import { seal, sha256 } from '../src/writing-flow-crypto.js';

const encryptionKey = '22'.repeat(32);
const key = Buffer.from(encryptionKey, 'hex');
const pairId = '11111111-1111-4111-8111-111111111111';
const handoffId = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const source = ['task_2', 'Đề giả', '', 'Bài giả', false];
const revision = sha256(JSON.stringify(source));

test('lỗi quota Google ở bước ghi link chờ ngắn rồi mới phát lại', () => {
  assert.deepEqual(stageRetryPolicy('deliver', 'GOOGLE_API_RATE_LIMIT'), {
    retryImmediately: false,
    handoffDelaySeconds: 90,
  });
  assert.deepEqual(stageRetryPolicy('deliver', 'GOOGLE_DOC_REVISION_CHANGED'), {
    retryImmediately: false,
    handoffDelaySeconds: 30,
  });
  assert.deepEqual(stageRetryPolicy('deliver', 'LINK_WRITE_PERMISSION_DENIED'), {
    retryImmediately: true,
    handoffDelaySeconds: 0,
  });
  assert.deepEqual(stageRetryPolicy('main', 'GOOGLE_API_RATE_LIMIT'), {
    retryImmediately: true,
    handoffDelaySeconds: 0,
  });
  assert.deepEqual(stageRetryPolicy('main', 'INVALID_REQUEST'), {
    retryImmediately: true,
    handoffDelaySeconds: 0,
  });
});

function pairRow(status = 'running', savedRevision = revision) {
  return {
    pair_id: pairId,
    submission_revision: savedRevision,
    status,
    source_ciphertext: seal(JSON.stringify(source), key),
    source_app_id: 'app-demo',
    source_table_id: 'table-demo',
    source_record_id: 'record-demo',
    homework_file_id: 'doc-demo',
    source_link_index: 1,
    essay_slot: 2,
    class_code: 'IC2200',
    document_kind: 'google_docs',
    source_modified_at: '2026-09-17T08:00:00Z',
  };
}

function stageWith(client) {
  return createWritingFlowStage({
    pool: { connect: async () => client },
    encryptionKey,
  });
}

const expired='2026-09-17T07:00:00Z';
for (const [state,count,expiry,expected] of [
  ['running',1,expired,'started'], ['running',2,expired,'started'],
  ['running',3,expired,'needs_review'], ['running',1,null,'needs_review'],
  ['pending',1,null,'started']
]) {
test('Direct claim: '+[state,count,expiry].join('/'), async () => {
  const queries = [];
  const inputHash = 'a'.repeat(64);
  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('SELECT pair_id, submission_revision')) {
        return { rowCount: 1, rows: [pairRow()] };
      }
      if (sql.includes('SELECT handoff_id, from_stage')) {
        return { rowCount: 1, rows: [{
          handoff_id: handoffId,
          from_stage: 'retry',
          to_stage: 'main',
          source_result_sha256: inputHash,
          status: 'pending',
        }] };
      }
      if (sql.includes('SELECT pair_id, stage_key, status')) {
        return { rowCount: 1, rows: [{
          pair_id: pairId,
          stage_key: 'main',
          status: state,
          cycle_no: 1,
          attempt_count: count,
          input_sha256: inputHash,
          lease_expires_at: expiry,
        }] };
      }
      if (sql.includes('INSERT INTO writing_flow.stage_attempt')) {
        return { rowCount: 1, rows: [{ attempt_id: attemptId }] };
      }
      if (sql.includes('SELECT stage_key,result_ciphertext')) {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  const result = await stageWith(client).claim({
    pairId,
    revision,
    stageKey: 'main',
    handoffId,
    executionId: 'execution-new',
  });

  assert.equal(result.status,expected);
  if(expected==='needs_review'){
    assert.ok(queries.some(({sql})=>sql.includes('INSERT INTO writing_flow.manual_review')));
    assert.ok(!queries.some(({sql})=>sql.includes('INSERT INTO writing_flow.stage_attempt')));
    return;
  }
  assert.equal(result.attemptNo, count+1);
  if(state==='running')assert.ok(queries.some(({ sql, params }) =>
    sql.includes("SET status='unknown', error_code='STAGE_TIMEOUT'")
      && params[3] === count));
  assert.ok(queries.some(({ sql, params }) =>
    sql.includes("SET status='running', attempt_count=$3")
      && params[2] === count+1
      && params[3] === 'execution-new'));
});

}

test('kết quả đến muộn được lưu ở lượt cũ nhưng không ghi đè bước đã thành công', async () => {
  const queries = [];
  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('SELECT pair_id, submission_revision')) {
        return { rowCount: 1, rows: [pairRow()] };
      }
      if (sql.includes('SELECT status,cycle_no,selected_attempt_no')) {
        return { rowCount: 1, rows: [{
          status: 'succeeded',
          cycle_no: 1,
          selected_attempt_no: 2,
        }] };
      }
      if (sql.includes('SELECT attempt_id,cycle_no,attempt_no,status')) {
        return { rowCount: 1, rows: [{
          attempt_id: attemptId,
          cycle_no: 1,
          attempt_no: 1,
          status: 'sent',
        }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  const result = await stageWith(client).complete({
    pairId,
    revision,
    stageKey: 'main',
    attemptId,
    result: { corrections: [{ item: 1 }] },
    nextStage: 'critic',
  });

  assert.equal(result.status, 'late');
  assert.ok(queries.some(({ sql }) => sql.includes("SET status='late'")));
  assert.equal(queries.some(({ sql }) =>
    sql.includes("SET status='succeeded',result_sha256")), false);
  assert.equal(queries.some(({ sql }) =>
    sql.includes('INSERT INTO writing_flow.handoff')), false);
});

test('bài bị sửa giữa luồng dừng trước khi cấp lượt chấm mới', async () => {
  const queries = [];
  const changedRevision = 'b'.repeat(64);
  const client = {
    async query(sql) {
      queries.push(sql);
      if (sql.includes('SELECT pair_id, submission_revision')) {
        return { rowCount: 1, rows: [pairRow('running', changedRevision)] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  await assert.rejects(
    stageWith(client).claim({
      pairId,
      revision,
      stageKey: 'main',
      handoffId,
      executionId: 'execution-old-source',
    }),
    error => error?.status === 409 && error?.code === 'PAIR_REVISION_CHANGED',
  );
  assert.equal(queries.some(sql =>
    sql.includes('INSERT INTO writing_flow.stage_attempt')), false);
});

test('biên nhận AI không còn giả đang gửi sau khi lượt xử lý đã thất bại hoặc quá hạn', () => {
  const stageSource = fs.readFileSync(new URL('../src/writing-flow-stage.js', import.meta.url), 'utf8');
  const handoffSource = fs.readFileSync(new URL('../src/writing-flow-handoff.js', import.meta.url), 'utf8');
  assert.match(stageSource,
    /UPDATE writing_flow\.ai_call[\s\S]*WHERE attempt_id=\$1 AND status='sent'/u);
  assert.match(stageSource,
    /UPDATE writing_flow\.ai_call AS c[\s\S]*a\.cycle_no=\$3 AND a\.attempt_no=\$4/u);
  assert.match(handoffSource,
    /UPDATE writing_flow\.ai_call[\s\S]*error_code='STAGE_TIMEOUT'[\s\S]*status='sent'/u);
});

for (const status of ['unknown','sent']) {
  test('A replaced '+status+' attempt cannot win in the same cycle',async()=>{
    const queries=[];
    const client={
      async query(sql){
        queries.push(sql);
        const result=row=>({rowCount:1,rows:[row]});
        if(sql.includes('SELECT pair_id, submission_revision'))return result(pairRow());
        if(sql.includes('SELECT status,cycle_no,selected_attempt_no'))return result({
          status:'running',cycle_no:1,attempt_count:2,selected_attempt_no:null
        });
        if(sql.includes('SELECT attempt_id,cycle_no,attempt_no,status'))return result({
          attempt_id:attemptId,cycle_no:1,attempt_no:1,status
        });
        return result({});
      },release(){}
    };
    const outcome=await stageWith(client).complete({pairId,revision,stageKey:'main',attemptId,
      result:{corrections:[{item:1}]},nextStage:'critic'});
    assert.equal(outcome.status,'late');
    assert.deepEqual(queries.filter(q=>/UPDATE writing_flow\.(stage_result|pair)|INSERT INTO writing_flow\.handoff/u.test(q)),[]);
  });
}

for (const [state,status,active,empty,review] of [
  ['running','sent',false,true,true], ['running','sent',null,true,true],
  ['pending','unknown',null,true,true], ['needs_review','unknown',null,true,false],
  ['pending','failed',null,false,false], ['pending','unknown',null,false,false],
  ['needs_review','late',null,false,false]
]) {
  test('Late result: '+[state,status,active,empty].join('/'),async()=>{
    const writes=[];
    const client={
      async query(sql,args){
        const row=value=>({rowCount:1,rows:[value]});
        if(sql.includes('SELECT pair_id, submission_revision'))return row(pairRow());
        if(sql.includes('SELECT status,cycle_no,selected_attempt_no'))return row({
          status:state,cycle_no:1,attempt_count:1,lease_active:active,error_code:'STAGE_TIMEOUT'
        });
        if(sql.includes('SELECT attempt_id,cycle_no,attempt_no,status'))return row({
          attempt_id:attemptId,cycle_no:1,attempt_no:1,status,empty_result:empty,error_code:'STAGE_TIMEOUT'
        });
        if(/UPDATE writing_flow|INSERT INTO writing_flow/u.test(sql))writes.push([sql,args]);
        return row({});
      },release(){}
    };
    const outcome=await stageWith(client).complete({pairId,revision,stageKey:'main',attemptId,
      result:{corrections:[{item:1}]},nextStage:'critic'});
    assert.equal(outcome.status,'late');
    assert.equal(writes.some(([q])=>q.includes('manual_review')),review);
    assert.equal(writes.some(([q])=>q.includes('INSERT INTO writing_flow.handoff')),false);
    assert.equal(writes.some(([q])=>q.includes('stage_attempt')),empty);
    if(!empty)assert.equal(writes.length,0);
    if(review)assert.deepEqual(writes.find(([q])=>q.includes('handoff'))[1],[pairId,'main',sha256(attemptId)]);
  });
}

test('Only live pairs advance and only actual timeout records enter review',async()=>{
  for(const state of ['running','pending','needs_review']){
    for(const status of ['sent','unknown','failed']){
      for(const active of [true,false]){
        for(const reason of ['both','stage','attempt','neither']){
          const writes=[];
          const client={async query(sql){
            const row=v=>({rowCount:1,rows:[v]});
            if(sql.includes('SELECT pair_id, submission_revision'))return row(pairRow());
            if(sql.includes('SELECT status,cycle_no,selected_attempt_no'))return row({
              status:state,cycle_no:2,attempt_count:1,lease_active:active,
              error_code:['both','stage'].includes(reason)?'STAGE_TIMEOUT':'OTHER'});
            if(sql.includes('SELECT attempt_id,cycle_no,attempt_no,status'))return row({
              status,cycle_no:2,attempt_no:1,empty_result:true,
              error_code:['both','attempt'].includes(reason)?'STAGE_TIMEOUT':'OTHER'});
            if(/UPDATE writing_flow|INSERT INTO writing_flow/u.test(sql))writes.push(sql);
            return row({handoff_id:handoffId});
          },release(){}};
          const outcome=await stageWith(client).complete({pairId,revision,stageKey:'main',
            attemptId,result:{synthetic:true},nextStage:'critic'});
          const running=state==='running'&&status==='sent';
          const review=running?!active:state==='pending'&&status==='unknown'&&reason==='both';
          const keep=state==='needs_review'&&status==='unknown'&&['both','attempt'].includes(reason);
          assert.equal(outcome.status,running&&active?'succeeded':'late');
          assert.equal(writes.some(q=>q.includes('INSERT INTO writing_flow.manual_review')),review);
          assert.equal(writes.some(q=>q.includes('INSERT INTO writing_flow.handoff')),running&&active);
          if(!running&&!review)assert.equal(writes.length,keep?1:0);
        }
      }
    }
  }
});

for(const [expiry,count,expected] of [
  [null,1,'needs_review'],[expired,1,'retry_requested'],
  [expired,2,'retry_requested'],[expired,3,'needs_review']
]){
test('Recovery: '+[count,expiry].join('/'),async()=>{
  const writes=[];
  const client={async query(sql){
    const row=value=>({rowCount:1,rows:[value]});
    if(sql.includes('SELECT status FROM writing_flow.pair'))return row({status:'running'});
    if(sql.includes('SELECT cycle_no,attempt_count,status'))return row({
      status:'running',cycle_no:1,attempt_count:count,lease_expires_at:expiry});
    if(sql.includes('RETURNING attempt_id'))return row({attempt_id:attemptId});
    writes.push(sql);
    return row({});
  },release(){}};
  const service=createWritingFlowHandoff({pool:{
    connect:async()=>client,
    async query(sql){
      assert.match(sql,/s\.lease_expires_at IS NULL/u);
      return {rows:[{pair_id:pairId,stage_key:'main'}]};
    }
  }});
  assert.deepEqual(await service.recoverExpired(),[{pairId,stageKey:'main',status:expected}]);
  assert.equal(writes.filter(q=>q.includes('INSERT INTO writing_flow.manual_review')).length,expected==='needs_review'?1:0);
  assert.equal(writes.some(q=>q.includes('INSERT INTO writing_flow.handoff')),expected==='retry_requested');
});
}
