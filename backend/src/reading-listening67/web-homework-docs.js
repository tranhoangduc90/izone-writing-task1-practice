/**
 * Nhận Docs đã xác minh chủ và job của đúng bài; chỉ lập lệnh cho CTA/dòng tự động.
 * Chọn ô bằng cấu trúc bảng và mã bài, giữ chữ/link tay. Google phải khóa revision,
 * đọc lại cùng planner rồi mới công nhận verified; lỗi mơ hồ trả mã để dừng ghi.
 */
import {isDeepStrictEqual} from 'node:util';
import {WebGradingError} from './web-grader.js';
import {planDocsStatus} from './docs-status-format.js';

export const HOMEWORK_CTA='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING';
export const HOMEWORK_STATUS='TÌNH TRẠNG NỘP BÀI READING';
export const HOMEWORK_PREFIX='Reading thực chiến (tự động): ';
const LINK='nhấn vào đây';
const fail=code=>{throw new WebGradingError(code,409);};
const allTabs=tabs=>(tabs||[]).flatMap(tab=>[tab,...allTabs(tab.childTabs)]);
const runs=content=>(content||[]).flatMap(e=>e.paragraph?.elements||[]).filter(e=>e.textRun).map(e=>({start:e.startIndex,end:e.startIndex+e.textRun.content.length,text:e.textRun.content,style:e.textRun.textStyle||{}}));
const cellText=cell=>runs(cell?.content).map(r=>r.text).join('').replace(/\n$/,'');
function scan(content,parents=[],found={paragraphs:[],statuses:[]},statusLabel=HOMEWORK_STATUS){
 let flow={};
 for(const e of content||[]){
  if(e.paragraph){
   const rs=runs([e]),textOnly=(e.paragraph.elements||[]).every(part=>part.textRun);
   found.paragraphs.push({text:rs.map(r=>r.text).join(''),runs:rs,parents,flow:textOnly?flow:null,series:content,item:e});
   if(!textOnly)flow={};
   continue;
  }
  flow={};
  if(!e.table)continue;
  const rows=e.table.tableRows||[];
  for(let i=0;i<rows.length-1;i++)for(let col=0;col<(rows[i].tableCells||[]).length;col++){
   if(cellText(rows[i].tableCells[col]).trim()===statusLabel&&rows[i+1].tableCells?.[col]){
    found.statuses.push({cell:rows[i+1].tableCells[col],parents:[...parents,e]});
   }
  }
  for(const row of rows)for(const cell of row.tableCells||[])scan(cell.content,[...parents,e],found,statusLabel);
 }
 return found;
}
// Match visible standalone markers, not old hyperlinks or longer assignment codes.
export function homeworkMarkerTabs(document,code){
 return allTabs(document.tabs).flatMap(tab=>scan(tab.documentTab?.body?.content).paragraphs
  .filter(p=>p.text.trim()===code).map(()=>tab.tabProperties?.tabId));
}
const normalizedCtaLabel=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ');

// The label must end at the requested paragraph. Only adjacent text paragraphs
// in the same document body or table cell can contribute to one label.
export function ctaParagraphsEndingAt(paragraphs,end,label){
 label=normalizedCtaLabel(label);
 const flow=paragraphs[end]?.flow;
 if(!flow)return [];
 let suffix='';
 for(let index=end;index>=0&&paragraphs[index].flow===flow;index--){
  const text=normalizedCtaLabel(paragraphs[index].text);
  suffix=suffix?text+' '+suffix:text;
  if(suffix===label)return paragraphs.slice(index,end+1);
  if(!label.endsWith(' '+suffix))break;
 }
 return [];
}

export function hasHomeworkCtaLabel(document,label){
 const expected=normalizedCtaLabel(label);
 const contents=document.tabs?.length?allTabs(document.tabs).map(tab=>tab.documentTab?.body?.content):[document.body?.content];
 return contents.some(content=>{
  const paragraphs=scan(content).paragraphs.filter(p=>p.text.trim());
  return paragraphs.some((_,index)=>ctaParagraphsEndingAt(paragraphs,index,expected).length>0);
 });
}

function indexAt(rs,offset){
 let used=0;
 for(const r of rs){if(offset<used+r.text.length)return r.start+offset-used;used+=r.text.length;}
 fail('DOC_STATUS_INVALID');
}
function charsBetween(rs,start,end){
 const chars=[];
 for(const r of rs)for(let i=0;i<r.text.length;i++)if(r.start+i>=start&&r.start+i<end)chars.push({index:r.start+i,style:r.style});
 if(chars.length!==end-start||chars.some((c,i)=>c.index!==start+i))fail('DOC_RANGE_INVALID');
 return chars;
}
function linked(rs,start,end,url){return charsBetween(rs,start,end).every(c=>c.style.link?.url===url);}

function nonemptyContentBefore(marker){
 return marker.series.slice(0,marker.series.indexOf(marker.item)).filter(e=>
  !e.paragraph?.elements?.every(part=>part.textRun&&!part.textRun.content.trim()));
}

function singleCellButton(item){
 const rows=item?.table?.tableRows;
 if(rows?.length!==1||rows[0].tableCells?.length!==1)return [];
 const content=rows[0].tableCells[0].content;
 if(!content?.every(e=>e.paragraph?.elements?.every(part=>part.textRun)))return [];
 return scan(content).paragraphs.filter(p=>p.text.trim());
}

function styledButton(paragraph){
 if(paragraph.item.paragraph.paragraphStyle?.alignment!=='CENTER')return false;
 return paragraph.item.paragraph.elements.filter(run=>run.textRun?.content.trim()).every(({textRun})=>{
  const style=textRun.textStyle||{};
  const color=style.foregroundColor?.color?.rgbColor;
  return style.bold===true&&color?.red===1&&color.green===1&&color.blue===1;
 });
}

export function structuredButtonParts(paragraphs,index){
 const marker=paragraphs[index];
 if(!marker.flow)return [];
 const preceding=nonemptyContentBefore(marker);
 const previous=preceding.at(-1);
 const singleCell=singleCellButton(previous);
 if(singleCell.length===1&&styledButton(singleCell[0])){
  if(singleCellButton(preceding.at(-2)).some(styledButton))return [];
  return singleCell;
 }
 const [button]=paragraphs.slice(index-1,index);
 if(!button||button.item!==previous||button.flow!==marker.flow||!styledButton(button))return [];
 const before=paragraphs[index-2];
 if(before?.flow===marker.flow&&styledButton(before))return [];
 return [button];
}

function namedButtonParts(paragraphs,index,label){
 const marker=paragraphs[index];
 if(!marker.flow)return [];
 const parts=ctaParagraphsEndingAt(paragraphs,index-1,label);
 if(parts.length&&parts[0].flow===marker.flow){
  const preceding=index-parts.length-1;
  if(paragraphs[preceding]?.flow===marker.flow&&ctaParagraphsEndingAt(paragraphs,preceding,label).length)return [];
  return parts;
 }
 const candidates=singleCellButton(nonemptyContentBefore(marker).at(-1));
 const matched=ctaParagraphsEndingAt(candidates,candidates.length-1,label);
 return matched.length===candidates.length?matched:[];
}

function homeworkMarkers(document,code){
 const tabs=allTabs(document.tabs);
 if(!tabs.length&&document.body)tabs.push({documentTab:{body:document.body}});
 const markers=[];
 for(const tab of tabs){
  const paragraphs=scan(tab.documentTab?.body?.content).paragraphs.filter(p=>p.text.trim());
  for(const [index,p] of paragraphs.entries())if(p.text.trim()===code)markers.push({tabId:tab.tabProperties?.tabId,paragraphs,index});
 }
 return markers;
}

export function hasStructuredHomeworkCta(document,code){
 return homeworkMarkers(document,code).some(({paragraphs,index})=>structuredButtonParts(paragraphs,index).length>0);
}

// The marker and its CTA must belong to the same body or card.
export function pairedHomeworkCtaFragments(document, code, label) {
 const markers=homeworkMarkers(document,code);
 if(markers.length!==1)fail('DOC_CODE_MISMATCH');
 const {tabId,paragraphs,index}=markers[0];
 const structured=structuredButtonParts(paragraphs,index);
 const parts=structured.length?structured:namedButtonParts(paragraphs,index,label);
 if(!tabId||!parts.length)fail('DOC_CTA_PAIR_INVALID');
 return parts.flatMap(p=>[...p.text.matchAll(/[^\r\n\v\u2028\u2029]+/gu)].flatMap(span=>{
  const text=span[0].trim();
  if(!text)return [];
  const offset=span.index+span[0].length-span[0].trimStart().length;
  const start=indexAt(p.runs,offset),end=start+text.length;
  return [{tabId,start,end,chars:charsBetween(p.runs,start,end)}];
 }));
}

// Hai bài Reading có thể cùng tab: CTA phải đứng ngay trước mã, ô trạng thái
// lấy trong bảng gần nhất bao quanh mã. Thiếu ranh giới chắc chắn thì không đoán.
export function locateReading67Homework(document,binding,contract={}){
 if(document.documentId!==binding.document_id)fail('DOC_IDENTITY_MISMATCH');
 if(!binding.code)fail('DOC_CODE_MISMATCH');
 const tab=allTabs(document.tabs).find(t=>t.tabProperties?.tabId===binding.tab_id);
 if(!tab)fail('DOC_TAB_NOT_FOUND');
 const found=scan(tab.documentTab?.body?.content,[],{paragraphs:[],statuses:[]},contract.status||HOMEWORK_STATUS),paragraphs=found.paragraphs.filter(p=>p.text.trim());
 const mentions=paragraphs.filter(p=>p.text.trim()===binding.code);
 const markerTabs=homeworkMarkerTabs(document,binding.code);
 if(mentions.length!==1||markerTabs.length!==1||markerTabs[0]!==binding.tab_id)fail('DOC_CODE_MISMATCH');
 const ctaLabel=normalizedCtaLabel(contract.cta||HOMEWORK_CTA);
 const code=mentions[0],at=paragraphs.indexOf(code);
 const structured=structuredButtonParts(paragraphs,at);
 const labelParagraphs=structured.length?structured:namedButtonParts(paragraphs,at,ctaLabel);
 if(!labelParagraphs.length)fail('DOC_CTA_PAIR_INVALID');
 const fragments=[];
 for(const p of labelParagraphs)for(const span of p.text.matchAll(/[^\r\n\v\u2028\u2029]+/gu)){
  const text=span[0].trim();
  if(!text)continue;
  const offset=span.index+span[0].length-span[0].trimStart().length;
  const start=indexAt(p.runs,offset),end=start+text.length;
  const following=p.runs.find(run=>run.start<=end&&run.end>end&&run.text[end-run.start]==='\n');
  fragments.push({start,end,chars:charsBetween(p.runs,start,end),followingStyle:following?.style});
 }
 const cta={...labelParagraphs.at(-1),start:fragments[0].start,end:fragments.at(-1).end,fragments};
 let candidates=[];
 for(const parent of [...code.parents].reverse()){
  // Ô trạng thái phải thuộc chính bảng bao mã, không lấy từ bảng bài bên cạnh.
  const scoped=found.statuses.filter(s=>s.parents.at(-1)===parent);
  if(scoped.length){candidates=scoped;break;}
 }
 if(candidates.length!==1)fail('DOC_STATUS_AMBIGUOUS');
 return {tabId:binding.tab_id,cta,cell:candidates[0].cell};
}

export function planReading67HomeworkWrite(document,binding,job,contract={}){
 const scope=locateReading67Homework(document,binding,contract),tabId=scope.tabId;
 if(job.kind==='cta'){
  if(!/^https:\/\//.test(job.payload.url||''))fail('DOC_LINK_INVALID');
  const {fragments}=scope.cta;
  for(const {index,style} of binding.ctaTerminators||[]){
   const actual=fragments.find(piece=>piece.end===index)?.followingStyle;
   if(!actual||!isDeepStrictEqual(actual.foregroundColor,style.foregroundColor)||actual.underline!==style.underline)
    fail('DOC_CTA_BOUNDARY_CHANGED');
  }
  const existingLinks=new Set(fragments.flatMap(({chars})=>chars.map(({style})=>style.link?.url).filter(Boolean)));
  if(existingLinks.size>1)fail('DOC_CTA_PAIR_INVALID');
  if(binding.sourceMode==='classroom_homework'&&[...existingLinks].some(url=>url!==job.payload.url))
   fail('DOC_CTA_LINK_EXISTS');
  const isCurrent=({style})=>{
   const rgb=style.foregroundColor?.color?.rgbColor;
   return style.link?.url===job.payload.url&&style.underline!==true&&rgb?.red===1&&rgb?.green===1&&rgb?.blue===1;
  };
  const requests=[],terminators=[];
  for(const {start,end,chars,followingStyle} of fragments){
   if(chars.every(isCurrent))continue;
   requests.push({updateTextStyle:{
    range:{startIndex:start,endIndex:end,tabId},
    textStyle:{link:{url:job.payload.url},underline:false,foregroundColor:{color:{rgbColor:{red:1,green:1,blue:1}}}},
    fields:'link,underline,foregroundColor',
   }});
   if(binding.sourceMode==='classroom_homework'&&followingStyle){
    // Google Docs can extend a text-style change into the paragraph terminator.
    const {foregroundColor,underline}=followingStyle;
    const textStyle={...(foregroundColor?{foregroundColor}:{}),...(underline!==undefined?{underline}:{})};
    requests.push({updateTextStyle:{range:{startIndex:end,endIndex:end+1,tabId},
     textStyle,fields:'foregroundColor,underline'}});
    terminators.push({index:end,style:textStyle});
   }
  }
  if(terminators.length)return {revisionId:document.revisionId,verified:false,requests,terminators};
  return {revisionId:document.revisionId,verified:requests.length===0,requests};
 }
 if(job.kind!=='status')fail('DOC_STATUS_INVALID');
 if(job.payload.link&&!/^https:\/\//.test(job.payload.link))fail('DOC_LINK_INVALID');
 return planDocsStatus({
  revisionId:document.revisionId,tabId,runs:runs(scope.cell.content),existing:cellText(scope.cell),
  previous:binding.last_doc_text,text:job.payload.text,link:job.payload.link,
  prefix:contract.prefix||HOMEWORK_PREFIX,requirePrevious:true,linkError:'DOC_LINK_INVALID',fail,
 });
}

// Adapter nhận token qua auth private. Không nhận documentId hoặc token từ URL public.
export function createReading67GoogleDocs(auth,{fetcher=fetch}={}){
 async function call(documentId,suffix,body,timeoutMs=10000){
  const access=await auth.getAccessToken(),token=typeof access==='string'?access:access.token;
  const response=await fetcher('https://docs.googleapis.com/v1/documents/'+encodeURIComponent(documentId)+suffix,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(Math.min(10000,timeoutMs))});
  if(!response.ok){const code=[401,403,404,429].includes(response.status)||response.status>=500?'DOC_HTTP_'+response.status:'DOC_RETRY';throw Object.assign(new WebGradingError(code,503), {retryAfter:response.headers?.get('Retry-After')});}
  return response.json();
 }
 return {read:(id,{timeoutMs,publishedOnly=false}={})=>call(id,'?includeTabsContent=true'
  +(publishedOnly?'&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS':''),undefined,timeoutMs),write:(id,plan)=>{
  requireReading67DocsRevision(plan);
  return call(id,':batchUpdate',{requests:plan.requests,writeControl:{requiredRevisionId:plan.revisionId}});
 }};
}

export function requireReading67DocsRevision(plan){
 if(typeof plan.revisionId!=='string'||!plan.revisionId.trim())fail('DOC_WRITE_UNAVAILABLE');
}
