import {readFile} from 'node:fs/promises';
import {WebGradingError, sha256} from './web-grader.js';
import {loadReading67TfngGrader} from './web-tfng-grader.js';
import {BUTTERFLIES_CODE, BUTTERFLIES_VERSION} from './butterflies-criteria.js';
import {createReading67Postgres} from './web-postgres.js';
import {materialsAuthority} from './materials-support.js';
import {createLearnerSupportReader, latestCompleteK67Policy} from './learner-support-reader.js';
import {
  table, keys, keyWhere, emptyProgress, publicProgress, publicPre, mutateProgress, validateConclusions
} from './butterflies-progress.js';

const legacyVersion='butterflies-tfng-l12-20261027-v1';
const draftTable='reading_listening67.web_draft';
const draftWhere='owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4';
const args=s=>[s.ownerId,s.courseId,s.code,s.version];
const fail=(code,status=409)=>{throw new WebGradingError(code,status);};
const hasWork=body=>!!(body && (Object.values(body.answers||{}).some(v=>String(v).trim()) ||
  body.notes?.trim() || body.flags?.length || body.annotations?.length));
const message=event=>console.info(JSON.stringify(event));

function revisionsFor(legacy,candidate) {
  // Keep highlight anchors separate from the longer V2 model responses, after grading only.
  const finish=candidate.grader.finish;
  candidate={...candidate,grader:{...candidate.grader,async finish(...params){
    const result=await finish(...params);
    result.grading.question_explanations=result.grading.question_explanations.map((q,i)=>({
      ...q,chunks:q.chunks.map((m,j)=>{
        const anchor=legacy.grader.config.questions[i].chunks[j].expectedEvidence;
        return m.label==='NOT GIVEN'?m:{...m,sourceQuote:anchor};
      }),
    }));
    return result;
  }}};
  // Neutral prompts only. The V1 text, target IDs, model and grading policy stay pinned.
  legacy={...legacy,content:{...legacy.content,questions:legacy.content.questions.map((q,i)=>({
    ...q,chunks:q.chunks.map((m,j)=>({...m,informationNeed:candidate.content.questions[i].chunks[j].informationNeed})),
  }))}};
  const oldPin=legacy.grader.pins.sha256,newPin=candidate.grader.pins.sha256;
  function byPin(pin) {
    if (pin===newPin) return candidate;
    if (pin===oldPin) return legacy;
    fail('GRADER_PIN_MISMATCH',503);
  }
  const forNewRun=scope=>scope.butterflies?.nextV2?candidate:legacy;
  return {
    candidate,storageVersion:legacyVersion,byPin,forNewRun,
    forDraft:(scope,row)=>row?(row.grader_hash==null?legacy:byPin(row.grader_hash)):forNewRun(scope),
    contentForPin:pin=>pin==null?legacy.content:byPin(pin).content,
    contentForVersion:version=>version===BUTTERFLIES_VERSION?candidate.content:legacy.content,
    alternateContent:version=>version===BUTTERFLIES_VERSION?legacy.content:candidate.content,
  };
}

function scopeClass(person) {
  if (!person.classroomHomework) return {classId:person.courseId,studentRef:person.ownerId};
  return person[materialsAuthority];
}

export function selectRelease(policy) {
  const {rollout,courseIds=[]}=policy;
  if (!['off','canary','all'].includes(rollout) || !Array.isArray(courseIds) ||
      rollout==='canary'&&!courseIds.length ||
      courseIds.some(id=>!/^([1-9]\d{0,18}|classroom-\d+-\d+)$/.test(id))) fail('BUTTERFLIES_SWITCH_INVALID',503);
  return (course,authority)=>rollout==='all'||rollout==='canary'&&(courseIds.includes(course)||courseIds.includes(authority));
}

async function classification(person,identity,reader) {
  const mapped=scopeClass(person);
  // A verified Classroom-only copy can legitimately lack any ERP mapping.
  if (!mapped && person.classroomHomework) return 'unmapped';
  const member=person.classroomHomework?await identity.member(mapped.classId,mapped.studentRef):person;
  if (member.ownerId!==mapped.studentRef||member.courseId!==mapped.classId||!/^[1-9]\d{0,18}$/.test(member.erpId))
    fail('BUTTERFLIES_MEMBERSHIP_UNRESOLVED',503);
  const subject={classId:member.courseId,contactId:member.erpId,test:latestCompleteK67Policy};
  const result=await reader(subject,{signal:AbortSignal.timeout(2500)});
  if (result.classId!==subject.classId||result.contactId!==subject.contactId||result.test!==subject.test||
      !['needs_support','standard','pending'].includes(result.decision)) fail('BUTTERFLIES_CLASSIFICATION_UNRESOLVED',503);
  return result.decision;
}

export function createButterfliesRuntime({db,identity,legacy,candidate,pack,reader,release,log=message}) {
  const revisions=revisionsFor(legacy,candidate);
  const pin=candidate.grader.pins.sha256;
  const assertScope=s=>{
    if (s.code!==BUTTERFLIES_CODE || s.version!==legacyVersion) fail('BUTTERFLIES_SCOPE_MISMATCH',403);
  };
  const getProgress=async(tx,s,lock=false)=>(await tx.query('SELECT * FROM '+table+' WHERE '+keyWhere+(lock?' FOR UPDATE':''),keys(s,pack))).rows[0];
  const getDraft=async(tx,s,lock=false)=>(await tx.query('SELECT run_no,grader_hash,body,revision FROM '+draftTable+' WHERE '+draftWhere+(lock?' FOR UPDATE':''),args(s))).rows[0];

  async function open(s,person,entryMode) {
    assertScope(s);
    const authority=scopeClass(person)?.classId??null;
    const enabled=(await release())(s.courseId,authority);
    if (!enabled && (await getDraft(db,s))?.grader_hash!==pin) return null;
    let outcome;
    try {outcome=await entryMode?.()??await classification(person,identity,reader);}
    catch {
      log({event:'butterflies_open',version:pack.contentVersion,outcome:'classification_unavailable'});
      fail('BUTTERFLIES_CLASSIFICATION_UNAVAILABLE',503);
    }
    const supported=outcome==='needs_support';
    const prepared=await db.transaction(async tx=>{
      // Serialize this decision with a concurrent first save or reset. Opening is never a submission or a Docs event.
      await tx.query('INSERT INTO '+draftTable+'(owner_id,course_id,assignment_code,content_version,grader_hash) '+
        'VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[...args(s),pin]);
      const draft=await getDraft(tx,s,true);
      const activity=hasWork(draft.body)||(await tx.query('SELECT 1 FROM reading_listening67.web_attempt WHERE '+draftWhere+
        ' AND run_no=$5 LIMIT 1',[...args(s),draft.run_no])).rows.length>0;
      if (draft.grader_hash!==pin && enabled && !activity) {
        if (draft.grader_hash) revisions.byPin(draft.grader_hash);
        await tx.query('UPDATE '+draftTable+' SET grader_hash=$5 WHERE '+draftWhere,[...args(s),pin]);
        draft.grader_hash=pin;
      }
      const v2=draft.grader_hash===pin;
      const previous=await getProgress(tx,s,true);
      const progress=previous?.progress||emptyProgress();
      const completed=progress.quiz.every(Boolean)&&progress.mini.every(Boolean);
      const sameRun=previous?.run_no===draft.run_no;
      // Keep a started run open. Classification changes apply on entry, never on a background poll.
      const entered=!v2||!supported||activity||!!(completed&&previous?.entered);
      const changed=!sameRun || previous?.supported!==supported || previous?.entered!==entered;
      let row=previous;
      const params=keys(s,pack);
      if (!previous) {
        row=(await tx.query('INSERT INTO '+table+'(owner_id,course_id,assignment_code,content_version,pre_version,'+
          'run_no,authority_class,supported,entered,progress,main_opened) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'+
          'CASE WHEN $9 THEN now() END) RETURNING *',
          [...params,draft.run_no,authority,supported,entered,JSON.stringify(progress)])).rows[0];
      } else if (changed||previous.authority_class!==authority) {
        row=(await tx.query('UPDATE '+table+' SET run_no=$6,authority_class=$7,supported=$8,entered=$9,revision=revision+1,'+
          'receipts=$10::jsonb,reading_view=$11::jsonb,view_revision=view_revision+1,'+
          'main_opened=CASE WHEN $9 THEN coalesce(main_opened,now()) ELSE main_opened END,saved_at=now() WHERE '+keyWhere+
          ' RETURNING *',[...params,draft.run_no,authority,supported,entered,'[]',JSON.stringify(sameRun?previous.reading_view:{})])).rows[0];
      }
      return {v2,row};
    });
    const {v2,row}=prepared;
    const detail={
      code:s.code,version:v2?BUTTERFLIES_VERSION:legacyVersion,runNo:row.run_no,stage:row.entered?'main':'pre',
      view:row.reading_view,viewRevision:row.view_revision,
      ...(supported?{pre:publicPre(pack),progress:publicProgress(row,pack),...(row.entered?{glossary:pack.glossary}:{})}:{}),
    };
    log({event:'butterflies_open',version:detail.version,stage:detail.stage,courseId:s.courseId,
      supported,runNo:row.run_no,preCompleted:!!row.pre_completed});
    return detail;
  }

  async function guard(s,request) {
    assertScope(s);
    const row=(await db.query('SELECT d.run_no,d.grader_hash,p.run_no AS linked,p.entered,p.authority_class,'+
      'CASE WHEN p.run_no IS NULL THEN d.body END AS legacy_body '+
      'FROM '+draftTable+' d LEFT JOIN '+table+' p ON p.owner_id=d.owner_id::text AND p.course_id=d.course_id '+
      'AND p.assignment_code=d.assignment_code AND p.content_version=$5 AND p.pre_version=$6 WHERE '+
      'd.owner_id=$1 AND d.course_id=$2 AND d.assignment_code=$3 AND d.content_version=$4',
      [...args(s),pack.contentVersion,pack.version])).rows[0];
    const nextV2=(await release())(s.courseId,row?.authority_class);
    if (nextV2 && (!row || !row.linked && !hasWork(row.legacy_body))) fail('LESSON_VERSION_CHANGED');
    if (row?.grader_hash===pin) {
      if (!row.entered || row.run_no!==row.linked) {
        // A successful reset already moved the draft. Only its own recorded
        // mutation may reach store.reset for a request-hash checked receipt.
        const replay=request.method==='POST' && request.path==='/reset' && row.entered &&
          row.run_no===row.linked+1 && typeof request.body?.mutationId==='string' &&
          (await db.query('SELECT 1 FROM reading_listening67.web_mutation WHERE '+draftWhere+
            ' AND mutation_id::text=$5',[...args(s),request.body.mutationId])).rows.length===1;
        if (!replay) fail('BUTTERFLIES_PRE_REQUIRED',423);
      }
      if (request.method==='PUT' && request.body?.contentVersion!==BUTTERFLIES_VERSION)
        fail('LESSON_VERSION_CHANGED');
    }
    return {nextV2,runNo:row?.run_no,v2:row?.grader_hash===pin};
  }
  async function locked(tx,s,submitting=false) {
    const draft=await getDraft(tx,s);
    if (draft?.grader_hash!==pin) return;
    const row=await getProgress(tx,s,true);
    if (!row?.entered||row.run_no!==draft.run_no||s.butterflies?.runNo!==draft.run_no||!s.butterflies?.v2)
      fail('BUTTERFLIES_PRE_REQUIRED',423);
    if (submitting) validateConclusions(candidate.content,draft.body.answers||{});
  }
  return {
    revisions,open,guard,
    beforeWrite:(tx,s)=>locked(tx,s),beforeSubmit:(tx,s)=>locked(tx,s,true),
    async progress(s,input) {
      assertScope(s);
      return db.transaction(async tx=>{
        const draft=await getDraft(tx,s,true);
        if (!draft||draft.run_no!==input?.runNo) fail('LESSON_VERSION_CHANGED');
        return mutateProgress(tx,s,pack,input,log);
      });
    },
  };
}

export async function loadButterfliesRuntime({config,db,identity,content,grader}) {
  if (!config) return null;
  if (content.code!==BUTTERFLIES_CODE||content.version!==legacyVersion) fail('BUTTERFLIES_SCOPE_MISMATCH',503);
  async function file(path,hash) {
    const bytes=await readFile(path,'utf8');
    if (!hash||sha256(bytes)!==hash) fail('BUTTERFLIES_FILE_CHANGED',503);
    return JSON.parse(bytes);
  }
  const current=await file(config.contentPath,config.contentSha256);
  const pack=await file(config.prePath,config.preSha256);
  const next=await loadReading67TfngGrader({snapshotPath:config.graderPath,expectedSha256:config.graderSha256});
  const ids=def=>def.targets.map(t=>t.id).join(',');
  if (current.version!==BUTTERFLIES_VERSION || current.code!==content.code || current.type!=='tfng' ||
      next.config.version!==current.version || pack.contentVersion!==current.version || pack.code!==current.code ||
      pack.version!=='film-club-20261216-v1' || ids(content)!==ids(current) || ids(current)!==ids(next.config) ||
      JSON.stringify(current.paragraphs)!==JSON.stringify(content.paragraphs) ||
      pack.quiz.length!==6 || pack.mini.length!==4 || pack.examples.length!==3 ||
      current.questions.some((q,i)=>q.text!==content.questions[i]?.text||q.chunks.length!==3||
        q.chunks.some((m,j)=>!m.informationNeed || m.text!==content.questions[i].chunks[j]?.text)))
    fail('BUTTERFLIES_SCOPE_MISMATCH',503);
  const release=async()=>selectRelease(JSON.parse(await readFile(config.switchPath,'utf8')));
  await release();
  await db.query('SELECT run_no,revision,entered FROM '+table+' LIMIT 0');
  const assessment=createReading67Postgres({
    connectionString:(await readFile(config.connectionFile,'utf8')).trim(),readOnly:true,max:2,timeoutMs:2000,
  });
  try {
    await assessment.query('SELECT decision FROM assessment_support.k67_effective_classification LIMIT 0');
    const reader=createLearnerSupportReader(assessment,{useTeacherDecisions:true});
    return {...createButterfliesRuntime({db,identity,legacy:{content,grader},candidate:{content:current,grader:next},
      pack,reader,release}),close:()=>assessment.close()};
  } catch (error) {
    await assessment.close();
    throw error;
  }
}
