import assert from 'node:assert/strict';
import test from 'node:test';
import { createK67LegacyCta } from '../src/reading-listening67/classroom-cta-legacy.js';

const documentId = 'fixture_document_123456789012345';
const old = 'NHẤN VÀO ĐÂY ĐỂ CHẤM BÀI NGAY';
const practice = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING';
const code = '67-practice-reading_c19_t4_p2_deep_sea_mining';
const event = { doc_id: documentId, class_name: 'IC2353' };
const context = { async assertOwnership() {} };

function makeDocument(rows) {
  let at = 1;
  const content = rows.map(text => {
    const value = text + '\n';
    const run = { startIndex: at, endIndex: at + value.length, textRun: { content: value, textStyle: { bold: true } } };
    at = run.endIndex;
    return { paragraph: { elements: [run] } };
  });
  return { documentId, revisionId: 'r1', tabs: [{ tabProperties: { tabId: 't.1' },
    documentTab: { body: { content } } }] };
}

function harness(rows, { changeOtherStyle = false, loseAck = false, personalProof, existingPersonalLink } = {}) {
  let current = makeDocument(rows);
  if (existingPersonalLink) {
    const run=current.tabs[0].documentTab.body.content[0].paragraph.elements[0];
    Object.assign(run.textRun.textStyle,{link:{url:existingPersonalLink},underline:false,
      foregroundColor:{color:{rgbColor:{red:1,green:1,blue:1}}}});
  }
  const writes = [];
  const units = new Set();
  const entryUrl = 'https://tranhoangduc90.github.io/izone-ai-team-pages/reading-practice/?' + new URLSearchParams({
    lesson: code, mode: 'student', class: event.class_name, documentId,
  });
  const docs = {
    async read(id) { assert.equal(id, documentId); return structuredClone(current); },
    async write(id, plan) {
      assert.equal(id, documentId);
      assert.equal(plan.revisionId, current.revisionId);
      writes.push(plan.requests.length);
      const content = current.tabs[0].documentTab.body.content;
      for (const request of plan.requests) {
        const { range, textStyle, fields } = request.updateTextStyle;
        assert.equal(range.tabId, 't.1');
        const entry = content.find(row => row.paragraph.elements.some(run =>
          run.startIndex <= range.startIndex && run.endIndex >= range.endIndex));
        const [run] = entry.paragraph.elements.filter(run =>
          run.startIndex <= range.startIndex && run.endIndex >= range.endIndex);
        const text = run.textRun.content;
        const from = range.startIndex - run.startIndex, to = range.endIndex - run.startIndex;
        const style = { ...run.textRun.textStyle };
        for (const field of fields.split(',')) {
          if (Object.hasOwn(textStyle, field)) style[field] = textStyle[field];
          else delete style[field];
        }
        const parts = [];
        const part = (start, end, ownStyle) => {
          if (end > start) parts.push({ startIndex: run.startIndex + start, endIndex: run.startIndex + end,
            textRun: { content: text.slice(start, end), textStyle: ownStyle } });
        };
        part(0, from, run.textRun.textStyle);
        part(from, to, style);
        const trailing = textStyle.link && text[to] === '\n'
          ? { ...run.textRun.textStyle, foregroundColor: style.foregroundColor } : run.textRun.textStyle;
        part(to, text.length, trailing);
        entry.paragraph.elements.splice(entry.paragraph.elements.indexOf(run), 1, ...parts);
      }
      if (changeOtherStyle) content.at(-1).paragraph.elements[0].textRun.textStyle.bold = false;
      current.revisionId = 'r' + (1 + writes.length);
      if (loseAck) throw Error('write committed before the response was lost');
    },
  };
  const register = async (received, destination) => {
    assert.equal(received, event);
    units.add(destination.assignmentCode);
    return { ...destination, ok: true, documentId, unitId: 'unit:' + destination.assignmentCode };
  };
  const adapter = createK67LegacyCta({
    docs, register,
    async practiceProof() { return personalProof ?? { documentId, status: 'verified', code, entryUrl }; },
  });
  return { adapter, writes, units, current: () => current };
}

test('giữ ba vùng đúng lớp và đúng bài, kiểm readback khi mất ACK và ghi 0 khi replay', async () => {
  const h = harness([practice, code, old, '67-reading-01', old, '67-listening-02', 'Văn bản ngoài CTA'], { loseAck: true });
  assert.equal((await h.adapter(event, context)).status, 'verified');
  assert.deepEqual(h.writes, [6]);
  assert.deepEqual([...h.units], ['67-reading-01', '67-listening-02']);
  const revision = h.current().revisionId;
  assert.equal((await h.adapter(event, context)).status, 'verified');
  assert.deepEqual(h.writes, [6]);
  assert.equal(h.current().revisionId, revision);
});

test('bài mã sai cần đối soát và giữ nút còn lại đi tiếp', async () => {
  const h = harness([old, '67-reading-01', old, 'mã không hợp lệ']);
  assert.deepEqual(await h.adapter(event, context), {
    documentId, status: 'review', errorCode: 'CTA_2_ASSIGNMENT_CODE_INVALID',
  });
  assert.deepEqual(h.writes, [2]);
  assert.deepEqual([...h.units], ['67-reading-01']);
});

test('đọc lại chặn cả thay đổi style ngoài CTA dù hyperlink hợp lệ', async () => {
  const h = harness([practice, code, 'Văn bản ngoài CTA'], { changeOtherStyle: true });
  await assert.rejects(h.adapter(event, context), { code: 'CTA_LEGACY_CONTENT_OR_STYLE_CHANGED' });
});

test('Legacy K67 và proof Reading cùng nhận nhãn tách đoạn, đọc lại đúng link và 0 ghi khi lặp', async () => {
  const first='NHẤN VÀO',rest=label=>label.slice(first.length+1);
  const h=harness([first,rest(practice),code,first,rest(old),'67-reading-01',old,'67-listening-02','Ghi chú']);
  const firstResult=await h.adapter(event,context);
  assert.equal(firstResult.status,'verified');
  assert.equal(firstResult.entryUrls.length,3);
  assert.deepEqual(h.writes,[10]);
  assert.deepEqual([...h.units],['67-reading-01','67-listening-02']);
  const revision=h.current().revisionId;
  const secondResult=await h.adapter(event,context);
  assert.deepEqual(secondResult,firstResult);
  assert.deepEqual(h.writes,[10]);
  assert.equal(h.current().revisionId,revision);
});

test('Legacy K67 nút tách đoạn có mã sai chặn cả ghi và đăng ký', async () => {
  const first='NHẤN VÀO',rest=old.slice(first.length+1);
  const h=harness([first,rest,'67-listening-02-sai-ma']);
  assert.deepEqual(await h.adapter(event,context),{
    documentId,status:'review',errorCode:'CTA_1_ASSIGNMENT_CODE_INVALID',
  });
  assert.deepEqual(h.writes,[]);
  assert.equal(h.units.size,0);
});

test('Legacy K67 nút tách đoạn có hai URL khác nhau giữ nguyên Docs', async () => {
  const first='NHẤN VÀO',rest=old.slice(first.length+1);
  const h=harness([first,rest,'67-listening-02']);
  const [a,b]=h.current().tabs[0].documentTab.body.content;
  a.paragraph.elements[0].textRun.textStyle.link={url:'https://example.test/one'};
  b.paragraph.elements[0].textRun.textStyle.link={url:'https://example.test/two'};
  assert.deepEqual(await h.adapter(event,context),{
    documentId,status:'review',errorCode:'CTA_1_LINK_CONFLICT',
  });
  assert.deepEqual(h.writes,[]);
  assert.equal(h.units.size,0);
});


test('reads a verified personal Reading CTA without registering or writing it again', async()=>{
  const entryUrl='https://tranhoangduc90.github.io/izone-ai-team-pages/reading-practice/?'
    + new URLSearchParams({assignmentCode:code,documentId})+'#login?entry='+ 'A'.repeat(43);
  const uuid='12345678-1234-4234-8234-123456789012';
  const proof={documentId,status:'verified',code,entryMode:'homework',entryUrl,
    bindingId:uuid,assignmentId:uuid,studentRef:uuid};
  const h=harness([practice,code,'Elsewhere'],{personalProof:proof,existingPersonalLink:entryUrl});
  assert.equal((await h.adapter(event,context)).status,'verified');
  assert.equal((await h.adapter(event,context)).status,'verified');
  assert.deepEqual(h.writes,[]);
  assert.equal(h.units.size,0);
  for (const bad of [
    {...proof,entryUrl:entryUrl.replace(documentId,'another_document_1234567890')},
    {...proof,entryUrl:entryUrl.replace(code,'other')},
    {...proof,bindingId:null},
    {...proof,entryMode:'shared'},
  ]) {
    const badRun=harness([practice,code],{personalProof:bad,existingPersonalLink:entryUrl});
    await assert.rejects(badRun.adapter(event,context),{code:'READING_CTA_OWNER_LINK_MISMATCH'});
    assert.deepEqual(badRun.writes,[]);
  }
  const absent=harness([practice,code],{personalProof:proof});
  await assert.rejects(absent.adapter(event,context),{code:'READING_CTA_PERSONAL_NOT_READ_BACK'});
  assert.deepEqual(absent.writes,[]);
});

test('two Reading check-now cards and one Listening card use separate links',async()=>{
  const h=harness([old,'67-reading-01',old,'67-reading-02',old,'67-listening-01','Giữ nguyên phần ngoài nút']);
  const first=await h.adapter(event,context);
  assert.equal(first.status,'verified');
  assert.deepEqual(first.entryUrls.map(url=>new URL(url).searchParams.get('assignmentCode')),
    ['67-reading-01','67-reading-02','67-listening-01']);
  assert.deepEqual([...h.units],['67-reading-01','67-reading-02','67-listening-01']);
  assert.deepEqual(await h.adapter(event,context),first);
  assert.deepEqual(h.writes,[6]);
});
test('a duplicate and a different existing link leave unrelated cards usable',async()=>{
  const h=harness([old,'67-reading-01',old,'67-reading-01',old,'67-reading-02',old,'67-listening-02']);
  const conflicting=h.current().tabs[0].documentTab.body.content[4].paragraph.elements[0].textRun;
  conflicting.textStyle.link={url:'https://example.test/existing'};
  const outcome=await h.adapter(event,context);
  assert.equal(outcome.status,'review');
  assert.match(outcome.errorCode,/CTA_ASSIGNMENT_CODE_DUPLICATE_67_READING_01/);
  assert.match(outcome.errorCode,/CTA_3_LINK_CONFLICT/);
  assert.deepEqual([...h.units],['67-listening-02']);
  assert.equal(conflicting.textStyle.link.url,'https://example.test/existing');
  assert.deepEqual(h.writes,[2]);
});

test('legacy reads a verified Classroom Reading link and refuses a different or absent binding', async () => {
  const bindingId = '12345678-1234-4234-8234-123456789012';
  const entryUrl = 'https://tranhoangduc90.github.io/izone-ai-team-pages/reading-practice/?'
    + new URLSearchParams({ lesson: code }) + '#classroom=' + bindingId;
  const personalProof = { documentId, status: 'verified', code, entryMode: 'classroom', entryUrl, bindingId };
  const verified = harness([practice, code, 'Giữ nguyên'], { personalProof, existingPersonalLink: entryUrl });
  assert.deepEqual(await verified.adapter(event, context), { documentId, status: 'verified', entryUrls: [entryUrl] });
  assert.equal((await verified.adapter(event, context)).status, 'verified');
  assert.deepEqual(verified.writes, []);
  const absent = harness([practice, code], { personalProof });
  await assert.rejects(absent.adapter(event, context), { code: 'READING_CTA_PERSONAL_NOT_READ_BACK' });
  const other = harness([practice, code], {
    personalProof: { ...personalProof, bindingId: '87654321-4321-4234-8234-123456789012' },
    existingPersonalLink: entryUrl,
  });
  await assert.rejects(other.adapter(event, context), { code: 'READING_CTA_OWNER_LINK_MISMATCH' });
  assert.deepEqual(other.writes, []);
  assert.deepEqual(absent.writes, []);
});

test('Hai nút Chấm ngay có chữ khác nhau vẫn ghép theo mã',async()=>{
  const h=harness(['Chấm Reading','67-reading-01','Chấm Listening','67-listening-01','Giữ nguyên']);
  const content=h.current().tabs[0].documentTab.body.content;
  for(const i of [0,2]){
    const {paragraph}=content[i];
    paragraph.paragraphStyle={alignment:'CENTER'};
    paragraph.elements[0].textRun.textStyle.foregroundColor={color:{rgbColor:{red:1,green:1,blue:1}}};
  }
  const first=await h.adapter(event,context);
  assert.deepEqual(first.entryUrls.map(url=>new URL(url).searchParams.get('assignmentCode')),
    ['67-reading-01','67-listening-01']);
  assert.equal((await h.adapter(event,context)).status,'verified');
  assert.deepEqual(h.writes,[4]);
});
