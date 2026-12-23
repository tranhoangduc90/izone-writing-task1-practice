// Sources for two independent Docker build contexts. Never import across images.
import {readFileSync, writeFileSync} from 'node:fs';
const root = new URL('../../', import.meta.url);
const template = readFileSync(new URL('./chain.template', import.meta.url), 'utf8');
export const targets = {
  reading: 'backend/src/reading-listening67/share-chain.mjs',
  writing: 'handout-writing67/src/share-chain.mjs',
};
const profiles = {
  reading: {
    signature: "function priorText(messages,scope){",
    context: String.raw`export function resumeText(messages,scope){
 const prior=priorText(messages,scope);
 // The last SOS hint may only mention a few words from the original sentence.
 const context=messages.slice(1,-1).map((m,i)=>m.role==='assistant'?'Sau lượt '+Math.floor(i/2)+' · '+reply(m.text):'').filter(Boolean);
 const message=[prior.message,'CÂU ĐÃ GIAO VÀ GỢI Ý TRƯỚC PHẢN HỒI CUỐI (lịch sử, không cộng lượt)',...context,
  'Trước khi chờ tôi trả lời, hãy chép lại nguyên văn câu tiếng Anh đang luyện, giữ đúng Level, số lần SOS và gợi ý cuối. Chưa đưa đáp án.'].join('\n\n');
 if(message.length>60000)invalid('SHARE_TOO_LONG');
 return {message,recap:prior.recap};
}
`,
    validate: `   const sent=lf(rows[0].text).trim();
   if(rows[0].role!=='user'||rows[1]?.role!=='assistant'||rows[2]?.role!=='user'||rows[3]?.role!=='assistant')invalid();
   if(sent!==lf(priorText(messages,scope).message).trim()&&sent!==lf(resumeText(messages,scope).message).trim())invalid();`,
  },
  writing: {
    signature: "export function resumeText(messages,scope){",
    context: String.raw``,
    validate: `   const expected=resumeText(messages,scope).message;
   if(rows[0].role!=='user'||lf(rows[0].text).trim()!==lf(expected).trim()||rows[1]?.role!=='assistant'||rows[2]?.role!=='user'||rows[3]?.role!=='assistant')invalid();`,
  },
};
export function render(name) {
  const profile = profiles[name];
  return template.replace('@@signature', profile.signature)
    .replace('@@context\n', profile.context)
    .replace('@@validate', profile.validate);
}
export function sync(write = false) {
  for (const [name, path] of Object.entries(targets)) {
    const url = new URL(path, root);
    const next = render(name);
    if (readFileSync(url, 'utf8') === next) continue;
    if (!write) throw new Error('Stale share chain: ' + path);
    writeFileSync(url, next);
  }
}
