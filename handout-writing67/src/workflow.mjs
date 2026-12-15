import {LIVING_POLICY,livingIdeas} from './writing-practice02-share.mjs';
import {isLesson6Outline,lesson6OutlineRelation,LESSON6_SHARE_POLICY,LESSON6_STANCES} from './writing-lesson6.mjs';

import {FASHION_SHARE_POLICY,FASHION_STANCES,isFashionIdeas} from './writing-fashion-homework.mjs';
import {PRACTICE01_SHARE_POLICY,isPractice01Ideas} from './writing-practice01-share.mjs';

// Hai thân bài dùng cùng chính sách chấm; khóa có tiền tố giữ đúng nguồn–đích khi lưu/AI trả muộn.
export const GUIDED='guided-bax-v1', WHOLE='whole-chain-v1', MULTI='two-bodies-v1';
export const PREPARATION='ideas-first-v1';
export const Q51_PAIR='q51_pair';
export const SOLUTIONS=['Đường tàu và tàu điện ngầm','Thêm đường và mở rộng đường bộ'];
export const PLAN_FIELDS=['chosenSolution','body1_idea1','body1_idea2','body2_idea1','body2_idea2'];
// Lập trường là biến thể cấu hình của cùng hành trình; bài cũ giữ nguyên schema và lựa chọn.
export const OPINION='opinion-v1', DISCUSSION='discussion-v1';
// Lesson 15 phiên cũ đã lưu profile opinion trước khi bỏ hai ô lập trường.
const preparationKindOf=s=>s.activity==='lesson15'&&s.preparationKind===OPINION?DISCUSSION:s.preparationKind;
export const AGREEMENT_LEVELS=['Đồng ý hoàn toàn','Phản đối hoàn toàn','Đồng ý một phần'];
export const OUTLINE_DIRECTIONS={agree:'Nghiêng về đồng ý',disagree:'Nghiêng về phản đối',balanced:'Cân bằng hai phía'};
export const isBodyOutline=s=>s.outlineOnly===true;
export const isTwoQuestionOutline=s=>isBodyOutline(s)&&(s.activity==='lesson4'||isFashionIdeas(s));
export const validOutlineDirection=value=>typeof value==='string'&&Object.hasOwn(OUTLINE_DIRECTIONS,value);
export const validOutlineStance=(s,value)=>livingIdeas(s)?['positive','negative'].includes(value):isLesson6Outline(s)?typeof value==='string'&&Object.hasOwn(LESSON6_STANCES,value):validOutlineDirection(value);
export function fashionDirections(session) {
  const normalize = value => FASHION_STANCES.includes(value) ? value : null;
  return {chat:normalize(session.practice?.stance),body:normalize(session.steps?.body2_topic?.fashionStance)};
}

export function practice01StanceRelation(session) {
  if(livingIdeas(session)){
    if(session.practice?.status!=='accepted'||session.practice.policy!==LIVING_POLICY||
      !validOutlineStance(session,session.responses.stance)||
      session.steps.body1_topic?.status!=='passed'||session.steps.body1_topic.direction!=='reasons'||
      session.steps.body2_topic?.status!=='passed')return 'waiting';
    return session.steps.body2_topic.direction===session.responses.stance?'passed':'stance';
  }
  if(session.practice?.status!=='accepted'||session.practice.policy!==PRACTICE01_SHARE_POLICY)return 'waiting';
  const {stance}=session.responses;
  const steps=[session.steps.body1_topic,session.steps.body2_topic];
  if(!validOutlineDirection(stance)||steps.some(step=>step?.status!=='passed'||!validOutlineDirection(step.direction)))return 'waiting';
  const [first,second]=steps.map(step=>step.direction);
  if(stance==='balanced')return first!==second||first==='balanced'?'passed':'stance';
  return [first,second].includes(stance)?'passed':'stance';
}

// An old, already completed Lesson 6 keeps its result. Once a learner
// revises the plan, or a pending check returns, apply the current rule.
export function legacyLesson6(s) {
  return isLesson6Outline(s)&&!!ideaPolicy(s)&&!s.ideaRuleVersion&&
    !s.responses?.body2_idea2?.trim()&&s.practice?.status==='accepted'&&s.practice.policy===LESSON6_SHARE_POLICY&&
    lesson6OutlineRelation(s.responses.stance,[s.steps?.body1_topic,s.steps?.body2_topic])==='passed';
}
export const needsSecondIdea=s=>isLesson6Outline(s)&&!!ideaPolicy(s)&&
 !s.responses?.body2_idea2?.trim()&&!legacyLesson6(s);
export function outlineRelation(s){
 if(isPractice01Ideas(s)){
  const stance=practice01StanceRelation(s);
  // Legacy approvals already used for handoff have no explicit pair review step.
  if(livingIdeas(s)&&!s.steps[Q51_PAIR])return 'waiting';
  if(stance!=='passed'||!s.steps[Q51_PAIR])return stance;
  return s.steps[Q51_PAIR].status==='passed'?'passed':'waiting';
 }
 const steps=[s.steps?.body1_topic,s.steps?.body2_topic];
 if(isFashionIdeas(s)){
  if(s.practice?.status!=='accepted'||s.practice.policy!==FASHION_SHARE_POLICY||
    steps.some(step=>step?.status!=='passed'))return 'waiting';
  const {chat,body}=fashionDirections(s);
  if(chat===null||body===null)return 'fashion_stance_unknown';
  return chat===body?'passed':'fashion_stance';
 }
 if(isTwoQuestionOutline(s))return steps.every(step=>step?.status==='passed')?'passed':'waiting';
 const stance=s.responses?.stance;
 if(isLesson6Outline(s)){
  if(s.practice?.status!=='accepted'||s.practice.policy!==LESSON6_SHARE_POLICY)return 'waiting';
  const relation=lesson6OutlineRelation(stance,steps);
  return relation==='passed'&&needsSecondIdea(s)?'waiting':relation;
 }
 if(!validOutlineDirection(stance)||steps.some(step=>step?.status!=='passed'||!validOutlineDirection(step.direction)))return 'waiting';
 const [first,second]=steps.map(step=>step.direction);
 if(first===second)return first===stance?'passed':'stance';
 if(first==='balanced'||second==='balanced')return (first==='balanced'?second:first)===stance?'passed':'stance';
 return stance==='balanced'||second===stance?'passed':'order';
}
export const planFields=s=>preparationKindOf(s)===OPINION?['agreementLevel','chosenSolution','positionLimit',...PLAN_FIELDS.slice(1)]:PLAN_FIELDS;
export const solutionsFor=s=>s.solutionOptions||SOLUTIONS;
export const preparationContext=s=>isOpinion(s)||isDiscussion(s)?{preparationKind:preparationKindOf(s),solutionOptions:[...s.solutionOptions]}:{};
export const isOpinion=s=>isPrepared(s)&&preparationKindOf(s)===OPINION;
export const isDiscussion=s=>isPrepared(s)&&preparationKindOf(s)===DISCUSSION;
import {ideaPolicy,optionalIdea,depthApproved} from './idea-policy.mjs';
export function requiredFields(s,section){return workflowFor(s).fields[section].filter(k=>
 !optionalIdea(s,k)&&(k!=='positionLimit'||s.responses?.agreementLevel===AGREEMENT_LEVELS[2])&&(!isLesson6Outline(s)||ideaPolicy(s)||!k.endsWith('_idea2')));}
export function preparationError(s){
 if(!solutionsFor(s).includes(s.responses?.chosenSolution))return 'SOLUTION_INVALID';
 if(!isOpinion(s))return null;
 const level=s.responses.agreementLevel;
 if(!AGREEMENT_LEVELS.includes(level))return 'AGREEMENT_INVALID';
 if(level!==AGREEMENT_LEVELS[2]&&s.responses.chosenSolution!==solutionsFor(s)[AGREEMENT_LEVELS.indexOf(level)])return 'AGREEMENT_SOLUTION_MISMATCH';
 return null;
}
export const ORDER=['topic','b1','a1','x1','b2','a2','x2'];
export const FIELDS={topic:['idea1','idea2','topicSentence'],b1:['b1'],a1:['a1'],x1:['x1'],b2:['b2'],a2:['a2'],x2:['x2']};
const whole={order:['topic','si1','si2'],fields:{topic:FIELDS.topic,si1:['a1','x1','b1'],si2:['a2','x2','b2']}};
export const isMulti=s=>s.handoutMode===MULTI;
export const isPrepared=s=>isMulti(s)&&s.preparationMode===PREPARATION;
export const isWhole=s=>s.workflowMode===WHOLE;
export const bodyIndexOf=key=>['outline','chosenSolution','agreementLevel','positionLimit'].includes(key)?0:Number(/^body([12])_/.exec(String(key))?.[1])||null;
export const localKey=key=>String(key).replace(/^body[12]_/,'');
export const bodyKey=(n,key)=>'body'+n+'_'+key;
export const vocabularyKey=(s,n,b)=>isMulti(s)?'body'+b:n;
export const jobStateKey=j=>j.kind==='grade'?j.section:(j.bodyIndex?'body'+j.bodyIndex+'_':'')+'vocab'+j.ideaIndex;
const multi={order:[1,2].flatMap(n=>whole.order.map(k=>bodyKey(n,k))),fields:Object.fromEntries([1,2].flatMap(n=>whole.order.map(k=>[bodyKey(n,k),whole.fields[k].map(f=>bodyKey(n,f))])))};
const prepared={order:['outline',...multi.order],fields:{outline:PLAN_FIELDS,...Object.fromEntries(Object.entries(multi.fields).map(([k,v])=>[k,localKey(k)==='topic'?[bodyKey(bodyIndexOf(k),'topicSentence')]:v]))}};
export function workflowFor(value={}){
 if(isBodyOutline(value)){
  const order=['body1_topic','body2_topic'];
  return {order,fields:Object.fromEntries(order.map((section,i)=>[section,FIELDS.topic.map(field=>bodyKey(i+1,field))]))};
 }
 const mode=value.workflowMode||GUIDED;
 if(![GUIDED,WHOLE].includes(mode))throw new Error('WORKFLOW_INVALID');
 return isPrepared(value)?(isOpinion(value)?{order:prepared.order,fields:{...prepared.fields,outline:planFields(value)}}:prepared):isMulti(value)?multi:mode===WHOLE?whole:{order:ORDER,fields:FIELDS};
}
export function bodyView(s,n){
 const prefix='body'+n+'_';
 return {...s,handoutMode:undefined,preparationMode:undefined,bodies:undefined,body:n,bodyIndex:n,
 responses:Object.fromEntries(Object.values(whole.fields).flat().map(k=>[k,s.responses?.[prefix+k]||''])),
 steps:Object.fromEntries(whole.order.map(k=>[k,s.steps?.[prefix+k]||{status:'draft',history:[],error:null}])),
 idea2Open:!!s.bodyProgress?.[n]?.idea2Open||!!ideaPolicy(s)?.autoOpen&&s.steps?.[prefix+'si1']?.status==='passed',vocabulary:s.vocabulary?.['body'+n]?{0:s.vocabulary['body'+n]}:{},
 processing:Object.fromEntries(Object.entries(s.processing||{}).filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),v])),
 teacherComments:(s.teacherComments||[]).filter(c=>c.section?.startsWith(prefix)).map(c=>({...c,section:localKey(c.section)})),
 commentThreads:(s.commentThreads||[]).filter(c=>c.field?.startsWith(prefix)).map(c=>({...c,section:localKey(c.section),field:localKey(c.field)})),
 submittedSections:(s.submittedSections||[]).filter(k=>k.startsWith(prefix)).map(localKey)};
}
export const sectionFor=(s,field)=>workflowFor(s).order.find(k=>workflowFor(s).fields[k].includes(field));
export const ideaPassed=(s,n,b)=>isMulti(s)?[1,2].includes(b)&&ideaPassed(bodyView(s,b),n):isWhole(s)?s.steps['si'+n]?.status==='passed':['b','a','x'].every(k=>s.steps[k+n]?.status==='passed');
export function available(s,key){
 if(isBodyOutline(s))return workflowFor(s).order.includes(key);
 if(isPrepared(s)){if(key==='outline')return true;if(s.steps.outline?.status!=='passed')return false;}
 if(isMulti(s)){
   const b=bodyIndexOf(key);
   if(localKey(key)==='si2'&&['passed','pending'].includes(s.steps?.[bodyKey(b,'depth')]?.status))return false;
   return !!b&&available(bodyView(s,b),localKey(key));
 }
 const order=workflowFor(s).order,i=order.indexOf(key);
 return i>=0&&(i===0||s.steps[order[i-1]]?.status==='passed')&&(!key.endsWith('2')||s.idea2Open||ideaPolicy(s)?.autoOpen===true&&ideaPassed(s,1));
}
export const vocabEligible=(s,n,b)=>isMulti(s)?[1,2].includes(b)&&n===0&&ideaPassed(s,1,b)&&(ideaPassed(s,2,b)||depthApproved(s,b)):isWhole(s)?n===0&&ideaPassed(s,1)&&ideaPassed(s,2):[1,2].includes(n)&&ideaPassed(s,n);
export const vocabFields=(n,b)=>(n===0?[1,2]:[n]).flatMap(i=>['a','x','b'].map(k=>(b?'body'+b+'_':'')+k+i));
export function bodyConfig(lesson,s,n){
 const original=lesson.bodies.find(b=>b.body===n);
 if(!isPrepared(lesson))return original;
 const options=solutionsFor(lesson),chosen=s.responses?.chosenSolution,valid=options.includes(chosen),other=options.find(x=>x!==chosen),solution=valid?(n===2?chosen:other):'';
 if(isDiscussion(lesson))return {...original,title:original.title+(solution?' · '+solution:'')};
 if(isOpinion(lesson))return {...original,title:(n===2?'Bảo vệ phương án ủng hộ':'Đánh giá phương án không ủng hộ')+(solution?' · '+solution:''),focus:original.focus+(s.responses?.agreementLevel?' Mức độ: '+s.responses.agreementLevel+'.':'')+(s.responses?.agreementLevel===AGREEMENT_LEVELS[2]?' Giữ điều kiện đã chốt: '+(s.responses.positionLimit||''):'')};
 return {...original,title:(n===2?'Bảo vệ phương án chọn':'Đánh giá phương án không chọn')+(solution?' · '+solution:''),focus:n===2?'Dùng hai idea đã chốt để làm rõ vì sao phương án bạn chọn tốt hơn.':'Dùng hai idea đã chốt để chỉ ra hạn chế của phương án không chọn; có thể khen mở đầu rồi chuyển sang hạn chế.'};
}
