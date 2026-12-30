// Run after the adapter verifies provider and pinned version. Never mutate the response.
const reject=()=>{ throw new SyntaxError('AI_RESPONSE_INVALID'); };
function uniqueKeys(text) {
  // Tokenize quoted strings before JSON.parse can discard earlier occurrences.
  // The native parser checks the remaining grammar after this scan.
  const stack=[];
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (c==='{' || c==='[') {
      if (stack.length>=128) reject();
      stack.push(c==='{'?new Set():null);
    } else if (c==='}' || c===']') {
      if (!stack.length) reject();
      stack.pop();
    } else if (c==='"') {
      const start=i;
      while (++i<text.length && text[i]!=='"') if (text[i]==='\\') i++;
      if (i>=text.length) reject();
      let j=i+1;
      while (j<text.length && /[ \t\r\n]/.test(text[j])) j++;
      if (text[j]!==':') continue;
      const keys=stack.at(-1),key=JSON.parse(text.slice(start,i+1));
      if (!keys || keys.has(key)) reject();
      keys.add(key);
    }
  }
  if (stack.length) reject();
}
export function readAuditObject(text,{allowFence=false,contractAllowsFence=false}={}) {
  if (typeof text!=='string'||Buffer.byteLength(text,'utf8')>4000000) reject();
  let source=text, route='plain';
  if (allowFence===true && contractAllowsFence===true) {
    const fence=/^[ \t\r\n]*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}[ \t\r\n]*$/.exec(text);
    if (fence) {
      source=fence[1];route='single_fence';
      if (source.includes('\x60\x60\x60')) reject();
    }
  }
  uniqueKeys(source);
  const value=JSON.parse(source);
  if (!value || typeof value!=='object' || Array.isArray(value)) reject();
  return {value,route};
}
