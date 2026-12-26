import assert from 'node:assert/strict';
import test from 'node:test';
import { createWritingFlowIntake } from '../src/writing-flow-intake.js';

function fakePool() {
  const pairs = [];
  const testPairs = [];
  const evidenceClaims = new Map();
  const writes = [];
  const client = {
    async query(sql, values = []) {
      writes.push({ sql, values });
      if (sql.includes('INSERT INTO writing_flow.source_record')) {
        return { rowCount: 1, rows: [{ source_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }] };
      }
      if (sql.includes('INSERT INTO writing_flow.test_group')) {
        return { rowCount: 1, rows: [{ test_group_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }] };
      }
      if (sql.includes('SELECT pair_id, submission_revision, content_sha256, source_modified_at')) {
        const matching = pairs.filter(row => row.source_app_id === values[0]
          && row.source_table_id === values[1] && row.source_record_id === values[2]
          && row.homework_file_id === values[3]
          && row.source_link_index === values[4] && row.essay_slot === values[5]);
        matching.sort((a, b) => new Date(b.source_modified_at) - new Date(a.source_modified_at)
          || b.lark_modified_ms - a.lark_modified_ms);
        return { rowCount: matching.length ? 1 : 0, rows: matching.slice(0, 1) };
      }
      if (sql.includes('SELECT 1 AS prior_course67_test')) {
        const [doc, slot, hash, classroom] = values;
        const found = classroom === 'FAKE67' && pairs.some(p => p.source_type === 'term_test'
          && p.homework_file_id === doc && p.essay_slot === slot && p.content_sha256 === hash);
        return { rowCount: Number(found), rows: found ? [{}] : [] };
      }
      if (sql.includes('FROM writing_flow.pair AS other')) {
        const matching = pairs.filter(row => row.homework_file_id === values[0]
          && ((row.essay_slot === values[1] && row.submission_revision === values[2])
            || row.content_sha256 === values[3])
          && (row.source_app_id !== values[4] || row.source_table_id !== values[5]
            || row.source_record_id !== values[6] || row.source_link_index !== values[7]));
        return { rowCount: matching.length, rows: matching.map(row => ({
          essay_slot: row.essay_slot, submission_revision: row.submission_revision,
          historical_evidence: evidenceClaims.get(row.pair_id),
        })) };
      }
      if (sql.includes('SELECT 1 AS duplicate_test_pair')) {
        const matching = pairs.filter(row => row.homework_file_id === values[0]
          && ((row.essay_slot === values[1] && row.submission_revision === values[2])
            || row.content_sha256 === values[3])
          && (row.source_app_id !== values[4] || row.source_table_id !== values[5]
            || row.source_record_id !== values[6] || row.source_link_index !== values[7]));
        return { rowCount: matching.length, rows: matching.slice(0, 1) };
      }
      if (sql.includes("SET status='needs_review',updated_at=now() WHERE pair_id=$1")) {
        const row = pairs.find(item => item.pair_id === values[0]);
        if (row) row.status = 'needs_review';
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      if (sql.includes('FROM writing_flow.legacy_record AS legacy')) {
        const linked = values[0] === '55555555-5555-4555-8555-555555555555'
          && pairs.some(row => row.source_type === 'term_test'
            && row.homework_file_id === values[1] && row.essay_slot === values[2]
            && row.submission_revision === values[3]);
        return { rowCount: linked ? 1 : 0, rows: linked ? [{ '?column?': 1 }] : [] };
      }
      if (sql.includes("SET status='delivered',finished_at=now()")) {
        const row = pairs.find(item => item.pair_id === values[0]);
        if (row) row.status = 'delivered';
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      if (sql.includes('UPDATE writing_flow.pair SET status')) {
        for (const row of pairs) {
          if (row.source_app_id === values[0] && row.source_table_id === values[1]
            && row.source_record_id === values[2] && row.homework_file_id === values[3]
            && row.source_link_index === values[4] && row.essay_slot === values[5]) row.status = 'superseded';
        }
      }
      if (sql.includes('SET source_modified_at = GREATEST')) {
        const row = pairs.find(item => item.pair_id === values[0]);
        row.source_modified_at = new Date(Math.max(
          new Date(row.source_modified_at).getTime(), new Date(values[1]).getTime()));
        row.lark_modified_ms = Math.max(row.lark_modified_ms ?? 0, values[2]);
      }
      if (sql.includes('INSERT INTO writing_flow.pair_search_token')) {
        return { rowCount: Array.isArray(values[1]) ? values[1].length : 0, rows: [] };
      }
      if (sql.includes('INSERT INTO writing_flow.pair')) {
        const pair_id = `pair-${pairs.length + 1}`;
        pairs.push({ pair_id, source_app_id: values[0], source_table_id: values[1],
          source_record_id: values[2], homework_file_id: values[3],
          source_link_index: values[4], essay_slot: values[5], submission_revision: values[6],
          source_modified_at: values[7], lark_modified_ms: values[8],
          content_sha256: values[9], source_type: values[14], status: 'received' });
        return { rows: [{ pair_id }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO writing_flow.handoff')) {
        const handoff_id = `handoff-${writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length}`;
        return { rows: [{ handoff_id }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO writing_flow.test_pair')) {
        const current = testPairs.find(row => row.taskNumber === values[2]);
        if (current) {
          if (current.pairId !== values[1]
            || !sql.includes('WHERE writing_flow.test_pair.pair_id IS DISTINCT FROM EXCLUDED.pair_id')) {
            Object.assign(current, { pairId: values[1], status: values[3],
              historicalEvidence: values[4] });
            evidenceClaims.set(values[1], values[5] ? JSON.parse(values[5]) : {});
          }
        } else {
          testPairs.push({ pairId: values[1], taskNumber: values[2], status: values[3],
            historicalEvidence: values[4] });
          evidenceClaims.set(values[1], values[5] ? JSON.parse(values[5]) : {});
        }
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("count(*) FILTER (WHERE status='delivered')")) {
        return { rowCount: 1, rows: [{ total: testPairs.length,
          delivered: testPairs.filter(row => row.status === 'delivered').length,
          needs_review: testPairs.filter(row => row.status === 'needs_review').length }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  return { pool: { connect: async () => client }, pairs, testPairs, writes };
}

function input() {
  return {
    sourceType: 'lark_homework',
    operationKey: 'scan-demo', appId: 'app-demo', tableId: 'table-demo',
    recordId: 'record-demo', docId: 'doc-demo',
    linkIndex: 2, classCode: 'IC2200', sourceModifiedAt: '2026-09-17T08:00:00.000Z',
    larkModifiedMs: 1789632000000,
    larkMeta: { classCode: 'IC2200', imageUrls: {
      1: 'https://example.test/chart-one', 2: '', 3: '', 4: 'https://example.test/chart-four',
    } },
    sourceMeta: { teacherNames: [] },
    documentKind: 'google_docs', verifiedMime: 'application/vnd.google-apps.document',
    expectedCount: 3, pairs: [1, 2, 4].map(essaySlot => ({
      essaySlot, taskType: essaySlot === 2 ? 'task_2' : 'task_1',
      topic: `Đề giả ${essaySlot}`,
      image: essaySlot === 2 ? '' : `https://example.test/chart-${essaySlot === 1 ? 'one' : 'four'}`,
      essay: `Bài giả ${essaySlot}`, trCcCheck: true,
    })),
  };
}

test('ba ô 1, 2, 4 tạo ba bàn giao; quét lại và sửa một ô không chấm lại ô khác', async () => {
  const { pool, pairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const first = await intake(input());
  assert.deepEqual(first.receipts.map(row => row.essaySlot), [1, 2, 4]);
  assert.ok(first.receipts.every(row => row.status === 'received'
    && /^[0-9a-f]{64}$/.test(row.revision) && row.handoffId));
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 3);
  assert.ok(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff'))
    .every(row => row.sql.includes("VALUES ($1,'intake','precheck',$2,now())")));
  const resolved = writes.filter(row => row.sql.includes('UPDATE writing_flow.source_issue'));
  assert.deepEqual(resolved.map(row => row.values[5]), [1, 2, 4]);
  assert.ok(resolved.every(row => row.sql.includes('essay_slot=$6')));
  const duplicate = await intake(input());
  assert.deepEqual(duplicate.receipts.map(row => row.status), ['existing', 'existing', 'existing']);
  assert.ok(duplicate.receipts.every(row => !row.handoffId));
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 3);
  const revised = input();
  revised.sourceModifiedAt = '2026-09-17T08:05:00.000Z';
  revised.pairs[2].essay = 'Bài giả 4 đã sửa';
  const third = await intake(revised);
  assert.deepEqual(third.receipts.map(row => row.status), ['existing', 'existing', 'received']);
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 4);
  assert.equal(pairs.filter(row => row.status === 'superseded').length, 1);
  const stale = await intake(input());
  assert.equal(stale.receipts[2].status, 'stale_read');
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 4);
  assert.equal(writes.some(row => row.values.some(value => typeof value === 'string' && value.includes('Bài giả'))), false);
});

test('đổi riêng cờ TR/CC tạo phiên bản mới dù file chưa đổi', async () => {
  const { pool, pairs } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  await intake(input());
  const changed = input();
  changed.pairs.forEach(pair => { pair.trCcCheck = false; });
  changed.larkModifiedMs += 1000;
  const result = await intake(changed);
  assert.deepEqual(result.receipts.map(row => row.status), ['received', 'received', 'received']);
  const lateOldRead = await intake(input());
  assert.deepEqual(lateOldRead.receipts.map(row => row.status),
    ['stale_read', 'stale_read', 'stale_read']);
  const changedBack = input();
  changedBack.larkModifiedMs += 2000;
  const back = await intake(changedBack);
  assert.deepEqual(back.receipts.map(row => row.status), ['received', 'received', 'received']);
  assert.equal(pairs.length, 9);
  assert.notEqual(back.receipts[0].pairId, result.receipts[0].pairId);
  assert.equal(pairs.filter(row => row.status === 'superseded').length, 6);
  const conflicting = input();
  conflicting.larkModifiedMs += 3000;
  conflicting.pairs[0].essay = 'Nội dung đã đổi nhưng timestamp Drive không đổi';
  await assert.rejects(intake(conflicting), error => error.code === 'SOURCE_VERSION_CONFLICT');
});

test('cờ khác nhưng cùng mốc sửa Lark bị chặn thay vì ghi đè', async () => {
  const { pool, pairs } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  await intake(input());
  const ambiguous = input();
  ambiguous.pairs.forEach(pair => { pair.trCcCheck = false; });
  await assert.rejects(intake(ambiguous),
    error => error.code === 'SOURCE_POLICY_VERSION_CONFLICT');
  await assert.rejects(intake({ ...ambiguous, larkModifiedMs: undefined }),
    error => error.code === 'LARK_MODIFIED_TIME_INVALID');
  assert.equal(pairs.length, 3);
});

test('bài Classroom đã cứu TR/CC không tạo cặp mới khi lượt quét mới chỉ đổi cờ chính sách', async () => {
  const { pool, pairs } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'google_classroom';
  delete source.larkMeta;
  delete source.larkModifiedMs;
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Classroom', image: '',
    essay: 'Bài Classroom', trCcCheck: false }];
  const first = await intake(source);
  assert.equal(first.receipts[0].status, 'received');
  pairs[0].trcc_required_override = true;
  const afterFix = structuredClone(source);
  afterFix.sourceModifiedAt = '2026-09-17T08:10:00.000Z';
  afterFix.pairs[0].trCcCheck = true;
  const second = await intake(afterFix);
  assert.equal(second.receipts[0].status, 'existing');
  assert.equal(second.receipts[0].pairId, first.receipts[0].pairId);
  assert.equal(pairs.length, 1);
});

test('MIME sai hoặc thiếu khóa mã hóa dừng trước khi mở transaction', async () => {
  const { pool, writes } = fakePool();
  const withoutKey = createWritingFlowIntake({ pool, encryptionKey: null });
  await assert.rejects(withoutKey(input()), error => error.code === 'WRITING_FLOW_ENCRYPTION_NOT_READY');
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  await assert.rejects(intake({ ...input(), verifiedMime: 'video/quicktime' }),
    error => error.code === 'FILE_MIME_MISMATCH');
  assert.equal(writes.length, 0);
});

test('mã hồ sơ giống nhau ở bảng Lark khác không ghi đè bài của bảng đầu', async () => {
  const { pool, pairs } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const first = await intake(input());
  const otherTable = { ...input(), tableId: 'table-other' };
  const second = await intake(otherTable);
  assert.ok(second.receipts.every(row => row.status === 'received'));
  assert.equal(pairs.length, 6);
  assert.equal(pairs.filter(row => row.status === 'superseded').length, 0);
  assert.notEqual(first.receipts[0].pairId, second.receipts[0].pairId);
});

test('bài mới lập chỉ mục tìm kiếm bằng dấu vân tay, không ghi nội dung rõ', async () => {
  const { pool, writes } = fakePool();
  await createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) })(input());
  const searchWrites = writes.filter(row => row.sql.includes('writing_flow.pair_search_token'));
  assert.equal(searchWrites.length, 3);
  assert.equal(searchWrites.every(row => row.values[1].every(token => Buffer.isBuffer(token)
    && token.length === 32)), true);
  assert.equal(searchWrites.some(row => JSON.stringify(row.values).includes('Bài giả')), false);
});

test('IC2288 không tạo bản ghi chấm dù có bài trong file', async () => {
  const { pool, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.classCode = 'ic2288';
  source.larkMeta.classCode = 'ic2288';
  const result = await intake(source);
  assert.equal(result.reason, 'CLASS_EXCLUDED');
  assert.equal(writes.length, 0);
});

test('không nhận lớp hoặc loại đề khác với bốn field homework', async () => {
  const { pool, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const wrongClass = input();
  wrongClass.larkMeta.classCode = 'IC9999';
  await assert.rejects(intake(wrongClass), error => error.code === 'LARK_CLASS_MISMATCH');
  const wrongTask = input();
  wrongTask.pairs[1].taskType = 'task_1';
  await assert.rejects(intake(wrongTask), error => error.code === 'LARK_TASK_TYPE_MISMATCH');
  assert.equal(writes.length, 0);
});

test('bài Test đã có link kết quả được ghi nhận đã giao và không tạo bàn giao chấm lại', async () => {
  const { pool, testPairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'term_test';
  source.sourceMeta = { teacherNames: [], displayName: 'Term test 1 khóa Chuyên sâu',
    testConfig: 'Term Test 1' };
  delete source.larkMeta;
  delete source.larkModifiedMs;
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test', image: '',
    essay: 'Bài Test đã chấm', trCcCheck: true, alreadyGraded: true }];
  const result = await intake(source);
  assert.equal(result.receipts[0].status, 'existing');
  assert.equal(result.receipts[0].historicalEvidence, true);
  assert.deepEqual(testPairs, [{ pairId: result.receipts[0].pairId, taskNumber: 2,
    status: 'delivered', historicalEvidence: true }]);
  assert.equal(writes.some(row => row.sql.includes('INSERT INTO writing_flow.handoff')), false);
  assert.equal(writes.some(row => row.sql.includes("SET status='delivered',finished_at=now()")), true);
  assert.equal(writes.some(row => row.sql.includes('evidence_status=CASE')), true);
  assert.equal(writes.some(row => row.sql.includes('$5::boolean')), true);
  assert.equal(writes.some(row => row.sql.includes('$2::int>0')), true);
  assert.equal(writes.some(row => row.sql.includes("jsonb_build_object('trCcSource',$16::text)")), true);
});

test('quét lại đúng bài Test đã có kết quả không xóa trạng thái và bằng chứng lịch sử', async () => {
  const { pool, testPairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'term_test';
  source.sourceMeta = { teacherNames: [], displayName: 'Term Test 1' };
  delete source.larkMeta;
  delete source.larkModifiedMs;
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề giả', image: '',
    essay: 'Bài giả đã có kết quả cũ', trCcCheck: true, alreadyGraded: true }];
  const first = await intake(source);
  assert.equal(testPairs[0].status, 'delivered');
  assert.equal(testPairs[0].historicalEvidence, true);
  const second = await intake(source);
  assert.equal(second.receipts[0].status, 'existing');
  assert.equal(second.receipts[0].pairId, first.receipts[0].pairId);
  assert.equal(testPairs.length, 1);
  assert.equal(testPairs[0].status, 'delivered');
  assert.equal(testPairs[0].historicalEvidence, true);
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 0);
});

// Nhận vào: cùng tài liệu Test xuất hiện ở hai bài tập Classroom khác nhau.
// Việc chính: lần nhận sau phải dừng trước AI, trong khi quét lại cùng nguồn vẫn idempotent.
// Trả ra: hai biên nhận nguồn, một bàn giao AI; nguồn trùng hiện ở Cần kiểm tra.
test('cùng Docs, ô và phiên bản Test ở hai nguồn không được chấm lần hai', async () => {
  const { pool, pairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'term_test';
  source.appId = 'google_classroom';
  source.sourceMeta = { teacherNames: [], displayName: 'Term Test 1' };
  delete source.larkMeta;
  delete source.larkModifiedMs;
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test', image: '',
    essay: 'Bài giả Test', trCcCheck: true, alreadyGraded: false }];
  const first = await intake(source);
  assert.equal(first.receipts[0].status, 'received');
  const sameSource = await intake(source);
  assert.equal(sameSource.receipts[0].status, 'existing');
  const otherAssignment = { ...source, recordId: 'record-other' };
  const duplicate = await intake(otherAssignment);
  assert.equal(duplicate.receipts[0].status, 'needs_review');
  assert.equal(duplicate.receipts[0].errorCode, 'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED');
  assert.notEqual(duplicate.receipts[0].pairId, first.receipts[0].pairId);
  assert.equal(pairs.length, 2);
  assert.equal(writes.some(row => row.sql.includes('INSERT INTO writing_flow.manual_review')
    && row.values[0] === duplicate.receipts[0].pairId), true);
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 1);
  const scanReceipt = pairs.find(row => row.source_record_id === otherAssignment.recordId
    && row.submission_revision === first.receipts[0].revision && row.status !== 'superseded');
  assert.equal(scanReceipt?.pair_id, duplicate.receipts[0].pairId);
});

// Nhận vào: cùng file và bài Test đến từ Classroom hoặc nút thêm thủ công.
// Việc chính: thử cả hai thứ tự nhận để nguồn đến sau không tạo lượt chấm mới.
// Trả ra: một bàn giao AI và một mục Cần kiểm tra; khi sai, test nêu thứ tự nguồn.
test('Classroom và file Test thủ công trùng nhau chỉ tạo một bàn giao ở cả hai thứ tự', async () => {
  for (const firstApp of ['google_classroom', 'manual']) {
    const { pool, pairs, writes } = fakePool();
    const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
    const source = input();
    source.sourceType = 'term_test';
    source.appId = firstApp;
    source.tableId = firstApp === 'manual' ? 'manual' : 'course-demo';
    source.recordId = firstApp === 'manual' ? 'manual-record' : 'assignment-record';
    source.sourceMeta = { teacherNames: [], displayName: 'Bài Test giả' };
    delete source.larkMeta;
    delete source.larkModifiedMs;
    source.expectedCount = 1;
    source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test giả',
      image: '', essay: 'Bài viết giả', trCcCheck: true, alreadyGraded: false }];

    const first = await intake(source);
    const otherApp = firstApp === 'manual' ? 'google_classroom' : 'manual';
    const secondSource = { ...source, appId: otherApp,
      tableId: otherApp === 'manual' ? 'manual' : 'course-demo',
      recordId: otherApp === 'manual' ? 'manual-record' : 'assignment-record' };
    const second = await intake(secondSource);
    assert.equal(first.receipts[0].status, 'received', firstApp);
    assert.equal(second.receipts[0].status, 'needs_review', firstApp);
    assert.equal(second.receipts[0].errorCode,
      'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED', firstApp);
    assert.equal(pairs.length, 2, firstApp);
    assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length,
      1, firstApp);
  }
});

// Nhận vào: hai hồ sơ giả độc lập cùng Docs/Task/phiên bản; thử điểm giống và khác.
// Việc chính: phân biệt tranh chấp điểm với một nguồn trùng thông thường.
// Trả ra mong đợi: giữ dấu đã giao của nguồn đầu, nguồn sau nêu đúng lý do, 0 AI.
// Khi lỗi: test ĐỎ chỉ rõ hợp đồng tiếp nhận chưa mang điểm/xuất xứ; còn cần test UI riêng.
test('D03: nguồn điểm lịch sử trái nhau phải báo mã tranh chấp riêng', async () => {
  for (const { secondScore, reportSha256, expectedCode } of [
    { secondScore: '7.0', reportSha256: 'a'.repeat(64),
      expectedCode: 'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED' },
    { secondScore: '6.0', reportSha256: 'a'.repeat(64),
      expectedCode: 'TEST_HISTORICAL_EVIDENCE_CONFLICT' },
    { secondScore: '7.0', reportSha256: 'b'.repeat(64),
      expectedCode: 'TEST_HISTORICAL_EVIDENCE_CONFLICT' },
  ]) {
    const { pool, pairs, writes } = fakePool();
    const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
    const source = input();
    source.sourceType = 'term_test';
    source.appId = 'google_classroom';
    source.tableId = 'course-demo';
    source.recordId = 'assignment-demo';
    source.sourceMeta = { teacherNames: [], displayName: 'Test giả' };
    delete source.larkMeta;
    delete source.larkModifiedMs;
    source.expectedCount = 1;
    source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test giả',
      image: '', essay: 'Bài Test giả', trCcCheck: true, alreadyGraded: true,
      historicalEvidence: { source: 'google_docs_result_link', sourceRef: source.docId,
        linkMethod: 'same_doc_task_revision', score: '7.0',
        reportSha256: 'a'.repeat(64) } }];

    const first = await intake(source);
    const other = structuredClone(source);
    other.appId = 'manual';
    other.tableId = 'manual';
    other.recordId = 'manual-record';
    other.classCode = 'MANUAL';
    other.pairs[0].historicalEvidence = {
      source: 'restored_legacy_result', sourceRef: '55555555-5555-4555-8555-555555555555',
      linkMethod: 'verified_record_bridge', score: secondScore, reportSha256 };
    const second = await intake(other);

    assert.equal(first.receipts[0].revision, second.receipts[0].revision);
    assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length,
      0, secondScore);
    assert.equal(second.receipts[0].status, 'needs_review', secondScore);
    assert.deepEqual(pairs.map(row => row.status), ['delivered', 'needs_review'], secondScore);
    assert.equal(second.receipts[0].errorCode, expectedCode, secondScore);
  }
});

// Nhận vào: bằng chứng legacy giả có mã bản ghi chưa nối với đúng Docs/Task/phiên bản.
// Việc chính: chặn trước khi tạo một pair hoặc handoff chấm mới.
// Trả ra: lỗi cầu nối chưa xác minh; nguồn đã giao đầu tiên vẫn nguyên.
test('D03: không nhận điểm legacy khi cầu nối tới bài Test chưa được xác minh', async () => {
  const { pool, pairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'term_test';
  source.appId = 'google_classroom';
  source.tableId = 'course-demo';
  source.recordId = 'assignment-demo';
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test giả', image: '',
    essay: 'Bài Test giả', trCcCheck: true, alreadyGraded: true }];
  delete source.larkMeta;
  delete source.larkModifiedMs;
  await intake(source);
  const other = structuredClone(source);
  other.appId = 'manual'; other.tableId = 'manual'; other.recordId = 'manual-record';
  other.classCode = 'MANUAL';
  other.pairs[0].historicalEvidence = { source: 'restored_legacy_result',
    sourceRef: '66666666-6666-4666-8666-666666666666',
    linkMethod: 'verified_record_bridge', score: '6.0' };
  await assert.rejects(intake(other), error => error.code === 'TEST_HISTORICAL_BRIDGE_UNVERIFIED');
  assert.deepEqual(pairs.map(row => row.status), ['delivered']);
  assert.equal(writes.some(row => row.sql.includes('INSERT INTO writing_flow.handoff')), false);
});

// Nhận vào: cùng file và bài viết đã được ghi qua nguồn Homework cũ.
// Việc chính: nguồn Test mới phải dừng trước AI dù cờ TR/CC tạo revision khác.
// Trả ra: nguồn Test ở Cần kiểm tra; lần chấm Homework cũ không bị đổi.
test('bài Test trùng nội dung đã vào nguồn Homework cũ dừng trước AI', async () => {
  const { pool, pairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const oldSource = input();
  oldSource.expectedCount = 1;
  oldSource.larkMeta.imageUrls[1] = '';
  oldSource.linkIndex = 1;
  oldSource.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề giả',
    image: '', essay: 'Bài giả từ nguồn cũ', trCcCheck: false }];
  const oldResult = await intake(oldSource);
  assert.equal(oldResult.receipts[0].status, 'received');

  const testSource = { ...oldSource, sourceType: 'term_test',
    appId: 'google_classroom', tableId: 'course-demo', recordId: 'assignment-demo',
    sourceMeta: { teacherNames: [], displayName: 'Term Test 1' },
    pairs: [{ ...oldSource.pairs[0], trCcCheck: true, alreadyGraded: false }] };
  delete testSource.larkMeta;
  delete testSource.larkModifiedMs;
  const testResult = await intake(testSource);
  assert.equal(testResult.receipts[0].status, 'needs_review');
  assert.equal(testResult.receipts[0].errorCode,
    'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED');
  assert.notEqual(oldResult.receipts[0].revision, testResult.receipts[0].revision);
  assert.equal(pairs.length, 2);
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 1);
});

// Nhận vào: cùng bài nằm ở ô khác sau khi một nguồn đổi cách đánh số ô.
// Việc chính: so dấu nội dung, không dựa duy nhất vào số thứ tự của ô.
// Trả ra: nguồn Test ở Cần kiểm tra và không thêm bàn giao AI.
test('bài Test trùng nội dung ở ô khác vẫn dừng trước AI', async () => {
  const { pool, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const oldSource = input();
  oldSource.expectedCount = 1;
  oldSource.pairs = [{ essaySlot: 2, taskType: 'task_2', topic: 'Đề giả',
    image: '', essay: 'Cùng một bài giả', trCcCheck: false }];
  const oldResult = await intake(oldSource);
  assert.equal(oldResult.receipts[0].status, 'received');
  const testSource = { ...oldSource, sourceType: 'term_test',
    appId: 'google_classroom', tableId: 'course-demo', recordId: 'assignment-demo',
    sourceMeta: { teacherNames: [], displayName: 'Term Test 1' },
    pairs: [{ ...oldSource.pairs[0], essaySlot: 1,
      trCcCheck: true, alreadyGraded: false }] };
  delete testSource.larkMeta;
  delete testSource.larkModifiedMs;
  const result = await intake(testSource);
  assert.equal(result.receipts[0].status, 'needs_review');
  assert.equal(result.receipts[0].errorCode,
    'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED');
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 1);
});

// Nhận vào: cùng Docs nhưng bài viết đã có phiên bản mới ở nguồn khác.
// Việc chính: khóa chống chấm trùng không được chặn một bài thực sự đã đổi.
// Trả ra: hai cặp và hai bàn giao độc lập; lỗi vẫn xuất hiện ở đúng nguồn.
test('cùng Docs nhưng phiên bản Test mới được tiếp nhận riêng', async () => {
  const { pool, pairs, writes } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  const source = input();
  source.sourceType = 'term_test';
  source.appId = 'google_classroom';
  source.sourceMeta = { teacherNames: [], displayName: 'Term Test 1' };
  delete source.larkMeta;
  delete source.larkModifiedMs;
  source.expectedCount = 1;
  source.pairs = [{ essaySlot: 1, taskType: 'task_2', topic: 'Đề Test', image: '',
    essay: 'Bài giả Test', trCcCheck: true, alreadyGraded: false }];
  const first = await intake(source);
  const revised = { ...source, recordId: 'record-other',
    sourceModifiedAt: '2026-09-17T09:00:00.000Z',
    pairs: [{ ...source.pairs[0], essay: 'Bài giả Test đã sửa nội dung' }] };
  const second = await intake(revised);
  assert.equal(second.receipts[0].status, 'received');
  assert.notEqual(first.receipts[0].revision, second.receipts[0].revision);
  assert.equal(pairs.length, 2);
  assert.equal(writes.filter(row => row.sql.includes('INSERT INTO writing_flow.handoff')).length, 2);
});

function overlap(sourceType, { essay = 'Bài gốc', essaySlot = 1, classCode = 'FAKE67',
    docId = 'doc-demo', alreadyGraded = false, trCcCheck = true } = {}) {
  const request = input();
  delete request.larkMeta;
  delete request.larkModifiedMs;
  return { ...request, sourceType, docId, classCode, appId: 'google_classroom',
    recordId: 'assignment-' + sourceType, expectedCount: 1,
    pairs: [{ essaySlot, taskType: 'task_2', topic: 'Đề giả', image: '', essay, alreadyGraded, trCcCheck }] };
}

for (const first of ['term_test', 'google_classroom']) {
  test('Trùng Writing 67, giữ nguồn đầu ' + first + ' và chỉ đối soát nguồn sau', async () => {
    const { pool, pairs, writes } = fakePool();
    const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
    const second = first === 'term_test' ? 'google_classroom' : 'term_test';
    const original = overlap(first), later = overlap(second, { trCcCheck: false });
    assert.equal((await intake(original)).receipts[0].status, 'received');
    const receipt = (await intake(later)).receipts[0];
    assert.equal(receipt.status, 'needs_review');
    assert.equal(receipt.errorCode, 'TEST_DOCUMENT_PAIR_ALREADY_REGISTERED');
    assert.equal((await intake(later)).receipts[0].pairId, receipt.pairId);
    assert.equal((await intake(original)).receipts[0].status, 'existing');
    assert.deepEqual(pairs.map(p => p.status), ['received', 'needs_review']);
    assert.equal(writes.filter(w => w.sql.includes('INSERT INTO writing_flow.handoff')).length, 1);
    assert.equal(writes.filter(w => w.sql.includes('INSERT INTO writing_flow.manual_review')).length, 1);
  });
}

test('Giữ dấu đã chấm khi sửa Test, không chấm lại khi Classroom nhận cùng bản sửa', async () => {
  const {pool,pairs,writes} = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  await intake(overlap('term_test', {alreadyGraded:true}));
  const changed = overlap('term_test', {essay:'Đã sửa',alreadyGraded:true});
  changed.sourceModifiedAt = '2026-09-17T09:00:00.000Z';
  assert.equal((await intake(changed)).receipts[0].historicalEvidence, true);
  assert.equal((await intake(overlap('google_classroom',{essay:'Đã sửa'}))).receipts[0].status,'needs_review');
  assert.deepEqual(pairs.map(p => p.status), ['superseded','delivered','needs_review']);
  assert.equal(writes.filter(w => w.sql.includes('INSERT INTO writing_flow.handoff')).length,0);
});

for (const [name,other] of Object.entries({
  classCode:{classCode:'OTHER'}, essay:{essay:'Khác'}, essaySlot:{essaySlot:2}, docId:{docId:'another'}
})) test('Classroom độc lập khi khác ' + name, async () => {
  const { pool } = fakePool();
  const intake = createWritingFlowIntake({ pool, encryptionKey: '11'.repeat(32) });
  await intake(overlap('term_test'));
  assert.equal((await intake(overlap('google_classroom', other))).receipts[0].status,'received');
});
