import { pairedHomeworkCtaFragments } from './web-homework-docs.js';

const label = 'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP SPEAKING';
const pages = 'https://tranhoangduc90.github.io/izone-ai-team-pages/speaking-homework/';

function requireMulti(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function planTarget(document, { code, url }) {
  const fragments = pairedHomeworkCtaFragments(document, code, label);
  requireMulti(fragments.length > 0, 'SPEAKING_MULTI_ANCHOR_INVALID');
  for (const fragment of fragments) {
    requireMulti(fragment.chars.every(({ style }) => !style.link?.url || style.link.url === url),
      'SPEAKING_MULTI_LINK_CONFLICT');
  }
  return fragments.filter(({ chars }) => !chars.every(({ style }) => style.link?.url === url))
    .map(({ start, end, tabId }) => ({
      updateTextStyle: {
        range: { startIndex: start, endIndex: end, tabId },
        textStyle: { link: { url }, underline: false,
          foregroundColor: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } } },
        fields: 'link,underline,foregroundColor',
      },
    }));
}

export function verifyK67MultiSpeaking(document, targets) {
  try { return targets.length > 0 && targets.every(target => planTarget(document, target).length === 0); }
  catch { return false; }
}

// On the native rollout the automatic inventory writes the personal links.
// The legacy schedule only reads them back. Historical class links still use
// the original writer and are checked against the current class roster.
export function createK67MultiSpeakingCta({ api, docs, isKnownCode, log, nativeInventory }) {
  return async (event, codes, context) => {
    const documentId = event.doc_id;
    const classCode = event.class_name;
    requireMulti(codes.length > 1 && codes.length <= 15 && /^[A-Za-z0-9_-]{2,32}$/.test(classCode),
      'SPEAKING_MULTI_SCOPE_INVALID');
    const current = await docs.read(documentId);
    requireMulti(current?.documentId === documentId && current.revisionId, 'SPEAKING_DOC_ID_MISMATCH');
    const targets = [];
    const requests = [];
    const nativeOwns = nativeInventory?.writesScope(event, context.source?.classroom.sourceVersion);
    let issue;
    for (const code of codes) {
      try {
        const fragments=pairedHomeworkCtaFragments(current,code,label);
        const links=new Set(fragments.flatMap(({chars})=>chars.map(({style})=>style.link?.url)));
        const [existing]=links;
        const href=links.size===1 && URL.canParse(existing) ? new URL(existing) : null;
        if(nativeInventory && href?.searchParams.get('classroomHomework')==='1') {
          const version=href.searchParams.get('contentVersion');
          const proof=await nativeInventory.verifyCopy(event,code,version);
          requireMulti(proof.url===existing,'SPEAKING_MULTI_LINK_CONFLICT');
          targets.push({code,url:proof.url});
          continue;
        }
        requireMulti(!nativeOwns,'CTA_PENDING');
        requireMulti(isKnownCode(code), 'SPEAKING_MULTI_CODE_UNKNOWN');
        const roster = await api.roster({ assignmentCode: code, classCode });
        requireMulti(roster?.assignmentCode === code && roster.classCode === classCode
          && roster.assignmentStatus === 'open' && Number.isInteger(roster.lesson)
          && roster.lesson >= 1 && roster.lesson <= 99, 'SPEAKING_MULTI_ROSTER_MISMATCH');
        const classUrl = new URL('lesson-' + roster.lesson + '.html', pages);
        classUrl.search = new URLSearchParams({ assignmentCode: code, class: classCode });
        const target = { code, url: classUrl.href };
        requests.push(...planTarget(current, target));
        targets.push(target);
      } catch (error) {
        issue ??= error;
        log({ stage: 'speaking_multi', runId: context.runId, executionId: context.executionId,
          outcome: 'blocked', errorCode: /^[A-Z0-9_]{1,100}$/.test(error?.code || '') ? error.code : 'SPEAKING_MULTI_TARGET_FAILED' });
      }
    }
    if (requests.length) {
      await context.assertOwnership();
      try { await docs.write(documentId, { revisionId: current.revisionId, requests }); }
      catch (error) {
        const after = await docs.read(documentId);
        if (after?.documentId !== documentId || !after.revisionId || !verifyK67MultiSpeaking(after, targets)) throw error;
      }
    }
    if (targets.length) {
      const after = requests.length ? await docs.read(documentId) : current;
      requireMulti(after?.documentId === documentId && after.revisionId && verifyK67MultiSpeaking(after, targets),
        'SPEAKING_MULTI_READBACK_REQUIRED');
      log({ stage: 'speaking_multi', runId: context.runId, executionId: context.executionId,
        outcome: issue ? 'partial' : 'verified', targets: targets.length, writes: requests.length });
    }
    if (issue) throw issue;
    return { documentId, status: 'verified', targets };
  };
}
