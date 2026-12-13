import {createHash} from 'node:crypto';
import {readK67PortalSnapshot,selectK67ClassroomMappings} from './classroom-cta-scope.js';
import {activationKey,activationOutcome} from './classroom-cta-activation-store.js';
import {pairedHomeworkCtaFragments} from './web-homework-docs.js';
import {googleRetryAfterAt} from './classroom-cta-google.js';

const minute=60_000;
const failure=code=>{throw Object.assign(Error(code),{code});};
const tag=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const codeOf=error=>/^[A-Z0-9_]{1,100}$/.test(error?.code||'')?error.code:'CTA_AUTOMATIC_UNKNOWN';
const ok=(policy,id)=>policy.mode==='live'||(policy.mode==='pilot'&&policy.pilot===id);
const homework=new Set(['reading_homework','listening_homework']);
const loop=(values,index)=>values.slice(index).concat(values.slice(0,index));
const compact=(map,limit)=>[...map].slice(-limit);

// Authoritative ID and Google teacher inventory must agree. A single duplicate is quarantined
// independently. A name alone can veto a bad match, never approve one.
export function activationCourses(snapshot,rows,managed) {
  const courses=[],missing=[],blocked=new Set();
  const names=new Map();
  for (const course of managed.values()) {
    const name=course.classroomName.trim().toUpperCase();
    names.set(name,[...(names.get(name)??[]),course.courseId]);
  }
  for (const row of snapshot.classes) {
    const matches=rows.filter(m=>m.erpClassId===row.erpClassId);
    const candidates=names.get(row.classCode)??[];
    let reason,course;
    try {
      course=selectK67ClassroomMappings({classes:[row]},matches).mapped[0];
      if(!course)reason='CTA_MAPPING_PENDING';
      else if(!managed.has(course.courseId))reason='CTA_COURSE_NOT_MANAGED';
      else if(candidates.length!==1||candidates[0]!==course.courseId)reason='CTA_COURSE_NAME_CONFLICT';
      else if(rows.some(m=>m.status==='approved'&&m.courseId===course.courseId&&m.erpClassId!==row.erpClassId))
        reason='RL67_MAPPING_AMBIGUOUS';
    } catch(error){reason=codeOf(error);}
    if(reason) {
      missing.push({...row,reason});
      if(reason!=='CTA_MAPPING_PENDING'){
        for(const id of candidates)blocked.add(id);
        for(const m of matches)if(m.status==='approved')blocked.add(m.courseId);
      }
    } else courses.push(course);
  }
  return {courses:courses.filter(c=>!blocked.has(c.courseId)),missing,blocked};
}

function position(document,code,product) {
  if(!document?.revisionId)failure('CTA_DOC_IDENTITY_MISMATCH');
  if(homework.has(product)) {
    const label='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP '+(product==='reading_homework'?'READING':'LISTENING');
    const parts=pairedHomeworkCtaFragments(document,code,label);
    if(!parts.length)failure('DOC_CTA_PAIR_INVALID');
    const links=parts.flatMap(part=>part.chars.map(c=>c.style.link?.url));
    return {id:tag(parts.map(p=>[p.tabId,p.start,p.end])),links};
  }
  const markers=[];
  function walk(items,tab){
    for (const item of items??[]) {
      const text=item.paragraph?.elements?.map(e=>e.textRun?.content??'').join('').trim();
      if(text===code||(text==='hw-writing-67-practice-q51'&&code==='hw-writing-67-practice-skills'))
        markers.push([tab,item.startIndex??item.paragraph.elements[0]?.startIndex,code]);
      for(const row of item.table?.tableRows??[])for(const cell of row.tableCells??[])walk(cell.content,tab);
    }
  }
  function tabs(items){
    for(const t of items??[]) {
      walk(t.documentTab?.body?.content,t.tabProperties?.tabId??t.tabId);
      tabs(t.childTabs);
    }
  }
  if(document.tabs?.length)tabs(document.tabs);
  else walk(document.body?.content,'legacy');
  if(markers.length!==1||!markers[0][0]||!Number.isInteger(markers[0][1]))failure('CTA_POSITION_CHANGED');
  return {id:tag(markers)};
}

export function createCtaActivation({store,getPortal,getMappings,docs,lockDocument,nativeStore,verifyCopy,autoEnroll=false,log=()=>{},clock=Date.now}) {
  async function execute({row,source,product,receipt,event,details,task,document,locked=false}) {
    const key=activationKey(row,source);
    const action=async()=>{
      // Refresh under the same document lock as the legacy worker. A prior process may have
      // finished after the inventory read, including when its HTTP acknowledgement was lost.
      const prior=(await store.sync(row,receipt,[source],false)).get(key);
      if(!prior||prior.status==='review'||prior.status==='gone')failure(prior?.reason??'DOC_TARGET_CHANGED');
      if(prior.status==='running'&&prior.next>clock())failure('CTA_DOCUMENT_BUSY');
      if(['pending','waiting','unknown'].includes(prior.status)&&prior.next>clock())failure('CTA_PENDING');
      let writing=false;
      try {
        if(source.classroom.sourceVersion!==row.sourceVersion)failure('CTA_SOURCE_CHANGED');
        const current=document??await docs.read(source.documentId);
        if(current?.documentId!==source.documentId)failure('CTA_DOC_IDENTITY_MISMATCH');
        const anchor=position(current,row.assignmentCode,row.product);
        if(prior.position_hash&&prior.position_hash!==anchor.id)failure('CTA_POSITION_CHANGED');
        const submitted=source.submissionState!==undefined&&!['CREATED','RECLAIMED_BY_STUDENT'].includes(source.submissionState);
        const recovering=submitted||['running','unknown','verified'].includes(prior.status);
        const linked=anchor.links?.some(Boolean);
        if(submitted&&!linked&&homework.has(row.product))failure('CTA_COPY_SUBMITTED');
        let proof;
        if(homework.has(row.product)&&(linked||recovering)){
          if(!linked||!anchor.links.every(u=>u&&u===anchor.links[0]))failure('CTA_LINK_CONFLICT');
          proof=await product.readVerified(event,row.assignmentCode,receipt,anchor.links[0]);
        } else if(recovering){
          if(row.product==='speaking_homework'&&product.verifyCopy)
            proof=await product.verifyCopy(event,row.assignmentCode,receipt.version);
          else if(row.product.startsWith('writing_')&&product.inspectCopy){
            const read=await product.inspectCopy(event,row.assignmentCode,receipt,details);
            if(read.linkStatus==='current'&&read.status==='eligible')proof={...read,status:'verified'};
          }
          if(!proof)failure('CTA_UNKNOWN_REVIEW_REQUIRED');
        } else {
          await store.claim(key,row,anchor.id);
          writing=true;
          proof=await task();
        }
        if(!proof||proof.documentId!==source.documentId||!['pending','verified'].includes(proof.status))
          failure('CTA_DOC_RECEIPT_UNVERIFIED');
        await store.finish(key,row,{status:proof.status,reason:proof.status==='pending'?'CTA_PENDING':null,
          next:clock()+(proof.status==='pending'?2:360)*minute});
        log({stage:'activation_copy',...row,targetHash:key,status:proof.status,readbackOnly:!writing});
        return proof;
      } catch(error) {
        const outcome=activationOutcome(codeOf(error),{attempts:prior.attempts,writing,now:clock(),
          retryAt:error.retryAt??googleRetryAfterAt(error.retryAfter,clock())});
        if(['running','unknown','verified'].includes(prior.status)&&outcome.status!=='review'){
          outcome.status='unknown';
          if(outcome.reason==='CTA_UNKNOWN_REVIEW_REQUIRED')Object.assign(outcome,{status:'review',next:null});
        }
        await store.finish(key,row,outcome);
        log({stage:'activation_copy',...row,targetHash:key,...outcome});
        throw error;
      }
    };
    return locked?action():lockDocument(source.documentId,action);
  }
  async function scheduled({row,source,product,event,document,register,assertOwnership}) {
    if (!ok(await store.policy(),row.courseId))return null;
    const receipt=await store.register(row,register);
    if(receipt.className!==event.class_name||receipt.status!=='registered')failure('CTA_CLASS_MISMATCH');
    await assertOwnership();
    const confirmed=verifyCopy?await verifyCopy(event,{nativeHomework:true}):null;
    const checked=confirmed?{...source,submissionState:confirmed.submissionState}:source;
    return execute({row,source:checked,product,receipt,event,document,locked:true,task:async()=>{
      await assertOwnership();
      return product.registerCopy(event,row.assignmentCode,receipt);
    }});
  }
  async function begin({runId}) {
    const policy=await store.policy();
    if(policy.mode==='off')return null;
    const state=await store.load();
    if(!state||typeof state!=='object'||Array.isArray(state))failure('CTA_CHECKPOINT_INVALID');
    const pending=new Map(state.pending??[]);
    const work=new Map(state.work??[]);
    const delivered=new Map(state.last??[]);
    const priority=[],cache=new Map(),monitored=new Set();
    const blocked=new Set();
    const elapsed=clock();
    const ids=new Set(state.courses??[]);
    const next=(id,at)=>{if(!pending.has(id)||at<pending.get(id))pending.set(id,at);};
    const persist=()=>store.save({...state,pending:compact(pending,2048),last:compact(delivered,1024),work:compact(work,4096)});
    const trace=(stage,details)=>log({stage,runId,...details});
    async function prepare(managed,complete,limited) {
      const intended=new Set();
      if(complete) {
        try {
          const snapshot=readK67PortalSnapshot(await getPortal(),clock());
          const mapped=activationCourses(snapshot,await getMappings(snapshot.classes),managed);
          for(const id of mapped.blocked)blocked.add(id);
          for(const item of mapped.missing)trace('activation_scope',{...item,status:'waiting',next:clock()+minute});
          for(const item of mapped.courses) {
            try{
              if(ok(policy,item.courseId)&&autoEnroll&&await nativeStore.ownership(item)===null) {
                const result=await nativeStore.enrollScope({...item,observedAt:snapshot.observedAt});
                if(result.epoch===null){
                  trace('activation_scope',{...item,status:'waiting',reason:result.status,next:clock()+minute});
                  blocked.add(item.courseId);
                  continue;
                }
              }
              trace('activation_scope',{...item,status:'visible',sourceAt:snapshot.observedAt});
              intended.add(item.courseId);
            }catch(error){blocked.add(item.courseId);trace('activation_scope',{...item,status:'waiting',reason:codeOf(error)});}
          }
        }catch(error){
          trace('activation_scope',{status:'unavailable',reason:codeOf(error),next:clock()+minute});
        }
        const added=new Set(state.added??[]);
        if(ids.size)for(const course of managed.keys())if(!ids.has(course))added.add(course);
        state.added=[...added].filter(id=>managed.has(id)).slice(-32);
        state.courses=[...managed.keys()];
        for(const id of state.added)intended.add(id);
      }
      if(policy.mode==='pilot'&&managed.has(policy.pilot))intended.add(policy.pilot);
      // The pilot only changes priority. Existing adapters, cutoffs and per-copy proof remain mandatory.
      const selected=[...intended].filter(id=>!blocked.has(id)&&(ok(policy,id)||policy.mode==='observe'));
      const start=selected.indexOf(state.headAnchor)+1;
      const head=loop(selected,start).slice(0,18);
      const seen=new Set(state.monitored??[]);
      let stopped=false;
      async function inspect(id) {
        if(!managed.has(id))return;
        monitored.add(id);
        const course=managed.get(id);
        for(const [index,reader] of course.readers.entries()) {
          try {
            const items=[];
            for await (const item of reader.inventory.copyAssignments(id))items.push(item);
            cache.set(id,{reader,items});
            const keys=new Set();
            for(const item of items){
              const key=id+'/'+item.courseworkId;
              keys.add(key);
              const previous=work.get(key);
              if(previous?.v===item.sourceVersion)continue;
              const recent=clock()-Date.parse(item.sourceVersion)<(state.startedAt&&!seen.has(id)?14*24:3)*60*minute;
              if(previous||seen.has(id)||recent) {
                next(key,clock());
                trace('activation_detected',{courseId:id,courseWorkId:item.courseworkId,sourceVersion:item.sourceVersion});
              }
              work.set(key,{v:item.sourceVersion,at:clock()});
            }
            for(const key of work.keys())if(key.startsWith(id+'/')&&!keys.has(key)){
              pending.delete(key);work.delete(key);
            }
            return;
          }catch(error){
            if(['CTA_CLASSROOM_GET_403','CTA_CLASSROOM_GET_404'].includes(codeOf(error))&&index+1<course.readers.length)continue;
            trace('activation_inventory',{courseId:id,reason:codeOf(error)});
            if(error.scopedGoogleQuota||error.status===429||/_429$/.test(codeOf(error))){limited(error);stopped=true;}
            return;
          }
        }
      }
      for(let i=0;i<head.length&&!stopped&&clock()-elapsed<15_000;i+=3){
        const batch=head.slice(i,i+3);
        await Promise.all(batch.map(inspect));
        state.headAnchor=batch.at(-1);
      }
      if(complete){
        state.monitored=[...new Set([...seen,...cache.keys()])].filter(id=>intended.has(id)).slice(-128);
        for(const key of pending.keys())if(!managed.has(key.split('/')[0]))pending.delete(key);
      }
      state.startedAt??=clock();
      const active=[...pending].filter(([key,at])=>at<=clock()&&cache.has(key.split('/')[0]));
      const due=new Set(active.map(([key])=>key.split('/')[0]));
      priority.push(...[...due].sort((a,b)=>(delivered.get(a)??0)-(delivered.get(b)??0))
        .filter(id=>ok(policy,id)).map(id=>managed.get(id)));
      await persist();
      trace('activation_inventory',{mode:policy.mode,monitored:cache.size,pending:pending.size,due:priority.length,
        oldestMs:active.length?Math.max(...active.map(([key])=>clock()-(work.get(key)?.at??clock()))):0,elapsedMs:clock()-elapsed});
    }
    function select(id,items) {
      if(!ok(policy,id)||!monitored.has(id)||blocked.has(id))return;
      const candidates=items.filter(x=>pending.get(id+'/'+x.courseworkId)<=clock());
      candidates.sort((a,b)=>pending.get(id+'/'+a.courseworkId)-pending.get(id+'/'+b.courseworkId));
      return candidates[0];
    }
    function visit(item) {
      const key=item.courseId+'/'+item.courseworkId;
      const expedited=ok(policy,item.courseId)&&!blocked.has(item.courseId)&&pending.has(key);
      let delay=Infinity,matched=false,reason;
      const wake=(minutes,why)=>{if(minutes<delay){delay=minutes;reason=why;}};
      const row=(product,assignmentCode)=>({runId,courseId:item.courseId,courseWorkId:item.courseworkId,
        sourceVersion:item.sourceVersion,product,assignmentCode});
      const enabled=ok(policy,item.courseId)&&!blocked.has(item.courseId);
      async function error(product,code,problem) {
        if(!enabled)return;
        const result=activationOutcome(codeOf(problem),{writing:false,now:clock(),
          retryAt:problem.retryAt??googleRetryAfterAt(problem.retryAfter,clock())});
        if(result.next)wake((result.next-clock())/minute,result.reason);
        else if(/_404$/.test(result.reason))wake(360,result.reason);
        await store.record(row(product,code??'template'),{reason:result.reason,next:result.next});
      }
      async function choose(target,receipt,native,ordered,max) {
        matched=true;
        const {submissions,waitingForDocs,attachedTemplateOnly}=native.copyInventory;
        const states=await store.sync(target,receipt,native.sources);
        const due=ordered.filter(source=>{
          const status=states.get(activationKey(target,source));
          return status.next<=clock()&&!['gone','review'].includes(status.status);
        });
        const age=clock()-(work.get(key)?.at??clock());
        const missing=waitingForDocs+attachedTemplateOnly;
        if(missing||!submissions)wake(age<60*minute?3:10,!submissions?'CTA_CLASS_EMPTY':'CTA_WAITING_FOR_DOCS');
        if(due.length)wake(0,'CTA_COPY_CHECK');
        for(const status of states.values()){
          if(status.next>clock()&&Number.isFinite(status.next))
            wake(Math.max(1,(status.next-clock())/minute),status.reason);
        }
        await store.record(target,{receipt,expected:submissions,copies:native.sources.length,
          reason:!submissions?'CTA_CLASS_EMPTY':missing?'CTA_WAITING_FOR_DOCS':null,
          next:clock()+(Number.isFinite(delay)?delay:360)*minute});
        return due.slice(0,expedited?policy.limit:max);
      }
      async function end() {
        if(!enabled)return;
        delivered.set(item.courseId,clock());
        pending.delete(key);
        if((matched||Number.isFinite(delay))&&work.has(key)){
          next(key,clock()+Math.min(delay,360)*minute);
          if(reason)trace('activation_wait',{courseId:item.courseId,courseWorkId:item.courseworkId,reason,next:pending.get(key)});
        }
        if(expedited)await persist();
      }
      const order=adapters=>loop(adapters,adapters.findIndex(a=>a.name===work.get(key)?.lastProduct)+1);
      const advance=product=>{if(work.has(key))work.get(key).lastProduct=product;};
      return {row,choose,end,wake,error,enabled,expedited,order,advance};
    }
    return {prepare,priority,cache,blocked,select,visit,state,persist,started:elapsed,mode:policy.mode};
  }
  return {begin,scheduled,execute,register:store.register};
}
