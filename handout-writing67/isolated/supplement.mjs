// Isolated v2 adapter. Never pass a grouped batch through the legacy split-by-URL webhook.
import {createHash} from 'node:crypto';
import {sources,readChain,resumeText} from '../src/share-chain.mjs';
import {normalizeLesson4Share} from '../src/writing-lesson4-share.mjs';
const requireValue=(ok,code)=>{if(!ok)throw new Error(code)};
function identity(context){
 const {classCode,studentId}=context;
 requireValue(classCode==='IC2314'&&typeof studentId==='string'&&studentId.trim(),'NO_STUDENT');
 return [classCode,studentId];
}
function group(item,context){
 const owner=identity(context);
 const assignment=context.assignments.get(item.assignment);
 requireValue(assignment?.opening&&assignment.version,'UNKNOWN_ASSIGNMENT');
 const links=sources(item.links,normalizeLesson4Share);
 requireValue(links.length,'EMPTY');
 const scope=[...owner,item.assignment,assignment.version];
 const key=createHash('sha256').update(JSON.stringify([scope,links])).digest('hex');
 return {scope,links,key,opening:assignment.opening};
}
async function transcript(g,context){
 const chain=await readChain(g.links,context.read,g.scope);
 requireValue(chain.messages?.[0]?.role==='user'&&chain.messages[0].text===g.opening,'WRONG_EXERCISE');
 return chain.messages;
}
export async function continueGroup(item,context){
 const g=group(item,context);
 requireValue(g.links.length<3,'FULL');
 return resumeText(await transcript(g,context),g.scope);
}
export function preview(batch,context){
 requireValue(batch.version===2&&Array.isArray(batch.groups)&&batch.groups.length&&batch.groups.length<=10,'INVALID_BATCH');
 const groups=batch.groups.map(item=>group(item,context));
 const links=groups.flatMap(g=>g.links);
 requireValue(links.length<=10&&new Set(links).size===links.length,'LIMIT_OR_DUPLICATE');
 return {groups,title:groups.length+' bài · '+links.length+' link'};
}
// enqueueOnce must atomically claim the group key, including when the previous request timed out.
export async function receive(batch,context){
 const {groups,title}=preview(batch,context);
 const results=[];
 for(const g of groups){
  let messages;
  try{messages=await transcript(g,context);}
  catch{results.push('review');continue;}
  try{
   const receipt=await context.enqueueOnce({key:g.key,scope:g.scope,links:g.links,messages});
   results.push(receipt?.key===g.key?'received':'unknown');
  }catch{results.push('unknown');}
 }
 return {title,results};
}
