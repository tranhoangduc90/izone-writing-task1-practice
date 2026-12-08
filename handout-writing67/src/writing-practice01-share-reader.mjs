import { normalizeLesson4Share, shareTranscript } from './writing-lesson4-share.mjs';
import { readDirectChatGPTShare } from './vendor/chatgpt-share-reader.mjs';

export async function readPractice01PublicShare(input, load = readDirectChatGPTShare) {
  const url = normalizeLesson4Share(input);
  const transcript = await load(url);
  return { messages: shareTranscript(transcript).filter(message => message.text) };
}
