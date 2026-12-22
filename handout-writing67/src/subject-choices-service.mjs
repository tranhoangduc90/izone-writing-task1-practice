import {randomUUID,createHash} from 'node:crypto';
import {workflowFor} from './workflow.mjs';
import {queueLesson4Share,normalizeLesson4Share} from './writing-lesson4-share.mjs';
import {readChain,resumeText,sources} from './share-chain.mjs';
import {SUBJECT_ACTIVITY,subjectLinks,subjectScopes} from './subject-choices-worker.mjs';
import {SUBJECT_POLICY,SUBJECT_TOPIC} from './subject-choices-share.mjs';

import {basis,fields,steps} from './subject-choices-outcome.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,128}$/.test(v);
const fail=(code,status=422)=>{throw Object.assign(Error(code),{code,status});};
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const validText=v=>typeof v==='string'&&v.length<=5000&&!v.includes('\0');
const active=p=>['processing','queued','needs_review'].includes(p?.status);
function identity({classRef,studentRef,assignmentId,contentVersion}){
  const prefix='hw-k67-writing-subject-choices-';
  if(!id(classRef)||!id(studentRef)||contentVersion!==1||
    typeof assignmentId!=='string'||!assignmentId.startsWith(prefix)||!uuid.test(assignmentId.slice(prefix.length)))
    fail('WRITING_ENTRY_REQUIRED',403);
  return JSON.stringify([SUBJECT_ACTIVITY,classRef,studentRef,assignmentId,contentVersion]);
}
function initial(ref,{classRef,studentRef,assignmentId,contentVersion}){
  const s={ref,classRef,studentRef,activity:SUBJECT_ACTIVITY,version:1,writingEntry:{assignmentId,contentVersion},
    jobs:[],operations:{},steps:{},checks:{},history:[],responses:Object.fromEntries(fields.map(k=>[k,'']))};
  for(const key of workflowFor(s).order)s.steps[key]={};
  return s;
}
const ready=(s,k)=>s.checks[k]?.passed===true&&s.checks[k].basis===basis(s,k);
function view(s){
  const p=s.practice;
  return {session:{ref:s.ref,activity:s.activity,version:s.version,responses:s.responses,
    links:s.links,practice:p?{id:p.id,status:p.status,stage:p.stage,message:p.message}:null,
    evidence:s.received?.evidence,checks:s.checks,history:s.history.slice(-12),
    canWrite:steps.every(k=>ready(s,k))}};
}
function snapshot(s){
  if(!steps.every(k=>ready(s,k))||!s.received||active(s.practice))fail('SUBJECT_NOT_READY',409);
  const body={question:SUBJECT_TOPIC,ref:s.ref,version:s.version,profile:SUBJECT_POLICY,
    source:{ref:s.received.id,version:s.received.version},responses:s.responses,vocabulary:s.checks.vocabulary.groups};
  return {outline:{...body,fingerprint:hash(body)}};
}
export function createSubjectService({store,readShare,clock=Date.now}){
  return async input=>{
    const key=identity(input);
    const {action,ref,version,requestId}=input;
    if(action==='open')return view(await store.open(key,r=>initial(r,input)));
    const stored=await store.readIdentity(key);
    if(!stored||stored.ref!==ref||stored.activity!==SUBJECT_ACTIVITY)fail('WRITING_ENTRY_REQUIRED',403);
    if(action==='read')return view(stored);
    if(action==='resume'){
      const part=input.part;
      if(!['reading','choices'].includes(part))fail('SHARE_URL_INVALID');
      const urls=sources(input.urls,normalizeLesson4Share,2);
      const scope=subjectScopes(ref)[part];
      return resumeText((await readChain(urls,readShare,scope)).messages,scope);
    }
    return store.edit(ref,s=>{
      if(s.ref!==ref||identity({...s,...s.writingEntry})!==key)fail('WRITING_ENTRY_REQUIRED',403);
      if(action!=='snapshot'&&!uuid.test(requestId))fail('SUBJECT_REQUEST_INVALID');
      const signature=hash([action,input.links,input.responses,input.section,version]);
      if(action!=='snapshot'&&Object.hasOwn(s.operations,requestId)){
        if(s.operations[requestId].signature!==signature)fail('SUBJECT_REQUEST_CONFLICT',409);
        return view(s);
      }
      if(version!==s.version)fail('SUBJECT_VERSION_CHANGED',409);
      if(action==='snapshot')return snapshot(s);
      if(action==='share'){
        const links=subjectLinks(input.links);
        const url=JSON.stringify(links);
        if(s.practice?.status==='needs_review')fail('SUBJECT_RECONCILE',409);
        if(s.practice?.url===url&&active(s.practice))return view(s);
        if(s.received?.url===url&&s.practice?.status==='accepted')return view(s);
        queueLesson4Share(s,{url,requestId,policy:SUBJECT_POLICY},clock());
        s.practice.stage='share';
        s.links=links;
        delete s.received;
        s.checks={};
      }else if(action==='save'){
        if(!s.received)fail('SUBJECT_SHARE_REQUIRED',409);
        const patch=input.responses;
        if(!patch||typeof patch!=='object'||!Object.keys(patch).length||
          Object.keys(patch).some(k=>!fields.includes(k)||!validText(patch[k])))fail('SUBJECT_FIELDS_INVALID');
        Object.assign(s.responses,patch);
        for(const section of steps){
          if(s.checks[section]?.basis!==basis(s,section))delete s.checks[section];
        }
      }else if(action==='check'){
        const {section}=input;
        if(!s.received||!steps.includes(section)||!s.responses.sheet.trim())fail('SUBJECT_SHARE_REQUIRED',409);
        if(active(s.practice))fail('SUBJECT_BUSY',409);
        if(section==='overview'&&!s.responses.overview.trim())fail('SUBJECT_OVERVIEW_EMPTY');
        if(section!=='overview'&&(!ready(s,'overview')||![s.responses.body1,s.responses.body2].some(v=>v.trim())))
          fail('SUBJECT_OUTLINE_REQUIRED');
        if(section==='vocabulary'&&!ready(s,'outline'))fail('SUBJECT_OUTLINE_REQUIRED');
        if(ready(s,section))return view(s);
        s.practice={id:randomUUID(),requestId,policy:SUBJECT_POLICY,stage:section,basis:basis(s,section),
          queuedAt:clock(),status:'queued',message:'Đã nhận yêu cầu, đang chờ kiểm tra.'};
      }else fail('NOT_FOUND',404);
      s.operations[requestId]={signature,action};
      s.version++;
      return view(s);
    },requestId);
  };
}
