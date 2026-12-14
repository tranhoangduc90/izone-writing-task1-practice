import {LIVING_IDEAS,LIVING_OUTLINE,LIVING_POLICY,LIVING_TITLE,LIVING_TOPIC} from './writing-practice02-share.mjs';
// Cấu hình cũ chỉ dùng khi đọc registry Lesson 5 chưa chuyển đổi; không chứa rubric.
// Registry mới sở hữu đề, nhãn giao diện, rubric và lớp trong cùng một file riêng tư.
export const LEGACY_LESSON5={
 activity:'lesson5',number:5,title:'Mua đồ không cần thiết',shortTitle:'Mua đồ không cần thiết',body:2,
 topic:'Many people buy products that they do not really need and replace old products with new ones unnecessarily. Why do people buy things they do not need? Do you think this is a good thing?',
 aInstruction:'Có bám sát đề không? Tả rõ việc mua đồ không cần thiết hoặc tình tiết xảy ra ngay sau việc mua.',
 ideaHint:'Chọn tác hại bạn sẽ bàn luận trong thân bài này.',promptVersion:'lesson5-rubric-v3'
};
const fields=['preparationMode','preparationKind','solutionOptions','rosterScope','handoutMode','bodies','helpTitle','helpItems','description','workflowMode','workflowVersion','whyOptions','objective','activity','number','title','shortTitle','body','topic','aInstruction','ideaHint','promptVersion','classes','defaultClass'];
import {LESSON4_SHARE_POLICY,LESSON4_TITLE,LESSON4_TOPIC} from './writing-lesson4-share.mjs';
import {LESSON6_SHARE_POLICY,LESSON6_TITLE,LESSON6_TOPIC} from './writing-lesson6.mjs';

import {FASHION_SHARE_POLICY,FASHION_IDEAS_TITLE,FASHION_TOPIC} from './writing-fashion-homework.mjs';

import {PRACTICE01_IDEAS,PRACTICE01_SHARE_POLICY,PRACTICE01_TITLE,PRACTICE01_TOPIC} from './writing-practice01-share.mjs';

const shareLessons = new Map([
 [LIVING_IDEAS,{policy:LIVING_POLICY,title:LIVING_TITLE,topic:LIVING_TOPIC}],
 [PRACTICE01_IDEAS, {policy:PRACTICE01_SHARE_POLICY,title:PRACTICE01_TITLE,topic:PRACTICE01_TOPIC}],
 ['lesson8', {policy:FASHION_SHARE_POLICY,title:FASHION_IDEAS_TITLE,topic:FASHION_TOPIC}],
 ['lesson4', {policy:LESSON4_SHARE_POLICY,title:LESSON4_TITLE,topic:LESSON4_TOPIC}],
 ['lesson6', {policy:LESSON6_SHARE_POLICY,title:LESSON6_TITLE,topic:LESSON6_TOPIC}],
]);

export function publicLesson(lesson){return Object.fromEntries([...fields,'outlineOnly','sharePolicy'].filter(k=>lesson[k]!==undefined).map(k=>[k,lesson[k]]));}
export function validateLesson(value,key){
 const share = shareLessons.get(key);
 if((share||value?.sharePolicy!==undefined)&&(!share||value?.sharePolicy!==share.policy||value.outlineOnly!==true||value.title!==share.title||value.topic!==share.topic))throw new Error('LESSON_CONFIG_INVALID');
 if(value?.outlineOnly!==undefined&&(value.outlineOnly!==true||value.handoutMode!=='two-bodies-v1'||value.preparationMode!==undefined))throw new Error('LESSON_CONFIG_INVALID');
 if(value?.rosterScope!==undefined&&value.rosterScope!=='lesson')throw new Error('LESSON_CONFIG_INVALID');
 if(value?.preparationKind!==undefined&&(!['opinion-v1','discussion-v1'].includes(value.preparationKind)||value.preparationMode!=='ideas-first-v1'||value.handoutMode!=='two-bodies-v1'||!Array.isArray(value.solutionOptions)||value.solutionOptions.length!==2||value.solutionOptions.some(x=>typeof x!=='string'||!x.trim()||x.length>120)||new Set(value.solutionOptions).size!==2))throw new Error('LESSON_CONFIG_INVALID');
 if(value?.solutionOptions!==undefined&&!['opinion-v1','discussion-v1'].includes(value.preparationKind))throw new Error('LESSON_CONFIG_INVALID');
 if(value?.preparationMode!==undefined&&value.preparationMode!=='ideas-first-v1')throw new Error('LESSON_CONFIG_INVALID');
 if(value?.preparationMode!==undefined&&value.handoutMode!=='two-bodies-v1')throw new Error('LESSON_CONFIG_INVALID');
 if(value?.handoutMode==='two-bodies-v1'){
  const practice = value.number===2&&[LIVING_IDEAS,LIVING_OUTLINE].includes(key)&&value.topic===LIVING_TOPIC||
    value.number===1 && ['practice01-ideas','practice01-outline'].includes(key) && value.topic===PRACTICE01_TOPIC;
  const numberedLesson = /^lesson[1-9]\d*$/.test(key) && key==='lesson'+value.number;
  if(value.activity!==key||!(practice||numberedLesson)||value.workflowMode!=='whole-chain-v1'||value.objective!=='BAX'||['title','shortTitle','topic','aInstruction','ideaHint','promptVersion','description','helpTitle'].some(k=>typeof value[k]!=='string'||!value[k].trim())||!Array.isArray(value.classes)||!value.classes.length||value.classes.some(c=>typeof c!=='string'||!c.trim())||!Array.isArray(value.bodies)||value.bodies.length!==2||value.bodies.some((b,i)=>b.body!==i+1||b.objective!=='BAX'||['title','focus','ideaHint','topicInstruction','chainInstruction','comparisonInstruction'].some(k=>typeof b[k]!=='string'||!b[k].trim()))||!Array.isArray(value.helpItems)||value.helpItems.length!==3||value.helpItems.some(x=>typeof x!=='string'||!x.trim())||value.defaultClass!==undefined&&!value.classes.includes(value.defaultClass))throw new Error('LESSON_CONFIG_INVALID');
  const safe={...value,bodies:value.bodies.map(b=>Object.fromEntries(['body','objective','title','focus','ideaHint','topicInstruction','chainInstruction','comparisonInstruction'].map(k=>[k,b[k]])))};
  return publicLesson(safe);
 }
 if(value?.handoutMode!==undefined)throw new Error('LESSON_CONFIG_INVALID');
 if(!value||value.activity!==key||!/^lesson[1-9]\d*$/.test(key)||!Number.isSafeInteger(value.number)||key!=='lesson'+value.number||!((!value.workflowMode||value.workflowMode==='guided-bax-v1')&&value.body===2||value.workflowMode==='whole-chain-v1'&&value.body===1)||['title','shortTitle','topic','aInstruction','ideaHint','promptVersion'].some(k=>typeof value[k]!=='string'||!value[k].trim())||!Array.isArray(value.classes)||!value.classes.length||value.classes.some(c=>typeof c!=='string'||!c.trim()))throw new Error('LESSON_CONFIG_INVALID');
 if(value.workflowMode==='whole-chain-v1'&&(!Array.isArray(value.whyOptions)||value.whyOptions.length!==3||value.whyOptions.some(x=>typeof x!=='string'||!x.trim())||value.objective!=='WHY'))throw new Error('LESSON_CONFIG_INVALID');
 if(value.defaultClass!==undefined&&!value.classes.includes(value.defaultClass))throw new Error('LESSON_CONFIG_INVALID');
 return publicLesson(value);
}
