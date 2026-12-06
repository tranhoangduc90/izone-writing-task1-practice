import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export function practiceSourceHash(product,bindingId,input,entryUrl){
  const {courseId,courseWorkId,code,version,templateDocumentId,googleUserId,submissionId,documentId,tabId}=input;
  return createHash('sha256').update(JSON.stringify([
    product,bindingId,courseId,courseWorkId,code,version,templateDocumentId,googleUserId,submissionId,documentId,tabId,entryUrl,
  ])).digest('hex');
}

const allowedFields=['link','underline','foregroundColor'];

// Match the contents of a document when Google splits or merges a run after applying a link.
export function practiceBoundaryDigest(document,tabId,ranges) {
  function normalizeElements(elements,selected) {
    const normalized=[];
    for(const element of elements) {
      if(!element.textRun) {
        normalized.push(normalize(element,selected));
        continue;
      }
      const {startIndex:start,endIndex:end,textRun,...properties}=element;
      const {content,textStyle,...runProperties}=textRun;
      if(!Number.isSafeInteger(start)||end-start!==content.length)
        throw Object.assign(Error('CTA_PRACTICE_DOC_RANGE_INVALID'),{code:'CTA_PRACTICE_DOC_RANGE_INVALID'});
      const boundaries=[...new Set([start,end,...(selected?ranges.flatMap(range=>[range.start,range.end])
        .filter(index=>index>start&&index<end):[])])].sort((a,b)=>a-b);
      for(let i=0;i<boundaries.length-1;i++){
        const from=boundaries[i],to=boundaries[i+1],style={...textStyle};
        if(selected&&ranges.some(range=>from>=range.start&&to<=range.end))
          for(const field of allowedFields)delete style[field];
        const format=normalize({properties,runProperties,style},false);
        const last=normalized.at(-1),text=content.slice(from-start,to-start);
        if(last?.kind==='text'&&last.end===from&&isDeepStrictEqual(last.format,format)){
          last.end=to;last.text+=text;
        }else normalized.push({kind:'text',start:from,end:to,text,format});
      }
    }
    return normalized;
  }

  function normalize(value,selected) {
    if(Array.isArray(value))return value.map(item=>normalize(item,selected));
    if(value===null||typeof value!=='object')return value;
    if(value.tabProperties)selected=value.tabProperties.tabId===tabId;
    const result={};
    for(const key of Object.keys(value).sort()){
      if(value===document&&key==='revisionId')continue;
      // Google returns a fresh, time-limited URL for embedded image bytes on a read.
      if(key==='contentUri'&&typeof value.contentUri==='string'&&('sourceUri' in value||'cropProperties' in value))continue;
      result[key]=key==='paragraph'&&Array.isArray(value.paragraph?.elements)
        ?{...normalize(value.paragraph,selected),elements:normalizeElements(value.paragraph.elements,selected)}
        :normalize(value[key],selected);
    }
    return result;
  }
  return createHash('sha256').update(JSON.stringify(normalize(document,false))).digest('hex');
}
