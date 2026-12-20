import {createHash} from 'node:crypto';

const minute=60_000;
const hash=id=>createHash('sha256').update(id).digest('hex');
const shard=(key,n)=>Number.parseInt(hash(key).slice(0,8),16)%n;
const tick=(at,key,period)=>Math.floor((at/minute-shard(key,period))/period);

// A rollout only changes timing. Eligibility is always read from the current
// scope and the product. There is no list of approved classes in this module.
export function createCtaCadence(value='off'){
  if(value==='off')return null;
  if(typeof value!=='string'||!/^(all|pilot:[1-9][0-9]{0,19}|group:(25|50))$/.test(value))
    throw Error('CTA_CADENCE_INVALID');
  const [mode,selection]=value.split(':');
  const includes=id=>mode==='all'||(mode==='pilot'?id===selection:shard(id,100)<Number(selection));
  return Object.freeze({mode,includes,mainPeriod:(mode==='all'?30:15)*minute,
    mainDue:(id,now)=>!includes(id)||Math.floor(now/(15*minute))%2===0});
}

// Readers are distinct per credential. Only inventory pages can be shared in
// the same scan. The product still reads the authority and proof itself.
export function createInventoryMemo(reader){
  const seen=new Map();
  async function get(path,query={}){
    if(!path.endsWith('/studentSubmissions')||!query.fields||!query.pageSize)return reader(path,query);
    const key=JSON.stringify([path,Object.entries(query).sort(([a],[b])=>a.localeCompare(b))]);
    if(!seen.has(key)){
      if(seen.size>=256)seen.delete(seen.keys().next().value);
      const task=Promise.resolve().then(()=>reader(path,query));
      seen.set(key,task);
      task.catch(()=>{if(seen.get(key)===task)seen.delete(key);});
    }
    return seen.get(key);
  }
  return {get,reset:()=>seen.clear()};
}

export const workKeyTag=key=>hash(key).slice(0,16);
export function classroomRequestInfo(url){
  const parts=url.pathname.split('/').filter(Boolean);
  const index=parts.indexOf('courses');
  const id=parts[index+1],work=parts[index+3];
  const kind=parts.at(-1);
  const requestType=kind==='courses'?'classes':kind==='studentSubmissions'?'copies':
    kind==='courseWork'?(url.searchParams.get('courseWorkStates')==='DRAFT'?'drafts':'published'):
    parts.includes('studentSubmissions')?'permission':parts.includes('courseWork')?'assignment':
    parts.includes('teachers')||parts.includes('students')?'membership':'course';
  return {requestType,page:url.searchParams.has('pageToken')?'continuation':'first',
    ...(index>=0&&id?{classKey:hash(id).slice(0,16)}:{}),
    ...(index>=0&&work&&parts[index+2]==='courseWork'?{workKey:workKeyTag(id+'/'+work)}:{})};
}

// Persist only completed reads. A missed slot remains due after a restart.
// The one-minute timer drives the queue, not a one-minute rescan of all classes.
export function createScheduleLedger(cadence,state,clock){
  const now=clock(),slot=Math.floor(now/minute);
  const last=state.scanHeads??={},draft=state.draftReads??={};
  const includes=cadence.includes;
  const headDue=id=>!includes(id)||last[id]!==tick(now,id,3);
  const sawHead=id=>{if(includes(id))last[id]=tick(now,id,3);};
  const drafts=(list,max,watched)=>{
    const active=new Set(list.map(c=>c.courseId));
    for(const id of Object.keys(draft))if(!active.has(id))delete draft[id];
    const old=[],fast=[],other=[];
    for(const c of list){
      const id=c.courseId;
      if(!includes(id)){old.push(c);continue;}
      const important=watched.has(id);
      const due=important?tick(now,id,3)!==draft[id]?.round:slot-(draft[id]?.at??-Infinity)>=15;
      if(due)(important?fast:other).push(c);
    }
    // Classroom-only courses must still be observed. Spread cold draft reads
    // over 15 minutes. K67 and recently scheduled classes keep the fast lane.
    const age=(a,b)=>(draft[a.courseId]?.at??-1)-(draft[b.courseId]?.at??-1);
    const legacyLimit=old.length?Math.ceil(max*old.length/list.length):0;
    const coldLimit=Math.ceil((list.length-old.length)/15);
    return [...fast.sort(age),...old.sort(age).slice(0,legacyLimit),...other.sort(age).slice(0,coldLimit)].slice(0,max);
  };
  function sawDraft(id){draft[id]={at:slot,round:tick(now,id,3)};}
  return {includes,headDue,sawHead,drafts,sawDraft,mode:cadence.mode};
}

// A reader belongs to one immutable credential and permission scope. Never
// retain a completed response or share a personal copy or a write preflight.
export function createTemplateReads(){
  const pending=new Map();
  return (key,read)=>{
    if(pending.has(key))return pending.get(key);
    if(pending.size>=128)return read();
    const task=Promise.resolve().then(read).finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  };
}

export function createInspectionDelay(clock){
  const entries=new Map();
  return {
    waiting(key,version){
      const item=entries.get(key);
      if(!version||item?.version!==version){entries.delete(key);return false;}
      return item.until>clock();
    },
    record(key,version,reason){
      const item=entries.get(key);
      entries.delete(key);
      if(!version||!['DOC_CODE_MISMATCH','DOCUMENT_OWNER_MISMATCH','CTA_OWNER_CHANGED','CTA_PRACTICE_CODE_MISMATCH','CTA_PRACTICE_HISTORICAL_LAYOUT','CTA_HOMEWORK_HISTORICAL_LAYOUT'].includes(reason))return;
      const step=item?.version===version&&item.reason===reason?Math.min(2,item.step+1):0;
      if(entries.size>=4096)entries.delete(entries.keys().next().value);
      entries.set(key,{version,reason,step,until:clock()+[5,15,30][step]*minute});
    }
  };
}
