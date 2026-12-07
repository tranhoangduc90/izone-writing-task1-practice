import { createLesson4ShareWorker, normalizeLesson4Share } from './writing-lesson4-share.mjs';
import { PRACTICE01_IDEAS, PRACTICE01_RECOGNIZER_VERSION, PRACTICE01_STARTER,
  practice01ShareAnalyzer,verifyPractice01Conversation } from './writing-practice01-share.mjs';

const unavailable = () => Object.assign(new Error('SHARE_EXAMPLE_REQUIRED'), {code:'SHARE_EXAMPLE_REQUIRED',status:503});

export function createPractice01SyntheticCheck({store,allowedExample,readShare,callAI}) {
  const allowed=normalizeLesson4Share(allowedExample);
  if (allowed===PRACTICE01_STARTER || typeof readShare!=='function' || typeof callAI!=='function') throw unavailable();
  return createLesson4ShareWorker({
    store, activity:PRACTICE01_IDEAS, starterUrl:PRACTICE01_STARTER,
    recognizerVersion:PRACTICE01_RECOGNIZER_VERSION, verify:verifyPractice01Conversation,
    async readShare(url) {
      if(url!==allowed)throw unavailable();
      return readShare(url);
    },
    analyze:practice01ShareAnalyzer(callAI),
  });
}
