import assert from 'node:assert/strict';
import test from 'node:test';
import { createK67ProductAdapters, findK67SpeakingCodes } from '../src/reading-listening67/classroom-cta-adapters.js';
import { createK67MultiSpeakingCta } from '../src/reading-listening67/classroom-cta-speaking-multi.js';
import { createK67SpeakingCta } from '../src/reading-listening67/classroom-cta-speaking.js';
import { createClassroomCtaProcessor } from '../src/reading-listening67/classroom-cta-pipeline.js';

const code1 = '67-speaking-ta_vat_gioi_thieu_mieu_ta-clone';
const code2 = '67-speaking-ta_vat_mieu_ta_chuc_nang_what_if-clone';
const anchor = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP SPEAKING';
const id = 'qa_document_multi_speaking';
const classroom = { courseId: '123', courseworkId: '456', classCode: 'QA225-DOCS-K67', studentId: '789', submissionId: '000' };
const available = { [code1]: 13, [code2]: 14 };
const makeUrl = (code, lesson = available[code]) => 'https://tranhoangduc90.github.io/izone-ai-team-pages/speaking-homework/lesson-'
  + lesson + '.html?assignmentCode=' + code + '&class=QA225-DOCS-K67';
function fixture({ invalid = false, conflict = false, nested = false, personal = {} } = {}) {
  let start = 1;
  const para = (text, url) => {
    const run = { startIndex: start, textRun: { content: text + '\n', textStyle: url ? { link: { url } } : {} } };
    start += run.textRun.content.length;
    return { paragraph: { elements: [run] } };
  };
  const box = (...content) => ({ table: { tableRows: [{ tableCells: [{ content }] }] } });
  const readyAnchor = para(anchor,personal[code1]);
  const cell = { content: [
    nested ? box(readyAnchor) : readyAnchor, para(''), para(code1), para('TÌNH TRẠNG NỘP BÀI SPEAKING'),
    para('NHẤN VÀO ĐÂY ĐỂ',personal[code2]), para('LUYỆN TẬP SPEAKING', conflict ? makeUrl(code1) : personal[code2]),
    ...(invalid ? [para('Một nội dung khác')] : []), para(code2),
    para('NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING', 'https://example.test/listening'),
  ] };
  return { documentId: id, revisionId: 'rev1', tabs: [{ tabProperties: { tabId: 't.0' },
    documentTab: { body: { content: [{ table: { tableRows: [{ tableCells: [cell] }] } }] } } }] };
}
function harness(initial, { roster = input => ({ ...input, lesson: available[input.assignmentCode], assignmentStatus: 'open' }) } = {}) {
  let doc = initial;
  const received = [];
  function runs(value) {
    if (value?.paragraph) return value.paragraph.elements;
    return value && typeof value === 'object' ? Object.values(value).flatMap(runs) : [];
  }
  const links = () => runs(doc.tabs).map(run => run.textRun.textStyle.link?.url);
  const docs = {
    async read() { return structuredClone(doc); },
    async write(docId, plan) {
      assert.equal(docId, id);
      assert.equal(plan.revisionId, doc.revisionId);
      doc = structuredClone(doc);
      doc.revisionId += 'a';
      for (const { updateTextStyle: u } of plan.requests) {
        const run = runs(doc.tabs).find(x => x.startIndex === u.range.startIndex);
        assert(run);
        assert(run.textRun.content.trim().length === u.range.endIndex-u.range.startIndex);
        run.textRun.textStyle = u.textStyle;
      }
      received.push(plan.requests.length);
    },
  };
  const service = createK67SpeakingCta({ api: { roster }, docs });
  const calls = [];
  const absent = async () => ({ documentId: id, status: 'not_applicable' });
  const adapters = createK67ProductAdapters({ readDocument: docs.read, speaking: service.event, speakingMulti: service.multi,
    readingPractice: absent, readingHomework: absent, listeningHomework: absent, legacy: absent,
    async listeningPractice() { calls.push('listening'); return { documentId: id, status: 'verified' }; } });
  const run = createClassroomCtaProcessor({ store: {
    sourceCtaState: async () => ({ shouldProcess: true }),
    sourceCtaResult: async x => ({ saved: true, documentId: id, changed: 1, state: x.state }),
  }, adapters, verifyProof: async () => [], ownsScope: async () => true, lockDocument: async (_, f) => f(),
  prepare: async () => ({ initialDocument: await docs.read(), speakingCodes: findK67SpeakingCodes(await docs.read()) }) });
  return { docs, links, received, calls, run: () => run({ source: { documentId: id, classroom }, dispatchToken: 'token' }) };
}
test('two Speaking links use their own codes; Listening still runs; replay makes no write', async () => {
  const start = fixture({ nested: true });
  assert.deepEqual(findK67SpeakingCodes(start), [code1, code2]);
  const h = harness(start);
  assert.equal((await h.run()).state, 'ready');
  assert.deepEqual(h.received,[3]);
  assert.deepEqual(h.links().filter(Boolean),[makeUrl(code1), makeUrl(code2), makeUrl(code2), 'https://example.test/listening']);
  assert.equal((await h.run()).state, 'ready');
  assert.deepEqual(h.received,[3]);
  assert.deepEqual(h.calls,['listening','listening']);
});
test('a missing or conflicting Speaking anchor leaves Listening verified and preserves the good Speaking link', async () => {
  for (const shape of [{ invalid: true }, { conflict: true }]) {
    const h = harness(fixture(shape));
    const outcome = await h.run();
    assert.notEqual(outcome.state,'ready');
    assert.equal(outcome.proof.find(x => x.product === 'listening_practice')?.status, 'verified');
    assert.deepEqual(h.received,[1]);
    assert.equal(h.links()[0], makeUrl(code1));
    assert(h.links().includes('https://example.test/listening'));
    assert(!h.links().includes(makeUrl(code2)));
  }
});
test('roster must confirm each exact code and the expected class', async () => {
  const h = harness(fixture(), { roster: ({ assignmentCode, classCode }) => ({ assignmentCode,
    classCode: assignmentCode === code2 ? 'ANOTHER' : classCode, lesson: available[assignmentCode], assignmentStatus: 'open' }) });
  assert.notEqual((await h.run()).state,'ready');
  assert.deepEqual(h.received,[1]);
  assert.deepEqual(h.calls,['listening']);
});

test('the 15-minute lane verifies existing Google links and uses the name picker for other Speaking cards', async () => {
  const version='a'.repeat(64);
  const personal=Object.fromEntries([code1,code2].map(code=>{
    const url=new URL(makeUrl(code));
    url.search=new URLSearchParams({documentId:id,assignmentCode:code,contentVersion:version,classroomHomework:'1'});
    return [code,url.href];
  }));
  let document=fixture({nested:true,personal:{[code1]:personal[code1]}});
  const calls=[];
  let writes=0;
  const adapter=createK67MultiSpeakingCta({
    docs:{read:async()=>document,async write(_,plan){
      writes++;
      assert.equal(plan.requests.length,2);
      assert.ok(plan.requests.every(request=>request.updateTextStyle.textStyle.link.url===makeUrl(code2)));
      document=fixture({nested:true,personal:{[code1]:personal[code1],[code2]:makeUrl(code2)}});
    }},
    api:{async roster(input){
      assert.equal(input.assignmentCode,code2);
      return {...input,lesson:14,assignmentStatus:'open'};
    }},
    isKnownCode:()=>true,log:()=>{},
    nativeInventory:{
      async verifyCopy(event,code,digest) {
        assert.equal(event.doc_id,id);
        assert.equal(digest,version);
        calls.push(code);
        return {url:personal[code]};
      },
    },
  });
  const event={doc_id:id,class_name:classroom.classCode};
  const context={assertOwnership:async()=>{}};
  const expected=[{code:code1,url:personal[code1]},{code:code2,url:makeUrl(code2)}];
  assert.deepEqual((await adapter(event,[code1,code2],context)).targets,expected);
  assert.deepEqual((await adapter(event,[code1,code2],context)).targets,expected);
  assert.equal(writes,1);
  assert.deepEqual(calls,[code1,code1]);
});
