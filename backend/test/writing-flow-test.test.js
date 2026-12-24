import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateTestTaskScore,
  calculateTestWritingScore,
  normalizeWritingTestResult,
  storeWritingTestMainResult,
  storeWritingTestDelivery,
} from '../src/writing-flow-test.js';

const taskDefinitions = {
  1: {
    TA: ['ta_key_features_overview', 'ta_data_support'],
    CC: ['cc_organization', 'cc_cohesive_devices', 'cc_referencing'],
    LR: ['lr_range', 'lr_word_choice', 'lr_word_formation_spelling'],
    GRA: ['gra_detail'],
  },
  2: {
    TR: ['tr_task_coverage', 'tr_position', 'tr_idea_development'],
    CC: ['cc_organization', 'cc_cohesive_devices', 'cc_referencing'],
    LR: ['lr_range', 'lr_word_choice', 'lr_word_formation_spelling'],
    GRA: ['gra_detail'],
  },
};

function result(taskNumber, scores = [6.5, 7, 6.5, 7]) {
  return {
    criteria: Object.entries(taskDefinitions[taskNumber]).map(([code, components], index) => ({
      code,
      name: code,
      bandScore: scores[index],
      feedback: `Nhận xét ${code}`,
      components: components.map(componentCode => ({
        code: componentCode,
        label: componentCode,
        summary: `Tóm tắt ${componentCode}`,
        feedback: `Phản hồi ${componentCode}`,
      })),
    })),
    taskScore: 6.5,
    report: 'Nhận xét tổng hợp',
  };
}

test('Task 1 chỉ nhận đủ đúng 9 khía cạnh và tự tính lại điểm', () => {
  const normalized = normalizeWritingTestResult(1, result(1));
  assert.equal(normalized.componentCount, 9);
  assert.equal(normalized.criteria.length, 4);
  assert.equal(normalized.taskScore, 6.5);
});

test('biên nhận giao Test không lưu hoặc yêu cầu link LMS', async () => {
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('bool_and(')) return { rows: [{ test_group_id: 'group-demo', all_delivered: true }] };
    return { rows: [], rowCount: 1 };
  } };
  await storeWritingTestDelivery(client, { pairId: 'pair-demo', result: { readbackOk: true } });
  assert.equal(calls[0].values[1], null);
  assert.match(calls[0].sql, /'google_docs','complete'/u);
});

test('Task 2 chỉ nhận đủ đúng 10 khía cạnh', () => {
  const normalized = normalizeWritingTestResult(2, result(2));
  assert.equal(normalized.componentCount, 10);
  assert.deepEqual(normalized.criteria.map(item => item.code), ['TR', 'CC', 'LR', 'GRA']);
});

test('thiếu, thừa hoặc trùng khía cạnh đều bị chặn trước khi lưu', () => {
  const missing = result(2);
  missing.criteria[0].components.pop();
  assert.throws(() => normalizeWritingTestResult(2, missing),
    error => error.code === 'TEST_RESULT_COMPONENTS_INCOMPLETE');
  const extra = result(1);
  extra.criteria[0].components.push({ code: 'extra', label: 'extra' });
  assert.throws(() => normalizeWritingTestResult(1, extra),
    error => error.code === 'TEST_RESULT_COMPONENTS_INCOMPLETE');
  const duplicate = result(1);
  duplicate.criteria[1].components[1].code = duplicate.criteria[1].components[0].code;
  assert.throws(() => normalizeWritingTestResult(1, duplicate),
    error => error.code === 'TEST_RESULT_COMPONENTS_INCOMPLETE');
});

test('điểm AI khai báo sai bị chặn; backend dùng công thức đã duyệt', () => {
  const mismatched = result(2);
  mismatched.taskScore = 8;
  assert.throws(() => normalizeWritingTestResult(2, mismatched),
    error => error.code === 'TEST_RESULT_SCORE_MISMATCH');
  assert.equal(calculateTestTaskScore(result(1).criteria), 6.5);
  assert.equal(calculateTestWritingScore(6.5, 7), 7);
});

test('kết quả có thể nằm trong vỏ result của workflow con', () => {
  const normalized = normalizeWritingTestResult(2, { result: result(2) });
  assert.equal(normalized.taskScore, 6.5);
});

for (const task of [1, 2]) {
  test('Task ' + task + ' keeps real zero distinct from missing criterion scores', () => {
    for (const zero of [0, '0', ' 0.0 ']) {
      const input = result(task, [zero, 0, 0, 0]);
      input.taskScore = 0;
      assert.equal(normalizeWritingTestResult(task, input).taskScore, 0);
    }
    for (const absent of [null, false, true, undefined, '', '  ', [], [0], {}, Infinity, NaN]) {
      const input = result(task, [absent, 0, 0, 0]);
      input.taskScore = 0;
      const invalid = e => e.code === 'TEST_RESULT_BAND_INVALID';
      assert.throws(() => normalizeWritingTestResult(task, input), invalid);
      assert.throws(() => calculateTestWritingScore(0, absent), invalid);
      assert.throws(() => calculateTestWritingScore(absent, 0), invalid);
    }
  });
}

test('Only half bands from zero to nine may reach the final result',async()=>{
  for(const n of [0,0.5,8.5,9,'9.0',-0.5,9.5,6.25,0.1,null,'',false,'NaN']){
    const valid=[0,0.5,8.5,9,'9.0'].includes(n);
    const compute=()=>calculateTestWritingScore(n,n);
    const invalid=e=>e.code==='TEST_RESULT_BAND_INVALID';
    if(valid){
      const score=compute();
      assert.ok(score===Number(n)); // Same numeric score for -0 and 0.
      assert.equal(JSON.stringify(score),JSON.stringify(Number(n)));
    }
    else assert.throws(compute,invalid);
    let final;
    const client={async query(sql,args){
      if(sql.includes('SELECT group_row.test_group_id'))return {rowCount:1,rows:[
        {topology:'task_2_only',task_number:2,status:'graded',task_score:n,test_group_id:'group'}]};
      if(sql.includes('INSERT INTO writing_flow.test_final'))final=args;
      return {rowCount:1,rows:[]};
    }};
    const write=storeWritingTestMainResult(client,{pairId:'pair',taskNumber:2,
      result:result(2),encryptionKey:Buffer.alloc(32,9)});
    if(valid){
      assert.equal((await write).writingScore,Number(n));
      assert.equal(final[3],Number(n));
    }else{
      await assert.rejects(write,invalid);
      assert.equal(final,undefined);
    }
  }
});
