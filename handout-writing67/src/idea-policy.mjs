// Only an authenticated Writing entry may opt into the new completion contract.
// Independent Handouts (including a separate session for the very same lesson) keep their rules.
import {createHash} from 'node:crypto';

const trafficId=/^hw-classroom-writing-lesson11-([1-9]\d{0,19})-[1-9]\d{0,19}$/;
const standard={version:1,minimum:[2,2],depth:[],autoOpen:true};
// A legacy writing assignment can share its row with an independent Handout.
// Mark only the authenticated request. A symbol never goes into the saved JSON.
const writingView=Symbol('verified-writing');
export function forWriting(session,owner){
  const n=session.activity?.slice(6);
  if(['3','5','7','9'].includes(n)&&owner==='writing'+n+'-'+(n==='9'?'homework-':'')+session.ref)
    Object.defineProperty(session,writingView,{value:true,configurable:true});
  return session;
}
export function ideaPolicy(session) {
  const assignment=session.writingEntry?.assignmentId;
  if(session.activity==='lesson11' && session.writingEntry?.contentVersion===1 &&
     session.handoutMode==='two-bodies-v1' && session.preparationMode==='ideas-first-v1' &&
     trafficId.test(assignment) && session.classRef==='classroom-'+trafficId.exec(assignment)[1])
    return {...standard,minimum:[1,2],depth:[1]};
  const n=session.activity?.match(/^lesson([3-9])$/)?.[1];
  if(n){
    const classroom=/^hw-classroom-(writing-lesson[4-9]|fast-food-intro)-([1-9]\d{0,19})-[1-9]\d{0,19}$/.exec(assignment);
    const privateLesson=classroom && classroom[1]===(n==='3'?'fast-food-intro':'writing-lesson'+n) &&
      session.classRef==='classroom-'+classroom[2];
    const existingHomework=['4','6','8'].includes(n)&&/^hw-k67-writing-lesson[468]-\d+$/.test(assignment)&&
      assignment.startsWith('hw-k67-writing-lesson'+n+'-');
    if(session[writingView]||privateLesson||existingHomework){
      const minimum=n==='6'?[1,2]:n==='8'?[2,1]:[2,2];
      return {...standard,minimum,autoOpen:['5','7','9'].includes(n)};
    }
  }
  const practice=/^practice0([12])-(ideas|outline)$/.exec(session.activity);
  if(practice && session.writingEntry?.contentVersion===1 &&
      /^hw-k67-writing-practice0[12]-[0-9a-f-]{36}$/i.test(assignment)&&
      assignment.startsWith('hw-k67-writing-practice0'+practice[1]+'-')){
    const outline=practice[2]==='outline',skills=practice[1]==='1';
    return {...standard,minimum:skills?[1,1]:[2,1],depth:outline?(skills?[1,2]:[2]):[],autoOpen:outline};
  }
  return null;
}

export const optionalIdea=(s,field)=>{
  const match=/^body([12])_idea2$/.exec(field);
  return !!match && ideaPolicy(s)?.minimum[Number(match[1])-1]===1;
};
export const allowsDepth=(s,b)=>ideaPolicy(s)?.depth.includes(b)===true;
// Pause new depth requests per activity while retaining previously approved outlines.
export const depthPaused=s=>(process.env.HANDOUT67_PAUSE_DEPTH||'').split(',').some(entry=>
  ['*',s.activity].includes(entry.trim()));
export const depthSection=key=>/^body[12]_depth$/.test(key);
const has=(s,k)=>s.steps?.[k]?.status==='passed';
const prefix=b=>'body'+b+'_';
export const chainFields=(b,i)=>['idea','a','x','b'].map(k=>prefix(b)+k+i);
export const depthFields=b=>[prefix(b)+'topicSentence',...chainFields(b,1)];
export function depthBasis(s,b) {
  const r=s.responses;
  const values=[s.ref,s.activity,s.writingEntry?.assignmentId,b,r.chosenSolution,
    s.practice01IdeaSource?.version,s.practice01IdeaSource?.stance,
    ...depthFields(b).map(k=>r[k])];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
export function depthApproved(s,b){
  const p=prefix(b),approval=s.steps?.[p+'depth']?.approval;
  return allowsDepth(s,b)&&has(s,p+'topic')&&has(s,p+'si1')&&!has(s,p+'si2')&&
    has(s,p+'depth')&&approval?.source==='ai'&&approval.basis===depthBasis(s,b);
}
export function effectiveOutline(s,workflow){
  const one=[1,2].filter(b=>depthApproved(s,b));
  const drafts=new Set(one.flatMap(b=>chainFields(b,2)));
  const sections=workflow.order.map(k=>one.some(b=>k===prefix(b)+'si2')?k.replace('si2','depth'):k);
  const fields=Object.values(workflow.fields).flat().filter(k=>!drafts.has(k));
  const responses=Object.fromEntries(fields.map(k=>[k,s.responses[k]]));
  const complete=sections.every(k=>has(s,k))&&fields.every(k=>String(responses[k]??'').trim());
  return {one,sections,responses,complete};
}
export function emptyIdea(value){
  return !String(value??'').trim()||/^(?:[\p{P}\s…_]+|để sau|n\/?a|tbd)$/iu.test(String(value).trim());
}
export function sameIdea(a,b){
  const key=x=>String(x??'').normalize('NFC').toLowerCase().replace(/[\p{P}\s]+/gu,'');
  return !!key(a)&&key(a)===key(b);
}
