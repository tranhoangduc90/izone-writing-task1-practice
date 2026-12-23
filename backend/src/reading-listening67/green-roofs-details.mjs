import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const version = 'green-roofs-nen-2-cap-20261029-v1';
const digest = '940d38cd24065c7ebf6b102cef95ec2475477cedd67dc74892ca6e23090805b6';
function loadDetails(path) {
  if (!path) return;
  try {
    if (!isAbsolute(path)) throw Error();
    const data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    const hash = createHash('sha256').update(JSON.stringify([data.C, data.E])).digest('hex');
    if (data.version === version && hash === digest) return data;
  } catch { /* Leave existing feedback available. */ }
  console.warn('Reading67: invalid Green roofs details file');
}
const details = loadDetails(process.env.READING67_GREEN_ROOFS_DETAILS_FILE);

// Enrich the authorized response only. Never modify a stored attempt.
export function releasedDetails(scope, id, attempt) {
  if (!details || scope.code !== '67-reading-green-roofs' || scope.version !== version ||
      attempt.attemptId !== id || attempt.status !== 'done' || attempt.partial ||
      (attempt.contentVersion != null && attempt.contentVersion !== version) ||
      !attempt.result?.feedback) return attempt;
  const feedback = { ...attempt.result.feedback };
  for (const [start, lines] of [[10, details.C], [12, details.E]]) {
    const keys = [start, start + 1].map(n => 'l4.mcq.q' + n + '.answer');
    const pair = keys.map(key => feedback[key]);
    if (!pair.every(item => item?.modelAnswer && ['correct','incorrect','partial','blank'].includes(item.status))) continue;
    const letters = pair.flatMap(item => String(item.modelAnswer).split('(')[0].match(/\b[A-E]\b/g) || []);
    if ([...new Set(letters)].sort().join('') !== [lines[1][0], lines[5][0]].sort().join('')) continue;
    feedback[keys[0]] = { ...pair[0], choiceDetails: [...lines] };
  }
  return { ...attempt, result: { ...attempt.result, feedback } };
}
