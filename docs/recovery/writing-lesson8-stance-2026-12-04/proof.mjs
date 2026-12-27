import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createService, lesson6Progress} from './service.mjs';
import {FASHION_SHARE_POLICY} from './writing-fashion-homework.mjs';

const ref = '00000000-0000-4000-8000-000000000008';
const secret = 'test fixture only for Fashion projection';
const now = 1000;
const unsigned = `writing8-${ref}.${now + 1000}`;
const token = `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
for (const [chat, body, expected] of [
  ['negative', 'negative', 'passed'],
  ['positive', 'positive', 'passed'],
  ['negative', 'positive', 'fashion_stance'],
]) {
  const raw = {
    ref, activity: 'lesson8', outlineOnly: true, handoutMode: 'two-bodies-v1', jobs: [],
    practice: {status: 'accepted', policy: FASHION_SHARE_POLICY, stance: chat},
    steps: {body1_topic: {status: 'passed', history: []}, body2_topic: {status: 'passed', history: [], fashionStance: body}},
  };
  const service = createService({store: {read: async () => raw}, secret, clock: () => now});
  const student = await service.read(ref, token);
  const progress = lesson6Progress(raw, FASHION_SHARE_POLICY);
  assert.equal(progress.relation, expected);
  assert.equal(student.relation, 'fashion_stance');
  assert.equal(student.practice.stance, undefined);
  console.log(JSON.stringify({chat, body, student: student.relation, completed: student.completed, progress: progress.relation}));
}
