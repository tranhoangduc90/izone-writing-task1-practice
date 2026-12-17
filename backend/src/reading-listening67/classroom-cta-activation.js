import {createHash} from 'node:crypto';
import {readK67PortalSnapshot,selectK67ClassroomMappings} from './classroom-cta-scope.js';
import {createScheduleLedger,workKeyTag} from './classroom-cta-cadence.js';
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
// A teacher can have an unused duplicate. Keep it quarantined, never choose by
// name. Only the already approved ID remains eligible when the sibling has the
// same verified owner and neither published work nor drafts. Any uncertainty
// falls through to the ordinary collision check.
export async function emptyDuplicates(snapshot,rows,managed,trace) {
  const empty=new Set();
  for(const row of snapshot.classes){
    const pair=rows.filter(m=>m.erpClassId===row.erpClassId&&m.status==='approved');
    if(pair.length!==1||Number(pair[0].approvedCourseReferences)!==1)continue;
    const main=managed.get(pair[0].courseId);
    if(!main||main.classroomName.trim().toUpperCase()!==row.classCode)continue;
    for(const sibling of managed.values()){
      if(sibling===main||sibling.classroomName.trim().toUpperCase()!==row.classCode)continue;
      if(rows.some(m=>m.status==='approved'&&m.courseId===sibling.courseId))continue;
      try{
        const reader=main.readers.find(r=>sibling.readers.includes(r));
        if(!reader)continue;
        const get=reader.readClassroom;
        const path='courses/'+sibling.courseId;
        const fields={fields:'id,courseState,ownerId'};
        const expected=await get('courses/'+main.courseId,fields);
        const other=await get(path,fields);
        const teacher=await get('courses/'+main.courseId+'/teachers/me',{fields:'courseId,userId'});
        if(expected.id!==main.courseId||other.id!==sibling.courseId||!expected.ownerId||
          expected.courseState!=='ACTIVE'||other.courseState!=='ACTIVE'||other.ownerId!==expected.ownerId||
          teacher.courseId!==main.courseId||teacher.userId!==expected.ownerId)continue;
        const students=await get(path+'/students',{pageSize:'1',fields:'nextPageToken,students(courseId)'});
        if(!students||typeof students!=='object'||Array.isArray(students)||students.error||students.nextPageToken||
          (students.students!==undefined&&(!Array.isArray(students.students)||students.students.length)))continue;
        let unused=true;
        for(const state of ['PUBLISHED','DRAFT']){
          const data=await get(path+'/courseWork',{courseWorkStates:state,pageSize:'1',fields:'nextPageToken,courseWork(id)'});
          if(!data||typeof data!=='object'||Array.isArray(data)||data.error||data.nextPageToken||
            (data.courseWork!==undefined&&(!Array.isArray(data.courseWork)||data.courseWork.length)))unused=false;
        }
        if(unused){
          empty.add(sibling.courseId);
          trace('activation_duplicate',{classCode:row.classCode,courseId:sibling.courseId,
            approved:main.courseId,status:'review',reason:'CTA_UNASSIGNED_DUPLICATE'});
        }
      }catch(error){trace('activation_duplicate',{classCode:row.classCode,reason:codeOf(error),status:'review'});}
    }
  }
  return empty;
}

export function activationCourses(snapshot,rows,managed,quarantined=new Set()) {
  const courses=[],missing=[],blocked=new Set(quarantined);
  const names=new Map();
  for (const course of managed.values()) {
    if(quarantined.has(course.courseId))continue;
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

const movedReview=prior=>prior?.status==='review'&&['CTA_POSITION_CHANGED','DOC_TARGET_CHANGED'].includes(prior.reason);
function recheckReadOnly(row,prior,now) {
  if(prior?.status!=='review'||!(prior.next===Infinity||prior.next<=now))return false;
  if(movedReview(prior))return homework.has(row.product)||['reading_practice','listening_practice','writing_homework','writing_fast_food'].includes(row.product);
  if(!prior.position_hash)return false;
  if(prior.reason==='CTA_COPY_REAPPEARED_READBACK')return true;
  return prior.reason==='CLASSROOM_PRACTICE_COPY_CONFLICT'&&['reading_practice','listening_practice'].includes(row.product);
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

const waitingForLearner='CTA_AWAITING_SELF_CONFIRMATION';
const assignedTo=reason=>/OWNER|MAPPED|SCOPE|ERP|MAPPING|PROFILE|CLASS_MISMATCH/.test(reason??'')?'mapping':
  /WAITING_FOR_DOCS|CLASS_EMPTY|PERMISSION|ACCESS_MISSING/.test(reason??'')?'classroom':'product';

// The journal keeps one row per button. Group only known accounts in the same
// course with the same problem. A partial inventory never closes a case.
export function updateActivationCases(state,rows,accounts,now,trace) {
  const known=new Map(state.cases??[]);
  const seen=new Set(),pending=new Map();
  for(const item of rows){
    if(!Array.isArray(item.targets))continue;
    for(const {key,status,reason} of item.targets){
      if(!key||status==='gone')continue;
      const account=accounts.get(key);
      if(!account)continue;
      seen.add(key);
      if(!['review','unknown'].includes(status)&&!(status==='verified'&&reason===waitingForLearner))continue;
      const why=reason||'CTA_TARGET_REVIEW_REQUIRED';
      const level=status==='verified'?'waiting':'alert';
      const id=tag([item.courseId,account,why,level]);
      const entry=pending.get(id)??{courseId:item.courseId,reason:why,level,
        responsible:level==='waiting'?'student':assignedTo(why),since:known.get(id)?.since??now,buttons:[]};
      entry.buttons.push({key,courseWorkId:item.courseWorkId,product:item.product,assignmentCode:item.assignmentCode});
      pending.set(id,entry);
    }
  }
  for(const [id,previous] of known){
    const keep=previous.buttons.filter(t=>!seen.has(t.key));
    if(keep.length){
      const entry=pending.get(id)??{...previous,buttons:[]};
      entry.buttons.push(...keep);
      pending.set(id,entry);
    }
    if(!pending.has(id))trace('activation_case_closed',{caseId:id,courseId:previous.courseId,reason:previous.reason});
  }
  for(const [id,current] of pending){
    current.buttons.sort((a,b)=>a.key.localeCompare(b.key));
    if(JSON.stringify(known.get(id)?.buttons)!==JSON.stringify(current.buttons))
      trace('activation_case',{caseId:id,courseId:current.courseId,reason:current.reason,
        level:current.level,responsible:current.responsible,count:current.buttons.length});
  }
  state.cases=[...pending];
}

// A positive, read-only response never grants permission to edit a turned-in file.
export function writingReadback(read,row,receipt,source){
  if(!read||read.ok!==true||read.documentId!==source.documentId||
      read.assignmentCode!==row.assignmentCode||!receipt.assignmentId||read.assignmentId!==receipt.assignmentId||
      !Number.isSafeInteger(receipt.contentVersion)||read.contentVersion!==receipt.contentVersion)
    failure('CTA_WRITING_COPY_RECEIPT_MISMATCH');
  if(read.linkStatus==='conflict')failure('CTA_WRITING_LINK_CONFLICT');
  if(read.linkStatus!=='current')failure('CTA_WRITING_LINK_MISSING_REVIEW_REQUIRED');
  if(read.readOnlyVerified===true){
    if(read.status!=='review'||source.submissionState!=='TURNED_IN')
      failure('CTA_WRITING_SUBMISSION_MISMATCH');
  }else if(read.status!=='eligible')failure('CTA_WRITING_OWNER_REVIEW_REQUIRED');
  return {...read,status:'verified',readbackOnly:true};
}

// Delivery alerts count current obligations only. Retain the journal and the full
// Classroom inventory so a returning learner is not mistaken for a new owner.
export async function enrollmentOverview(rows,accounts,readPaused) {
  if(!readPaused)return rows;
  const paused=new Set();
  for(const id of new Set(rows.map(r=>r.courseId))){
    for(const student of await readPaused(id))paused.add(tag([id,student]));
  }
  return rows.map(row=>{
    if(!row.targets?.length)return row;
    const targets=row.targets.map(t=>paused.has(accounts.get(t.key))?{...t,status:'paused'}:t);
    const active=targets.filter(t=>t.status!=='paused');
    const n=targets.length-active.length;
    if(!n)return row;
    const pending=active.filter(t=>t.status!=='verified');
    const count=status=>active.filter(t=>t.status===status).length;
    const excluding=value=>value==null?value:Math.max(0,value-n);
    return {...row,targets,paused:n,expected:excluding(row.expected),copies:excluding(row.copies),
      observed:excluding(row.observed),verified:count('verified'),review:count('review'),
      unknown:count('unknown')+active.filter(t=>t.status==='running'&&t.overdue).length,
      awaiting:active.filter(t=>t.status==='verified'&&t.reason===waitingForLearner).length,
      pendingReason:pending.map(t=>t.reason).filter(Boolean).sort()[0]??null,
      oldest:pending.map(t=>t.firstSeen).filter(Boolean).sort()[0]??null};
  });
}

// One open incident per assignment and button. Repeated inventory passes and restarts
// must not multiply the alert. A missing or incomplete read can never close it.
export function updateActivationAlerts(state,rows,now,trace){
  const alerts=new Map(state.alerts??[]);
  for(const item of rows){
    const {courseId,courseWorkId,product,assignmentCode,expected,copies,verified}=item;
    const key=tag([courseId,courseWorkId,product,assignmentCode]);
    const before=alerts.get(key);
    // Template probes have no learners. Existing Practice registrations remain on their original route.
    if(expected===null&&!item.observed&&((assignmentCode==='template'&&!item.reason)||
      (item.reason==='CLASSROOM_PRACTICE_EXISTING_SOURCE'&&['reading_practice','listening_practice'].includes(product)))){
      if(before){
        trace('activation_resolved',{...{courseId,courseWorkId,product,assignmentCode},previous:before.reason,reason:item.reason||'template_read'});
        alerts.delete(key);
      }
      continue;
    }
    const sourceGap=item.reason||item.pendingReason;
    const age=Math.max(0,now-new Date(item.oldest??item.firstSeen).getTime());
    let reason;
    if(item.unknown)reason='CTA_ACK_RECONCILIATION_REQUIRED';
    else if(item.review)reason='CTA_TARGET_REVIEW_REQUIRED';
    else if(expected===null)reason='CTA_SOURCE_NOT_READY';
    else if(expected===0&&!item.paused)reason='CTA_CLASS_EMPTY';
    else if(copies>verified&&age>=30*minute)reason='CTA_MISSING_AFTER_30M';
    else if(copies>0&&verified===0&&age>=10*minute)reason='CTA_CLASS_NO_LINK_10M';
    else if(expected>copies)reason='CTA_WAITING_FOR_DOCS';
    else if(copies>expected||item.observed!==copies)reason='CTA_INVENTORY_MISMATCH';
    else if(item.reason)reason='CTA_ASSIGNMENT_BLOCKED';
    const scope={courseId,courseWorkId,product,assignmentCode};
    if(!reason){
      if(before&&(copies>0||item.paused)&&verified===copies&&expected===copies&&!sourceGap){
        trace('activation_resolved',{...scope,previous:before.reason,verified});
        alerts.delete(key);
      }
      continue;
    }
    const responsible=assignedTo(sourceGap||reason);
    const level=reason==='CTA_WAITING_FOR_DOCS'||reason==='CTA_CLASS_EMPTY'?'waiting':'alert';
    if(before?.reason===reason&&before.sourceGap===sourceGap)continue;
    const entry={...scope,reason,sourceGap,level,responsible,since:before?.since??now};
    alerts.set(key,entry);
    trace('activation_alert',{...entry,ageMs:age,expected,copies,verified,
      review:item.review,uncertain:item.unknown,next:item.nextCheck,sourceVersion:item.sourceVersion});
  }
  state.alerts=[...alerts];
}

export function createCtaActivation({store,cadence,readClasses,readPaused,getPortal,getMappings,docs,lockDocument,dispatchDocument,nativeStore,verifyCopy,autoEnroll=false,log=()=>{},clock=Date.now}) {
  async function execute({row,source,product,receipt,event,details,task,checkScope,document,locked=false}) {
    const key=activationKey(row,source);
    const action=async()=>{
      await checkScope?.();
      // Refresh under the same document lock as the legacy worker. A prior process may have
      // finished after the inventory read, including when its HTTP acknowledgement was lost.
      const prior=(await store.sync(row,receipt,[source],false)).get(key);
      const recheck=recheckReadOnly(row,prior,clock());
      if(movedReview(prior)&&prior.pin!==tag([row.assignmentCode,String(receipt.version??receipt.contentVersion??receipt.assignmentId??'')]))
        failure('DOC_TARGET_CHANGED');
      if(!prior||(prior.status==='review'&&!recheck)||prior.status==='gone')failure(prior?.reason??'DOC_TARGET_CHANGED');
      if(prior.status==='running'&&prior.next>clock())failure('CTA_DOCUMENT_BUSY');
      if(['pending','waiting','unknown'].includes(prior.status)&&prior.next>clock())failure('CTA_PENDING');
      let writing=false,checkingScope=false;
      try {
        if(source.classroom.sourceVersion!==row.sourceVersion)failure('CTA_SOURCE_CHANGED');
        const current=dispatchDocument||!document?await docs.read(source.documentId):document;
        if(current?.documentId!==source.documentId)failure('CTA_DOC_IDENTITY_MISMATCH');
        const anchor=position(current,row.assignmentCode,row.product);
        if(document&&(document.documentId!==source.documentId||
          position(document,row.assignmentCode,row.product).id!==anchor.id))failure('CTA_POSITION_CHANGED');
        if(prior.position_hash&&prior.position_hash!==anchor.id&&!movedReview(prior))failure('CTA_POSITION_CHANGED');
        const submitted=source.submissionState!==undefined&&!['CREATED','RECLAIMED_BY_STUDENT'].includes(source.submissionState);
        const recovering=recheck||submitted||['running','unknown','verified'].includes(prior.status);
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
            proof=writingReadback(read,row,receipt,source);
          }
          else if(product.readVerifiedCopy)
            proof=await product.readVerifiedCopy(event,row.assignmentCode,receipt,details);
          if(!proof)failure('CTA_UNKNOWN_REVIEW_REQUIRED');
        } else {
          // Recheck after lock and Docs reads, before claiming a possible write.
          // Loss of class scope is not an unknown write or a student conflict.
          checkingScope=true;
          await checkScope?.();
          checkingScope=false;
          await store.claim(key,row,anchor.id);
          writing=true;
          proof=await task();
        }
        if(!proof||proof.documentId!==source.documentId||!['pending','verified'].includes(proof.status))
          failure('CTA_DOC_RECEIPT_UNVERIFIED');
        const awaiting=proof.confirmationState==='awaiting_student';
        if(proof.confirmationState!==undefined&&(!['ready','awaiting_student'].includes(proof.confirmationState)||
          proof.status!=='verified'||proof.version!==receipt.version||proof.assignmentCode!==row.assignmentCode||
          !/^(?:reading|listening)_(?:homework|practice)$|^speaking_homework$/.test(row.product)))
          failure('CTA_CONFIRMATION_RECEIPT_MISMATCH');
        const reason=awaiting?waitingForLearner:proof.status==='pending'?'CTA_PENDING':null;
        if(recheck){
          const matchesVersion=row.product.startsWith('writing_')
            ?proof.contentVersion===receipt.contentVersion&&proof.readbackOnly===true
            :proof.version===receipt.version;
          if(proof.status!=='verified'||!matchesVersion||proof.assignmentCode!==row.assignmentCode)
            failure('CTA_ENTRY_MISMATCH');
          checkingScope=true;
          await checkScope?.();
          checkingScope=false;
          await store.reconcileReadOnly(key,row,receipt,prior,{verified:true,awaiting,position:anchor.id});
          log({stage:'activation_reconciled',...row,targetHash:key,status:'verified',previousReason:prior.reason});
        }else await store.finish(key,row,{status:proof.status,position:anchor.id,reason,
          next:clock()+(proof.status==='pending'?2:awaiting?30:360)*minute});
        log({stage:'activation_copy',...row,targetHash:key,status:proof.status,reason,readbackOnly:!writing||proof.readbackOnly===true,
          workKey:workKeyTag(row.courseId+'/'+row.courseWorkId),
          ...(proof.status==='verified'?{verifiedAt:clock()}:{}),
          ...(proof.confirmationState?{confirmationState:proof.confirmationState}:{})});
        return proof;
      } catch(error) {
        if(checkingScope)throw error;
        const outcome=activationOutcome(codeOf(error),{attempts:prior.attempts,writing,now:clock(),
          retryAt:error.retryAt??googleRetryAfterAt(error.retryAfter,clock())});
        if(['running','unknown','verified'].includes(prior.status)&&outcome.status!=='review'){
          outcome.status='unknown';
          if(outcome.reason==='CTA_UNKNOWN_REVIEW_REQUIRED')Object.assign(outcome,{status:'review',next:null});
        }
        if(recheck){
          if(outcome.reason!=='CTA_ACTIVATION_LEASE_LOST')
            await store.reconcileReadOnly(key,row,receipt,prior,{retry:outcome.status==='waiting'?outcome.next:movedReview(prior)?clock()+360*minute:null});
          outcome.status='review';
          log({stage:'activation_reconciliation_failed',...row,targetHash:key,status:'review',
            previousReason:prior.reason,reason:outcome.reason});
        }else await store.finish(key,row,outcome);
        log({stage:'activation_copy',...row,targetHash:key,...outcome});
        throw error;
      }
    };
    if(locked)return action();
    if(!dispatchDocument)return lockDocument(source.documentId,action);
    // A queue in those products owns the actual Docs mutation. Taking its
    // writer lock here while waiting for the receipt makes it fail every time.
    const downstream=homework.has(row.product)||row.product.startsWith('writing_');
    return dispatchDocument(source.documentId,()=>downstream?action():lockDocument(source.documentId,action));
  }
  async function scheduled({row,source,product,event,document,register,assertOwnership}) {
    if (!ok(await store.policy(),row.courseId))return null;
    // Native jobs keep the prefixed trace ID. The work and target journals share its UUID.
    const nativeRun=/^cta-run-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(row.runId);
    if(nativeRun)row={...row,runId:nativeRun[1]};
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
    const timing=policy.mode==='live'&&cadence?createScheduleLedger(cadence,state,clock):null;
    const tracked=new Set();
    const want=id=>!!timing?.includes(id);
    const pending=new Map(state.pending??[]);
    const work=new Map(state.work??[]);
    // Starting observation or switching pilots is not a class launch. Never turn a
    // one-off inventory scan into automatic historical remediation.
    if(!state.discoveryEpoch){
      for(const key of pending.keys())if(Date.parse(work.get(key)?.v)<clock()-180*minute)pending.delete(key);
      state.discoveryEpoch=clock();
    }
    const delivered=new Map(state.last??[]);
    const accounts=new Map(state.targetAccounts??[]);
    const priority=[],cache=new Map(),monitored=new Set();
    const blocked=new Set();
    const elapsed=clock();
    const previousApproved=Array.isArray(state.approvedCourses)?new Set(state.approvedCourses):null;
    const next=(id,at)=>{if(!pending.has(id)||at<pending.get(id))pending.set(id,at);};
    const persist=()=>{
      // Never evict unfinished work to make room for inactive history.
      const history=work.size>4096?[...work].filter(([key])=>!pending.has(key)).slice(-4096):[];
      const entries=work.size>4096?[...history,...[...work].filter(([key])=>pending.has(key))]:[...work];
      return store.save({...state,targetAccounts:compact(accounts,4096),pending:[...pending],
        last:compact(delivered,1024),work:entries});
    };
    const trace=(stage,details)=>log({stage,runId,...details});
    async function prepare(managed,complete,limited,activeSnapshot) {
      const intended=new Set();
      const newlyApproved=new Set(state.approvalQueue??[]);
      let scopeVerified=false;
      // A complete ERP snapshot can still authorize the intersection with a
      // fully paged teacher account when the second account is unavailable.
      if(complete||activeSnapshot) {
        try {
          const snapshot=activeSnapshot??(readClasses?await readClasses():readK67PortalSnapshot(await getPortal(),clock()));
          const rows=activeSnapshot||readClasses?snapshot.mappings:await getMappings(snapshot.classes);
          const empty=await emptyDuplicates(snapshot,rows,managed,trace);
          const mapped=activationCourses(snapshot,rows,managed,empty);
          for(const id of mapped.blocked)blocked.add(id);
          for(const item of mapped.missing)trace('activation_scope',{...item,status:'waiting',next:clock()+minute});
          const waiting=new Set(state.waitingClasses??[]);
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
              if(waiting.has(item.erpClassId)||(previousApproved&&!previousApproved.has(item.courseId)))
                newlyApproved.add(item.courseId);
            }catch(error){blocked.add(item.courseId);trace('activation_scope',{...item,status:'waiting',reason:codeOf(error)});}
          }
          scopeVerified=true;
          if(complete){
            state.approvedCourses=[...intended];
            state.waitingClasses=[...new Set([...mapped.missing.map(r=>r.erpClassId),
              ...mapped.courses.filter(c=>blocked.has(c.courseId)).map(c=>c.erpClassId)])].slice(-256);
          }
        }catch(error){
          trace('activation_scope',{status:'unavailable',reason:codeOf(error),next:clock()+minute});
        }
        // Historical checkpoints must not enlarge the current ERP scope.
        delete state.added;
        delete state.courses;
      }
      if(activeSnapshot&&!scopeVerified)for(const id of managed.keys())blocked.add(id);
      if(!activeSnapshot&&policy.mode==='pilot'&&managed.has(policy.pilot))intended.add(policy.pilot);
      // The pilot only changes priority. Existing adapters, cutoffs and per-copy proof remain mandatory.
      const selected=[...intended].filter(id=>!blocked.has(id)&&(ok(policy,id)||policy.mode==='observe'));
      for(const id of selected)tracked.add(id);
      if(timing){
        for(const id of previousApproved??[]){
          // Losing scope must never bypass ownership checks via the ordinary lane.
          if(want(id)&&!scopeVerified)blocked.add(id);
        }
        if(complete&&scopeVerified)for(const id of Object.keys(state.scanHeads))if(!intended.has(id))delete state.scanHeads[id];
      }
      const start=selected.indexOf(state.headAnchor)+1;
      const mustInspect=new Set(newlyApproved);
      // Independent deadlines. A late submission does not change Coursework.updateTime.
      for(const [key,at] of pending){
        const memo=work.get(key),course=key.split('/')[0];
        if(want(course)&&memo?.holdUntil>clock())continue;
        if(at<=clock()||memo?.copyPollAt<=clock()||memo?.safetyAt<=clock())mustInspect.add(course);
      }
      const head=loop(selected,start).filter(id=>!timing||mustInspect.has(id)||timing.headDue(id)).slice(0,18);
      const seen=new Set(state.monitored??[]);
      let stopped=false;
      async function inspect(id) {
        if(!managed.has(id))return;
        const course=managed.get(id);
        for(const [index,reader] of course.readers.entries()) {
          try {
            const items=[];
            for await (const item of reader.inventory.copyAssignments(id))items.push(item);
            monitored.add(id);
            cache.set(id,{reader,items});
            const keys=new Set();
            for(const item of items){
              const key=id+'/'+item.courseworkId;
              keys.add(key);
              const previous=work.get(key);
              const approved=newlyApproved.has(id)&&item===items[0];
              if(previous?.v===item.sourceVersion&&!approved)continue;
              const recent=clock()-Date.parse(item.sourceVersion)<180*minute;
              if(previous||seen.has(id)||recent||approved) {
                next(key,clock());
                trace('activation_detected',{courseId:id,courseWorkId:item.courseworkId,sourceVersion:item.sourceVersion,
                  workKey:workKeyTag(key),reason:approved?'approved':previous?'updated':'published',
                  detectedAt:clock(),sourceAgeMs:Math.max(0,clock()-Date.parse(item.sourceVersion))});
              }
              work.set(key,{v:item.sourceVersion,at:clock()});
            }
            newlyApproved.delete(id);
            for(const key of work.keys())if(key.startsWith(id+'/')&&!keys.has(key)){
              pending.delete(key);work.delete(key);
            }
            timing?.sawHead(id);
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
      if(complete&&scopeVerified){
        state.monitored=[...new Set([...seen,...cache.keys()])].filter(id=>intended.has(id)).slice(-128);
        for(const key of pending.keys())if(!managed.has(key.split('/')[0])||
          (policy.mode==='live'&&!intended.has(key.split('/')[0])&&clock()-(work.get(key)?.at??0)>24*60*minute))
          pending.delete(key);
      }
      // A new student or a replacement copy need not bump Coursework.updateTime.
      // Only poll previously processed assignments. Do not read the underlying Docs
      // or grant write access from this hint. The ordinary pipeline checks all of it again.
      if(!stopped&&policy.mode!=='observe'){
        const probes=[];
        for(const [key,deadline] of pending) {
          const [courseId,courseWorkId]=key.split('/');
          const memo=work.get(key),current=cache.get(courseId);
          if(want(courseId)&&memo?.holdUntil>clock())continue;
          if(want(courseId)&&current&&memo?.safetyAt<=clock()){
            next(key,clock());
            continue;
          }
          if(!memo?.attempted||!current||deadline<=clock()||!ok(policy,courseId)||
             blocked.has(courseId)||!current.reader.inventory.copySignal)continue;
          if(!memo.copySignal&&memo.previousCount===undefined)continue;
          const at=memo.copyPollAt??0;
          if(at<=clock())probes.push({key,courseId,courseWorkId,memo,at,current});
        }
        probes.sort((a,b)=>a.at-b.at||a.key.localeCompare(b.key));
        let checked=0;
        for(const probe of probes.slice(0,timing?18:6)){
          if(stopped||clock()-elapsed>=18_000)break;
          const {key,memo,current,courseId,courseWorkId}=probe;
          try{
            const {digest:signature,count,statusDigest}=await current.reader.inventory.copySignal(courseId,courseWorkId,want(courseId));
            if(!Number.isSafeInteger(count)||count<0||!/^[a-f0-9]{64}$/.test(signature))failure('CTA_COPY_SIGNAL_INVALID');
            const transition=!!(statusDigest&&memo.statusDigest&&statusDigest!==memo.statusDigest);
            if(transition||(memo.copySignal?memo.copySignal!==signature:memo.previousCount!==count)){
              next(key,clock());
              memo.changedAt=clock();
              trace('activation_copy_set_changed',{courseId,courseWorkId,sourceVersion:memo.v,
                workKey:workKeyTag(key),reason:transition?'state':'membership_or_file',previousPoll:memo.polledAt});
            }
            memo.copySignal=signature;
            memo.polledAt=clock();
            if(statusDigest)memo.statusDigest=statusDigest;
            delete memo.previousCount;
            memo.copyPollAt=want(courseId)?(Math.floor(clock()/minute)+5)*minute:clock()+3*minute;
            checked++;
          }catch(error){
            const retryAt=error.retryAt??googleRetryAfterAt(error.retryAfter,clock());
            memo.copyPollAt=Math.max(clock()+minute,retryAt||0);
            trace('activation_copy_poll_failed',{courseId,courseWorkId,reason:codeOf(error),next:memo.copyPollAt});
            if(error.scopedGoogleQuota||error.status===429||/_429$/.test(codeOf(error))){
              limited(error);stopped=true;
            }
          }
        }
        if(probes.length)trace('activation_copy_poll',{due:probes.length,checked,
          lagMs:Math.max(0,clock()-probes[0].at),elapsedMs:clock()-elapsed});
      }
      state.startedAt??=clock();
      const dueWork=()=>[...pending].filter(([key,at])=>at<=clock()&&tracked.has(key.split('/')[0]));
      const active=dueWork().filter(([key])=>cache.has(key.split('/')[0]));
      const due=new Set(active.map(([key])=>key.split('/')[0]));
      priority.push(...[...due].sort((a,b)=>(delivered.get(a)??0)-(delivered.get(b)??0))
        .filter(id=>ok(policy,id)).map(id=>managed.get(id)));
      state.approvalQueue=[...newlyApproved].slice(-256);
      if(store.overview&&tracked.size&&policy.mode!=='observe'){
        try{
          const current=await store.overview([...(timing?tracked:cache.keys())]);
          // Bootstrap only previously completed work on upgrade. A first unchanged
          // count establishes the baseline without replaying any historic document.
          for(const item of current){
            const key=item.courseId+'/'+item.courseWorkId;
            const memo=work.get(key);
            if(want(item.courseId)&&memo&&memo.v===item.sourceVersion&&item.copies>0&&item.observed>0){
              // Bootstrap a lost queue entry from durable registrations only. Never
              // infer new historic assignments from the lesson number or class.
              if(!pending.has(key)){
                memo.attempted=true;
                next(key,Math.max(clock(),memo.holdUntil||0));
              }
              if(!Number.isFinite(memo.safetyAt)){
                const phase=Number.parseInt(tag(key).slice(0,4),16)%29+1;
                memo.safetyAt=(Math.floor(clock()/minute)+phase)*minute;
              }
              if(memo.copySignal&&(!memo.copyPollAt||memo.copyPollAt>clock()+5*minute))
                memo.copyPollAt=clock();
            }
            if(memo?.attempted&&pending.has(key)&&!memo.copySignal&&memo.previousCount===undefined&&
               item.copies>0&&item.expected===item.copies&&item.verified===item.copies&&!item.reason){
              memo.previousCount=item.expected;
              memo.copyPollAt=clock();
            }
          }
          const activeRows=await enrollmentOverview(current.filter(r=>work.has(r.courseId+'/'+r.courseWorkId)),accounts,readPaused);
          updateActivationCases(state,activeRows,accounts,clock(),trace);
          updateActivationAlerts(state,activeRows,clock(),trace);
        }catch(e){
          trace('activation_monitor_unavailable',{reason:codeOf(e),responsible:'product',next:clock()+minute});
        }
      }
      await persist();
      const dueItems=dueWork();
      trace('activation_inventory',{mode:policy.mode,monitored:cache.size,pending:pending.size,due:priority.length,
        cadence:timing?.mode,backlog:dueItems.length,lagMs:dueItems.length?Math.max(...dueItems.map(([,at])=>clock()-at)):0,
        oldestMs:active.length?Math.max(...active.map(([key])=>clock()-(work.get(key)?.at??clock()))):0,elapsedMs:clock()-elapsed});
    }
    function select(id,items) {
      if(!ok(policy,id)||!monitored.has(id)||blocked.has(id))return;
      const candidates=items.filter(x=>pending.get(id+'/'+x.courseworkId)<=clock());
      candidates.sort((a,b)=>{
        const ka=id+'/'+a.courseworkId,kb=id+'/'+b.courseworkId;
        return Number(!!work.get(ka)?.attempted)-Number(!!work.get(kb)?.attempted)||
          pending.get(ka)-pending.get(kb)||Date.parse(b.sourceVersion)-Date.parse(a.sourceVersion);
      });
      return candidates[0];
    }
    function visit(item) {
      const key=item.courseId+'/'+item.courseworkId;
      const expedited=ok(policy,item.courseId)&&monitored.has(item.courseId)&&!blocked.has(item.courseId)&&pending.has(key);
      const incremental=want(item.courseId)&&tracked.has(item.courseId);
      const history=work.get(key);
      const safety=!!(incremental&&history?.safetyAt<=clock());
      let delay=Infinity,matched=false,reason,failed=false;
      const observations=new Map();
      const wake=(minutes,why)=>{if(minutes<delay){delay=minutes;reason=why;}};
      const row=(product,assignmentCode)=>({runId,courseId:item.courseId,courseWorkId:item.courseworkId,
        sourceVersion:item.sourceVersion,product,assignmentCode});
      const enabled=ok(policy,item.courseId)&&monitored.has(item.courseId)&&!blocked.has(item.courseId);
      async function error(product,code,problem) {
        if(!enabled)return;
        const result=activationOutcome(codeOf(problem),{writing:false,now:clock(),
          retryAt:problem.retryAt??googleRetryAfterAt(problem.retryAfter,clock())});
        failed=true;
        if(incremental&&result.reason==='CLASSROOM_PRACTICE_EXISTING_SOURCE')
          result.next=Math.max(result.next||0,clock()+30*minute);
        if(result.next)wake((result.next-clock())/minute,result.reason);
        else if(/_404$/.test(result.reason))wake(360,result.reason);
        await store.record(row(product,code??'template'),{reason:result.reason,next:result.next});
      }
      async function choose(target,receipt,native,ordered,max) {
        matched=true;
        const {submissions,waitingForDocs,attachedTemplateOnly}=native.copyInventory;
        const states=await store.sync(target,receipt,native.sources);
        // The digest wakes the assignment. Use the exact document/recipient and
        // code for the follow-up read. A timestamp here means first observation,
        // never permission to write or proof the link is usable.
        const changed=[];
        if(incremental&&history){
          const snapshots=history.copyStates??={};
          const group=tag([target.product,target.assignmentCode]).slice(0,24);
          const previous=snapshots[group]??{};
          const current={};
          for(const source of ordered){
            const id=activationKey(target,source),status=states.get(id);
            const signature=tag([id,source.submissionState??'']).slice(0,24);
            const observed=previous[id];
            const first=observed?.at??clock();
            const transition=!!observed&&observed.sig!==signature;
            const readNow=transition||observed?.check===true;
            const entry=current[id]={sig:signature,at:first};
            observations.set(id,entry);
            if(!observed||transition)trace('activation_observed',{...target,targetHash:id,
              workKey:workKeyTag(key),observedAt:clock(),previousPoll:history.polledAt,
              reason:transition?'state':status.status==='verified'?'baseline':'inventory'});
            if(readNow&&status.status==='verified'){
              entry.check=true;
              if(status.next>clock())changed.push(source);
            }
          }
          snapshots[group]=current;
        }
        for(const source of native.sources){
          const student=source.classroom?.studentId;
          if(!student)continue;
          const targetId=activationKey(target,source);
          accounts.delete(targetId);
          accounts.set(targetId,tag([target.courseId,student]));
        }
        if(native.copySignal&&work.has(key)){
          const memo=work.get(key);
          memo.copySignal=native.copySignal;
          delete memo.previousCount;
          memo.copyPollAt=incremental?(Math.floor(clock()/minute)+5)*minute:clock()+3*minute;
          if(incremental){
            memo.polledAt=clock();
            if(native.statusDigest)memo.statusDigest=native.statusDigest;
          }
        }
        const due=ordered.filter(source=>{
          const status=states.get(activationKey(target,source));
          return recheckReadOnly(target,status,clock())||(status.next<=clock()&&!['gone','review'].includes(status.status));
        });
        // Sample existing proof read-only on a rotating basis. Unfinished and
        // newly created copies always go first. A failed read never triggers a rewrite.
        due.push(...changed);
        if(safety&&!changed.length){
          const room=Math.max(0,policy.limit-due.length);
          const probes=ordered.filter(source=>{
            const t=states.get(activationKey(target,source));
            return t.status==='verified'&&!t.reason&&t.next>clock();
          });
          due.push(...probes.slice(0,Math.min(room,1)));
        }
        const age=clock()-(work.get(key)?.at??clock());
        const missing=waitingForDocs+attachedTemplateOnly;
        if(missing||!submissions)wake(incremental?5:age<60*minute?3:10,!submissions?'CTA_CLASS_EMPTY':'CTA_WAITING_FOR_DOCS');
        if(due.length&&(!incremental||due.some(x=>states.get(activationKey(target,x)).status!=='verified')||due.length>policy.limit))
          wake(0,'CTA_COPY_CHECK');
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
        if(work.has(key))work.get(key).attempted=true;
        if(incremental&&history){
          if(!matched&&failed){
            // Do not let a past-due safety check bypass an assignment retry,
            // a manual review or a provider Retry-After.
            if(!Number.isFinite(delay))wake(30,'CTA_ASSIGNMENT_REVIEW');
            history.holdUntil=clock()+delay*minute;
          }else delete history.holdUntil;
          if(matched){
            if(!history.safetyAt||safety)history.safetyAt=(Math.floor(clock()/minute)+30)*minute;
            delete history.changedAt;
          }
          history.visitedAt=clock();
        }
        pending.delete(key);
        if((matched||Number.isFinite(delay))&&work.has(key)){
          next(key,clock()+Math.min(delay,360)*minute);
          if(reason)trace('activation_wait',{courseId:item.courseId,courseWorkId:item.courseworkId,reason,next:pending.get(key)});
        }
        if(expedited)await persist();
      }
      const order=adapters=>loop(adapters,adapters.findIndex(a=>a.name===work.get(key)?.lastProduct)+1);
      const advance=product=>{if(work.has(key))work.get(key).lastProduct=product;};
      function markers(unknown){
        const previous=work.get(key);
        if(!previous)return;
        const hashes=[...new Set(unknown)].sort();
        const prior=previous.unsupported??[];
        if(prior.join()===hashes.join()){if(hashes.length)wake(30,'CTA_UNSUPPORTED_CODE');return;}
        previous.unsupported=hashes;
        trace('activation_marker',{courseId:item.courseId,courseWorkId:item.courseworkId,
          sourceVersion:item.sourceVersion,reason:hashes.length?'CTA_UNSUPPORTED_CODE':'CTA_MARKERS_RECOGNIZED',
          count:hashes.length,codeHashes:hashes,responsible:'product',next:clock()+5*minute});
        if(hashes.length)wake(5,'CTA_UNSUPPORTED_CODE');
      }
      function observed(target,source){
        return observations.get(activationKey(target,source));
      }
      async function templateRead(product){
        if(!enabled||!store.templateRead)return;
        const probe=row(product,'template');
        const id=tag([item.courseId,item.courseworkId,product,'template']);
        if(!state.alerts?.some(([key])=>key===id))return;
        if(await store.templateRead({...probe,started:elapsed}))
          trace('activation_template_recovered',probe);
      }
      return {row,choose,end,wake,error,enabled,expedited,order,advance,markers,observed,templateRead};
    }
    return {prepare,priority,cache,blocked,select,visit,state,persist,started:elapsed,mode:policy.mode,
      timing,tracked,work,pending};
  }
  return {begin,scheduled,execute,register:store.register};
}
