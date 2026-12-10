import { isDeepStrictEqual } from 'node:util';
import { ctaParagraphsEndingAt, structuredButtonParts } from './web-homework-docs.js';

const legacyAnchor = 'NHẤN VÀO ĐÂY ĐỂ CHẤM BÀI NGAY';
const practiceAnchor = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING';
const practiceCodes = [
  '67-practice-reading_matching_names_sentence_endings_mcq',
  '67-practice-reading_c19_t4_p2_deep_sea_mining',
  '67-practice-reading_c20_t3_p1_frozen_food',
  '67-practice-reading_c21_t1_full_test',
  '67-practice-reading_c21_t2_full_test',
  '67-practice-reading_c21_t3_full_test',
];
const root = 'https://tranhoangduc90.github.io/izone-ai-team-pages/';
const styleKeys = ['link', 'foregroundColor', 'underline'];

function requireLegacy(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function walkDocument(doc) {
  const paragraphs = [];
  function read(items, tabId, parents = []) {
    let flow = {};
    for (const item of items || []) {
      if (item.paragraph) {
        const runs = item.paragraph.elements || [];
        const raw = runs.map(run => run.textRun?.content || '').join('');
        const plain = runs.every(run => typeof run.textRun?.content === 'string');
        paragraphs.push({ raw, text: raw.trim(), tabId, parents, runs, flow: plain ? flow : null, series:items, item });
        if (!plain) flow = {};
        continue;
      }
      flow = {};
      for (const row of item.table?.tableRows || []) {
        for (const cell of row.tableCells || []) read(cell.content, tabId, [...parents, { table: item.table, cell }]);
      }
    }
  }
  function tabs(list) {
    for (const tab of list || []) {
      requireLegacy(tab.tabProperties?.tabId, 'CTA_LEGACY_TAB_MISSING');
      read(tab.documentTab?.body?.content, tab.tabProperties.tabId);
      tabs(tab.childTabs);
    }
  }
  if (doc.tabs?.length) tabs(doc.tabs);
  else read(doc.body?.content, null);
  return paragraphs;
}

function currentStyle(style, url) {
  const rgb = style?.foregroundColor?.color?.rgbColor;
  return style?.link?.url === url && style?.underline !== true && rgb?.red === 1 && rgb.green === 1 && rgb.blue === 1;
}

function linkFor(paragraph, url, offset, finish) {
  const existing = new Set();
  let position = 0, startIndex = null, endIndex = null, correct = true;
  for (const run of paragraph.runs) {
    const text = run.textRun?.content ?? '';
    const left = Math.max(position, offset), right = Math.min(position + text.length, finish);
    if (right > left) {
      requireLegacy(Number.isInteger(run.startIndex) && run.startIndex >= 1
        && run.endIndex === run.startIndex + text.length, 'CTA_LEGACY_RANGE_INVALID');
      const from = run.startIndex + left - position;
      requireLegacy(endIndex === null || endIndex === from, 'CTA_LEGACY_RANGE_INVALID');
      startIndex ??= from;
      endIndex = from + right - left;
      const current = run.textRun.textStyle?.link?.url;
      if (current) existing.add(current);
      correct &&= currentStyle(run.textRun.textStyle, url);
    }
    position += text.length;
  }
  requireLegacy(startIndex !== null && endIndex - startIndex === finish - offset, 'CTA_LEGACY_RANGE_INVALID');
  const range = { startIndex, endIndex, ...(paragraph.tabId ? { tabId: paragraph.tabId } : {}) };
  const following = paragraph.runs.find(run =>
    run.startIndex <= endIndex && run.endIndex > endIndex && run.textRun?.content[endIndex - run.startIndex] === '\n');
  // Google also changes the paragraph terminator's color when the link reaches the end of its text.
  const terminator = following && { updateTextStyle: {
    range: { ...range, startIndex: endIndex, endIndex: endIndex + 1 },
    fields: 'foregroundColor',
    textStyle: following.textRun.textStyle?.foregroundColor
      ? { foregroundColor: following.textRun.textStyle.foregroundColor } : {},
  } };
  return { range, url, correct, existing, terminator, request: { updateTextStyle: {
    range, fields: styleKeys.join(','), textStyle: {
      link: { url }, underline: false, foregroundColor: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } },
    },
  } } };
}

function linksFor(paragraphs, url) {
  const links = [];
  for (const paragraph of paragraphs) {
    for (const span of paragraph.raw.matchAll(/[^\r\n\v\u2028\u2029]+/gu)) {
      const text = span[0].trim();
      if (!text) continue;
      const start = span.index + span[0].length - span[0].trimStart().length;
      links.push(linkFor(paragraph, url, start, start + text.length));
    }
  }
  requireLegacy(new Set(links.flatMap(link => [...link.existing])).size <= 1, 'CTA_LEGACY_LINK_CONFLICT');
  return links;
}

const normalizedCode = value => value?.text.normalize('NFKC').toLowerCase();
const checkNowCode=/^67-(?:reading-0[1-6]|listening-0[1-5])$/;
function codedButton(paragraphs,marker){
  const nonempty=paragraphs.filter(p=>p.text.trim());
  return structuredButtonParts(nonempty,nonempty.indexOf(marker))
    .map(part=>nonempty.find(p=>p.item===part.item));
}

function planOldLinks(paragraphs, event) {
  const candidates = [], registrations = [], links = [], errors = [];
  const counts = new Map();
  for (const marker of paragraphs) {
    const code=normalizedCode(marker);
    if(checkNowCode.test(code))counts.set(code,(counts.get(code)??0)+1);
  }
  for (const [index, cta] of paragraphs.entries()) {
    const label = ctaParagraphsEndingAt(paragraphs, index, legacyAnchor);
    if (!label.length) continue;
    const next = paragraphs[index + 1];
    const code = normalizedCode(next);
    const valid = checkNowCode.test(code || '') && next.tabId === cta.tabId;
    candidates.push({ label, code, valid, tabId: cta.tabId });
  }
  for (const marker of paragraphs) {
    const code=normalizedCode(marker);
    if(!counts.has(code)||candidates.some(card=>card.valid&&card.code===code))continue;
    const label=codedButton(paragraphs,marker);
    if(label.length)candidates.push({label,code,valid:true,tabId:marker.tabId});
  }
  for (const [index, card] of candidates.entries()) {
    const {label,code,valid,tabId}=card, position=index+1;
    if (!valid) {
      errors.push('CTA_' + position + '_ASSIGNMENT_CODE_INVALID');
    } else if (counts.get(code) !== 1) {
      const duplicate='CTA_ASSIGNMENT_CODE_DUPLICATE_' + code.replaceAll('-', '_').toUpperCase();
      if (!errors.includes(duplicate)) errors.push(duplicate);
    } else {
      const query = new URLSearchParams({ documentId: event.doc_id, assignmentCode: code });
      const url = root + 'check-now.html?' + query;
      try {
        const planned = linksFor(label, url);
        requireLegacy(planned.every(link => [...link.existing].every(href => href === url)), 'CTA_LEGACY_LINK_CONFLICT');
        links.push(...planned);
        registrations.push({ assignmentCode: code, ...(tabId ? { tabId } : {}) });
      } catch (error) {
        if (!['CTA_LEGACY_RANGE_INVALID', 'CTA_LEGACY_LINK_CONFLICT'].includes(error.code)) throw error;
        errors.push('CTA_' + position + (error.code.endsWith('LINK_CONFLICT') ? '_LINK_CONFLICT' : '_RANGE_INVALID'));
      }
    }
  }
  return { links, registrations, errors };
}

function planPracticeLink(paragraphs, event, proof, code) {
  const matches = paragraphs.map((p, index) => normalizedCode(p) === code ? index : -1).filter(index => index >= 0);
  requireLegacy(matches.length === 1, 'READING9_CTA_CODE_DUPLICATE');
  const codeParagraph = paragraphs[matches[0]];
  const shaped=codedButton(paragraphs,codeParagraph);
  const label = shaped.length?shaped:ctaParagraphsEndingAt(paragraphs,matches[0]-1,practiceAnchor);
  const target=label.at(-1);
  requireLegacy(target && target.tabId === codeParagraph.tabId && label.length, 'READING9_CTA_PAIR_INVALID');
  const codeParent = codeParagraph.parents.at(-1), targetParent = target.parents.at(-1);
  if (codeParent || targetParent) {
    requireLegacy(codeParent && (targetParent?.table === codeParent.table
      || target.parents.some(parent => parent.table === codeParent.table && parent.cell === codeParent.cell)),
    'READING11_CTA_TABLE_PAIR_INVALID');
  }
  requireLegacy(proof?.documentId === event.doc_id && proof.status === 'verified'
    && proof.code === code && typeof proof.entryUrl === 'string', 'READING_CTA_OWNER_PROOF_REQUIRED');
  const studentUrl = root + 'reading-practice/?' + new URLSearchParams({
    lesson: code, mode: 'student', class: event.class_name, documentId: event.doc_id,
  });
  const confirmationPrefix = root + 'classroom-confirmation/#';
  const validConfirmation = proof.entryMode === 'self-confirmation' && proof.entryUrl.startsWith(confirmationPrefix)
    && /^[0-9a-f-]{36}$/i.test(proof.entryUrl.slice(confirmationPrefix.length));
  const personalPrefix = root + 'reading-practice/?' + new URLSearchParams({
    assignmentCode: code, documentId: event.doc_id,
  }) + '#login?entry=';
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const validPersonal = proof.entryMode === 'homework'
    && [proof.bindingId, proof.assignmentId, proof.studentRef].every(id => typeof id === 'string' && uuid.test(id))
    && proof.entryUrl.startsWith(personalPrefix) && /^[A-Za-z0-9_-]{43}$/.test(proof.entryUrl.slice(personalPrefix.length));
  const validClassroom = proof.entryMode === 'classroom' && typeof proof.bindingId === 'string'
    && uuid.test(proof.bindingId) && proof.entryUrl === root + 'reading-practice/?'
      + new URLSearchParams({ lesson: code }) + '#classroom=' + proof.bindingId;
  requireLegacy(proof.entryUrl === studentUrl || validConfirmation || validPersonal || validClassroom, 'READING_CTA_OWNER_LINK_MISMATCH');
  const links = linksFor(label, proof.entryUrl);
  if (validPersonal || validClassroom) {
    requireLegacy(links.length > 0 && links.every(link => link.correct), 'READING_CTA_PERSONAL_NOT_READ_BACK');
  }
  return links;
}

// Keep canonical spans rather than a copy of the style for every character in the document.
function canonicalSpans(doc, links, verify) {
  const byTab = new Map(), covered = new Map(links.map(link => [link, 0]));
  for (const paragraph of walkDocument(doc)) {
    if (!byTab.has(paragraph.tabId)) byTab.set(paragraph.tabId, []);
    const spans = byTab.get(paragraph.tabId);
    for (const run of paragraph.runs) {
      const start = run.startIndex, end = run.endIndex;
      requireLegacy(Number.isInteger(start) && Number.isInteger(end) && end >= start, 'CTA_LEGACY_NATIVE_RANGE_INVALID');
      const applicable = links.filter(({ range }) => (range.tabId ?? null) === paragraph.tabId
        && range.startIndex < end && range.endIndex > start);
      if (!run.textRun) {
        requireLegacy(!applicable.length, 'CTA_LEGACY_OPAQUE_RANGE');
        const { startIndex, endIndex, ...object } = run;
        spans.push({ start, end, object });
        continue;
      }
      const text = run.textRun.content || '';
      requireLegacy(end - start === text.length, 'CTA_LEGACY_NATIVE_RANGE_INVALID');
      const cut = new Set([start, end]);
      for (const { range } of applicable) {
        cut.add(Math.max(start, range.startIndex));
        cut.add(Math.min(end, range.endIndex));
      }
      const offsets = [...cut].sort((a, b) => a - b);
      for (let i = 0; i + 1 < offsets.length; i++) {
        const left = offsets[i], right = offsets[i + 1];
        const link = applicable.find(({ range }) => range.startIndex <= left && range.endIndex >= right);
        const style = { ...run.textRun.textStyle };
        if (link) {
          if (verify) requireLegacy(currentStyle(style, link.url), 'CTA_LEGACY_LINK_NOT_VERIFIED');
          covered.set(link, covered.get(link) + right - left);
          for (const key of styleKeys) delete style[key];
        }
        const section = text.slice(left - start, right - start);
        const previous = spans.at(-1);
        requireLegacy(!previous || previous.end <= left, 'CTA_LEGACY_NATIVE_DUPLICATE');
        if (previous?.end === left && isDeepStrictEqual(previous.style, style)) {
          previous.end = right;
          previous.text += section;
        } else spans.push({ start: left, end: right, text: section, style });
      }
    }
  }
  for (const [link, count] of covered) {
    requireLegacy(count === link.range.endIndex - link.range.startIndex, 'CTA_LEGACY_READBACK_RANGE_INCOMPLETE');
  }
  return byTab;
}

export function createK67LegacyCta({ docs, register, practiceProof }) {
  return async (event, context) => {
    const before = await docs.read(event.doc_id);
    requireLegacy(before?.documentId === event.doc_id && before.revisionId, 'CTA_LEGACY_DOC_IDENTITY_INVALID');
    const paragraphs = walkDocument(before);
    const mentioned = practiceCodes.filter(code => paragraphs.some(p => normalizedCode(p).includes(code)));
    const old = planOldLinks(paragraphs, event);
    const special = [];
    if (mentioned.length) {
      const proof = await practiceProof(event, context);
      const targets = Array.isArray(proof?.targets) ? proof.targets : [proof];
      for (const code of mentioned) {
        try {
          requireLegacy(paragraphs.some(p => normalizedCode(p) === code), 'READING9_CTA_CODE_POSITION_INVALID');
          special.push(...planPracticeLink(paragraphs, event, targets.find(target => target?.code === code), code));
        } catch (error) {
          if ((!old.links.length && mentioned.length === 1 && proof?.status !== 'review')
            || !/^READING(?:9|11)?_CTA_/.test(error.code || '')) throw error;
          old.errors.push(error.code);
        }
      }
    }
    const errorCode = old.errors.join('|').slice(0, 200);
    const links = [...special, ...old.links];
    if (!links.length) return { documentId: event.doc_id,
      ...(errorCode ? { status: 'review', errorCode } : { status: 'not_applicable' }) };
    const expected = canonicalSpans(before, links, false);
    await context.assertOwnership();
    for (const destination of old.registrations) {
      const result = await register(event, destination, context);
      requireLegacy(result?.ok === true && result.documentId === event.doc_id && result.unitId
        && result.assignmentCode === destination.assignmentCode && (result.tabId || '') === (destination.tabId || ''),
      'RL67_CTA_REGISTER_IDENTITY_MISMATCH');
    }
    const requests = links.filter(link => !link.correct).flatMap(link =>
      link.terminator ? [link.request, link.terminator] : [link.request]);
    let after = before;
    if (requests.length) {
      await context.assertOwnership();
      let writeError;
      try { await docs.write(event.doc_id, { revisionId: before.revisionId, requests }); }
      catch (error) { writeError = error; }
      try { after = await docs.read(event.doc_id); } catch (error) { throw writeError ?? error; }
    }
    requireLegacy(after?.documentId === event.doc_id && after.revisionId, 'CTA_LEGACY_READBACK_IDENTITY');
    requireLegacy(isDeepStrictEqual(expected, canonicalSpans(after, links, true)), 'CTA_LEGACY_CONTENT_OR_STYLE_CHANGED');
    return { documentId: event.doc_id,
      ...(errorCode ? { status: 'review', errorCode }
        : { status: 'verified', entryUrls: [...new Set(links.map(link => link.url))] }) };
  };
}
