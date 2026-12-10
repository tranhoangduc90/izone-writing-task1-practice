import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyK67FinalProof } from '../src/reading-listening67/classroom-cta-stack.js';

const docId = 'fixture_document_123456789012345', classCode = 'IC2353';
const pages = 'https://tranhoangduc90.github.io/izone-ai-team-pages/';
const readingCode = '67-practice-reading_fixture';
const listeningCode = '67-practice-listening_fixture';
const exact = pages + 'speaking-homework/?documentId=' + docId;
const rawReading = pages + 'reading-practice/?documentId=' + docId + '&assignmentCode=' + readingCode + '#demo?entry=fake';
const rawListening = pages + 'listening-practice/?documentId=' + docId + '&assignmentCode=' + listeningCode + '#demo?entry=fake';

test('đọc lại link native, kể cả Reading cũ thiếu URL trong ACK và Listening thêm query', async () => {
  const context = { source: { documentId: docId, classroom: { classCode } }, nativeReceipts: new Map([
    ['reading_practice', { code: readingCode }],
    ['listening_practice', { code: listeningCode, entryUrl: rawListening.replace('#', '&class=IC2353&mode=student#') }],
    ['speaking', { entryUrl: exact }],
  ]) };
  let urls = [rawReading, rawListening, exact];
  const verify = verifyK67FinalProof({ async read() {
    return { documentId: docId, revisionId: 'fixture-r1',
      body: urls.map(url => ({ textRun: { textStyle: { link: { url } } } })) };
  } });
  const proof = [...context.nativeReceipts.keys()].map(product => ({ product, status: 'verified' }));
  assert.deepEqual(await verify(context, proof), []);
  urls = [rawReading.replace(docId, 'wrong_document'), rawListening.replace('#', '&class=IC2340#')];
  assert.deepEqual(await verify(context, proof), ['reading_practice', 'listening_practice', 'speaking']);
});

test('đọc lại bốn CTA Lesson 11 phát hiện hai link Reading đổi chỗ', async () => {
  const materials = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
  const cards = [
    ['reading_homework', 'READING', materials, pages + 'reading-homework/?documentId=' + docId],
    ['reading_practice', 'READING', readingCode, rawReading],
    ['listening_practice', 'LISTENING', listeningCode, rawListening],
    ['speaking', 'SPEAKING', '67-speaking-paraphrase', exact],
  ];
  const nativeReceipts = new Map(cards.map(([product, , code, entryUrl]) => [product, { code, entryUrl }]));
  const proof = cards.map(([product]) => ({ product, documentId: docId, status: 'verified' }));
  const context = { nativeReceipts, source: { documentId: docId, classroom: { classCode } } };
  let index = 1;
  const run = (content, url) => {
    const startIndex = index;
    index += content.length;
    return { startIndex, endIndex: index, textRun: { content, textStyle: url ? { link: { url } } : {} } };
  };
  const paragraph = (...elements) => ({ paragraph: { elements } });
  const paragraphs = cards.flatMap(([, skill, code, url]) => [
    paragraph(run('NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP ' + skill, url), run('\n')),
    paragraph(run(code + '\n')),
  ]);
  const document = { documentId: docId, revisionId: 'fixture-r1', tabs: [
    { tabProperties: { tabId: 'fixture-tab' }, documentTab: { body: { content: paragraphs } } },
  ] };
  const verify = verifyK67FinalProof({ read: async () => document });
  assert.deepEqual(await verify(context, proof), []);
  const first = paragraphs[0].paragraph.elements[0].textRun.textStyle;
  const second = paragraphs[2].paragraph.elements[0].textRun.textStyle;
  [first.link, second.link] = [second.link, first.link];
  assert.deepEqual(await verify(context, proof), ['reading_homework', 'reading_practice']);
});

test('đọc lại tất cả bản ghi của cùng sản phẩm và bắt đúng mã bị đổi link', async () => {
  const first={code:readingCode,entryUrl:rawReading};
  const second={code:readingCode+'_second',entryUrl:rawReading.replace(readingCode,readingCode+'_second')};
  const targets=[first,second];
  let next=1;
  const run=(content,link)=>{
    const startIndex=next;
    next+=content.length;
    return{startIndex,endIndex:next,textRun:{content,textStyle:link?{link:{url:link}}:{}}};
  };
  const paragraph=(...elements)=>({paragraph:{elements}});
  const content=targets.flatMap(({code,entryUrl})=>[
    paragraph(run('NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING',entryUrl),run('\n')), paragraph(run(code+'\n')),
  ]);
  const document={documentId:docId,revisionId:'fixture',tabs:[{tabProperties:{tabId:'fixture'},
    documentTab:{body:{content}}}]};
  const context={source:{documentId:docId,classroom:{classCode}},nativeReceipts:new Map([['reading_practice',{targets}]])};
  const verify=verifyK67FinalProof({read:async()=>document});
  const proof=[{product:'reading_practice',status:'verified'}];
  assert.deepEqual(await verify(context,proof),[]);
  content[2].paragraph.elements[0].textRun.textStyle.link.url=first.entryUrl;
  assert.deepEqual(await verify(context,proof),['reading_practice']);
});
