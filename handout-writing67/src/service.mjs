import {canFillIdea} from './idea-import.mjs';
import {newBrainstorm,markOutlineChange,applyBrainstorm} from './brainstorm.mjs';
import {coursePractice,practiceActivities} from './course-practice.mjs';
import {checkPracticeMember} from './practice-member.mjs';
import {lesson9SaveCheck} from './lesson9-save.mjs';
import {sources,readChain,resumeText,revise} from './share-chain.mjs';
import {LIVING_IDEAS,LIVING_OUTLINE,livingIdeas,livingStages} from './writing-practice02-share.mjs';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {parseAiResult} from './processor.mjs';
import {publicThreads, changeThread} from './comments.mjs';
import {LEGACY_LESSON5,publicLesson} from './lessons.mjs';
import {fashionDirections,isBodyOutline,isTwoQuestionOutline,outlineRelation,validOutlineDirection,validOutlineStance,legacyLesson6,needsSecondIdea} from './workflow.mjs';
import {lesson4ShareEnabled, normalizeLesson4Share, practiceStatus, queueLesson4Share} from './writing-lesson4-share.mjs';
import {isLesson6Outline,lesson6CoverageMissing,lesson6ShareEnabled,LESSON6_DIMENSIONS} from './writing-lesson6.mjs';
import {Q51_GUIDED_SUFFIX,q51Activity,q51GuidedJob,validQ51GuidedFeedback} from './writing-practice01-guided-check.mjs';
import {PRACTICE01_IDEAS,isPractice01Ideas,practice01ShareEnabled} from './writing-practice01-share.mjs';

import {FASHION_STANCES,FASHION_TOPIC,fashionShareEnabled,isFashionIdeas} from './writing-fashion-homework.mjs';

import {ideaPolicy,allowsDepth,depthPaused,depthSection,depthApproved,depthBasis,depthFields,chainFields,effectiveOutline,sameIdea,emptyIdea,forWriting} from './idea-policy.mjs';

export const PRODUCT = 'handout-writing67';
import {ORDER,FIELDS,workflowFor,isWhole,isMulti,isPrepared,isOpinion,PREPARATION,planFields,solutionsFor,preparationContext,preparationError,requiredFields,AGREEMENT_LEVELS,bodyView,bodyKey,bodyIndexOf,localKey,vocabularyKey,jobStateKey,sectionFor,ideaPassed,available,vocabEligible,vocabFields,GUIDED,WHOLE,Q51_PAIR,practice01StanceRelation} from './workflow.mjs';
export {ORDER,FIELDS} from './workflow.mjs';
export const TOPIC = LEGACY_LESSON5.topic;
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function fail(code, status=400) { throw Object.assign(new Error(code), {status}); }
const string = value => typeof value==='string' && value.trim().length>0 && value.length<=4000;
const id = value => typeof value==='string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object = value => value!==null && typeof value==='object' && !Array.isArray(value);
export const publicTeacherComments = s => (s.teacherComments||[]).map(c=>({ref:c.ref,section:c.section,feedback:c.feedback,authorName:c.authorName,createdAt:c.createdAt,snapshot:c.snapshot}));
const passed = (s,key) => s.steps[key].status==='passed';


// Chỉ đối chiếu những trường thật sự được prompt dùng; snapshot đầy đủ vẫn giữ cho audit.
export function dependencies(section,ideaIndex,workflowMode,bodyIndex,preparationMode,preparationKind){
  if(preparationMode===PREPARATION){
    const fields=planFields({preparationKind});
    if(section==='outline')return fields;
    const b=bodyIndexOf(section)||bodyIndex,local=section?localKey(section):null;
    const own=!section?vocabFields(ideaIndex,b):local==='topic'?[bodyKey(b,'topicSentence')]:[bodyKey(b,'topicSentence'),...vocabFields(ideaIndex,b),...(local==='si2'?vocabFields(1,b):[])];
    return [...new Set([...fields,...own])];
  }
  const b=bodyIndexOf(section)||bodyIndex;
  if(b)return dependencies(section?localKey(section):null,ideaIndex,workflowMode).map(k=>bodyKey(b,k));
  if(!section)return vocabFields(ideaIndex);
  if(workflowMode==='whole-chain-v1'&&section!=='topic')return [...(section==='si2'?FIELDS.topic:['idea1','topicSentence']),...vocabFields(ideaIndex),...(section==='si2'?vocabFields(1):[])];
  if(section==='topic')return FIELDS.topic;
  return [...new Set([section,'idea'+ideaIndex,'topicSentence',...(section[0]==='x'?['a'+ideaIndex]:[]),...(['a','x'].includes(section[0])?['b'+ideaIndex]:[]),...(section==='b2'?['b1']:[])])];
}
const relevant = (job,responses) => {
  if(job.snapshot?.ideaPolicy?.depth?.length&&job.bodyIndex&&!job.snapshot?.outlineOnly){
    const b=job.bodyIndex,fields=[...depthFields(b),'chosenSolution'];
    if(job.kind==='vocab'&&!job.snapshot.oneIdea||localKey(job.section)==='si2')fields.push(...chainFields(b,2));
    if(job.snapshot.supplement)fields.push(bodyKey(3-b,'idea1'),bodyKey(3-b,'idea2'));
    if(localKey(job.section)==='topic')fields.push(bodyKey(b,'idea2'));
    return hash(Object.fromEntries(fields.map(k=>[k,responses[k]])));
  }
  const fields=isPractice01Ideas(job.snapshot)
    ? [...(livingIdeas(job.snapshot)&&job.bodyIndex===1?[]:['stance']),...(job.snapshot.q51Check==='body-v2'
      ? workflowFor(job.snapshot).fields[job.section]
      : Object.values(workflowFor(job.snapshot).fields).flat())]
    : dependencies(job.section,job.ideaIndex,job.workflowMode,job.bodyIndex,job.preparationMode,job.preparationKind);
  return hash(Object.fromEntries(fields.map(key=>[key,responses[key]])));
};
// API trả hai nhánh rõ ràng; storage dùng khóa có tiền tố để transaction chỉ hợp nhất trường đổi.
const usesShare = value => isTwoQuestionOutline(value) || isLesson6Outline(value) || isPractice01Ideas(value);
const shareEnabled = lesson => lesson4ShareEnabled(lesson) || lesson6ShareEnabled(lesson) || fashionShareEnabled(lesson) || practice01ShareEnabled(lesson);
const homeworkAssignment = (value, activity) => {
  if (typeof value !== 'string') return false;
  if (activity === LIVING_IDEAS)
    return value.startsWith('hw-k67-writing-practice02-') && uuid.test(value.slice('hw-k67-writing-practice02-'.length));
  if (activity === PRACTICE01_IDEAS)
    return value.startsWith('hw-k67-writing-practice01-') && uuid.test(value.slice('hw-k67-writing-practice01-'.length));
  return /^hw-k67-writing-lesson[46789]-\d+$/.test(value) && value.startsWith('hw-k67-writing-'+activity+'-');
};

// Private ideas sessions are issued only after Homework binds a personal Classroom Docs.
const classroomIdeasActivity = /^lesson[468]$/;
const PRACTICE01_OUTLINE = 'practice01-outline';
function practice01Binding(input){
  const living=homeworkAssignment(input?.assignmentId,LIVING_IDEAS);
  const ideas=living?LIVING_IDEAS:PRACTICE01_IDEAS;
  const outline=living?LIVING_OUTLINE:PRACTICE01_OUTLINE;
  if (!object(input) || !id(input.classRef) || !id(input.studentRef) ||
      !homeworkAssignment(input.assignmentId,ideas) || input.contentVersion!==1)
    fail('WRITING_ENTRY_REQUIRED',403);
  const {classRef,studentRef,assignmentId,contentVersion}=input;
  return {ideas,outline,classRef,studentRef,writingEntry:{assignmentId,contentVersion},
    identity:[classRef,studentRef,assignmentId,contentVersion]};
}
function classroomIdeasEntry(input,activity) {
  if (!classroomIdeasActivity.test(activity)) return false;
  const match = /^hw-classroom-writing-(lesson[468])-([1-9][0-9]{0,19})-([1-9][0-9]{0,19})$/.exec(input.assignmentId||'');
  return match?.[1]===activity && input.classRef==='classroom-'+match[2] &&
    uuid.test(input.studentRef||'') && Number.isSafeInteger(input.contentVersion) && input.contentVersion===1;
}

const classroomGuidedSource = Object.freeze({lesson5:'lesson4',lesson7:'lesson6',lesson9:'lesson8',lesson11:null,lesson13:null,lesson15:null});
function classroomGuidedEntry(input) {
  if (!object(input) || !Object.hasOwn(classroomGuidedSource,input.activity)) fail('WRITING_ENTRY_REQUIRED',403);
  const match = /^hw-classroom-writing-(lesson(?:[579]|11|13|15))-([1-9][0-9]{0,19})-([1-9][0-9]{0,19})$/.exec(input.assignmentId||'');
  if (match?.[1]!==input.activity || input.classRef!=='classroom-'+match[2] || !uuid.test(input.studentRef||'') ||
      (input.contentVersion!==1 && (input.activity!=='lesson9' || input.contentVersion!==2)))
    fail('WRITING_ENTRY_REQUIRED',403);
  const {activity,classRef,studentRef,assignmentId,contentVersion}=input;
  return {activity,classRef,studentRef,writingEntry:{assignmentId,contentVersion},
    key:JSON.stringify([activity,classRef,studentRef,assignmentId,contentVersion])};
}
function assertClassroomGuidedSession(session,{activity,classRef,studentRef,writingEntry}) {
  if (session.activity!==activity || session.classRef!==classRef || session.studentRef!==studentRef ||
      session.writingEntry?.assignmentId!==writingEntry.assignmentId || session.writingEntry?.contentVersion!==writingEntry.contentVersion)
    fail('WRITING_ENTRY_MISMATCH',409);
}

export function withBodies(session,value){
  const policy=ideaPolicy(session);
  if(policy)value={...value,ideaPolicy:policy,...(session.supplementalIdeas?{supplementalIdeas:session.supplementalIdeas}:{})};
  if(!isMulti(session))return policy?.autoOpen&&ideaPassed(session,1)?{...value,idea2Open:true}:value;
  if(isBodyOutline(session)){
    // Compare the stored inputs before returning the fields allowed in this view.
    const relation=outlineRelation(session);
    if(legacyLesson6(session))value={...value,legacyLesson6:true};
    if(needsSecondIdea(session)&&passed(session,'body2_topic')){
      const step={...value.steps.body2_topic,status:'revision'};
      delete step.approval;
      value={...value,steps:{...value.steps,body2_topic:step}};
    }
    return {...value,relation,completed:relation==='passed',...(isLesson6Outline(session)&&relation==='coverage'?{
      missingDimensions:lesson6CoverageMissing([session.steps.body1_topic,session.steps.body2_topic]),
    }:{}),...(relation==='fashion_stance'||relation==='fashion_stance_unknown'?{
      fashionComparison:fashionDirections(session),
    }:{})};
  }
  if(policy?.depth.length) {
    if(depthPaused(session))value={...value,depthPaused:true};
    const {one,complete}=effectiveOutline(session,workflowFor(session));
    const bodyProgress=Object.fromEntries([1,2].map(n=>[n,{...session.bodyProgress?.[n],
      idea2Open:ideaPassed(session,1,n)||!!session.bodyProgress?.[n]?.idea2Open}]));
    value={...value,bodyProgress,oneIdeaBodies:one,completed:complete};
  }
  return {...value,bodies:Object.fromEntries([1,2].map(n=>[n,bodyView(value,n)])),
    completed:value.completed??workflowFor(value).order.every(k=>value.steps[k]?.status==='passed')};
}
function checkBody(s,input,key){
  if(isMulti(s)&&(!(isPrepared(s)&&(key==='outline'||planFields(s).includes(key))&&bodyIndexOf(key)===0?[0]:[1,2]).includes(input.bodyIndex)||bodyIndexOf(key)!==input.bodyIndex))fail('BODY_IDENTITY_MISMATCH',409);
}

export function lesson4BodyProgress(session, body) {
  const step = session.steps[bodyKey(body,'topic')];
  if(body===2&&step?.status==='passed'&&needsSecondIdea(session))
    return {body,status:'revision',passed:false,jobRef:null,passedAt:null};
  const result = step?.history?.at(-1);
  return {
    body, status: step?.status || 'draft',
    passed: session.practice?.status === 'accepted' && step?.status === 'passed' &&
      result?.status === 'passed' && Boolean(result.jobRef),
    jobRef: result?.jobRef || null,
    passedAt: step?.approval?.at || null
  };
}

export function lesson6Progress(session, sharePolicy) {
  const accepted=session.practice?.status==='accepted'&&session.practice.policy===sharePolicy;
  const relation=accepted?outlineRelation(session):'waiting';
  const bodies=[1,2].map(body=>({...lesson4BodyProgress(session,body),...(!accepted?{passed:false}:{})}));
  return {ref:session.ref,version:session.version,accepted,bodies,relation,completed:relation==='passed'};
}

export function createService({store, roster, lesson9Snapshot, lesson5Snapshot, courseSnapshot, secret, practiceReader, clock=Date.now, leaseMs=300000, sessionMs=43200000, maxLeases=null, maxJobMs=1800000, retryDelays=[0,0,0], renderJob, lesson5HomeworkImport=false, lesson7HomeworkImport=false, lesson7CanOpen=false, fashionHomeworkImport=false, legacyFashionClasses=null, q51GuidedClasses=[], promptVersion='lesson5-rubric-v3',lessons={lesson5:{...LEGACY_LESSON5,promptVersion}}}) {
  if (typeof secret!=='string' || secret.length<32 || leaseMs<=180000) fail('CONFIG_INVALID');
  if(maxLeases!==null&&(!Number.isSafeInteger(maxLeases)||maxLeases<1))fail('CONFIG_INVALID');
  if(!Number.isSafeInteger(maxJobMs)||maxJobMs<leaseMs*3||retryDelays.length!==3||retryDelays.some(v=>!Number.isSafeInteger(v)||v<0))fail('CONFIG_INVALID');
  const sign = value => createHmac('sha256',secret).update(value).digest('base64url');
  const lessonFor=activity=>{if(!Object.hasOwn(lessons,activity))fail('LESSON_NOT_FOUND',404);return lessons[activity];};
  const allQ51Guided=q51GuidedClasses.length===1&&q51GuidedClasses[0]==='*';
  const q51Guided=s=>livingStages(s)||q51Activity(s.activity)&&(allQ51Guided||q51GuidedClasses.includes(s.classRef));
  const versionAvailable=j=>j.promptVersion===lessonFor(j.snapshot?.activity||'lesson5').promptVersion+(j.snapshot?.q51GuidedFeedback?Q51_GUIDED_SUFFIX:'');
  function lesson6RecheckSections(session) {
    if(!isLesson6Outline(session)||session.practice?.status!=='accepted'||
      lessonFor(session.activity).promptVersion!=='lesson6-rubric-v2'||outlineRelation(session)!=='coverage')return [];
    return [1,2].map(n=>bodyKey(n,'topic')).filter(section=>{
      const last=session.steps[section].history.at(-1);
      return last?.status==='passed'&&session.jobs.some(job=>job.jobRef===last.jobRef&&job.promptVersion==='lesson6-rubric-v1');
    });
  }
  const publicSession = s => {
    // Lấy job cuối của từng bước/ý trước khi lọc, không hiện lỗi cũ sau lượt mới đã đạt.
    const latest=Object.fromEntries(s.jobs.map(j=>[jobStateKey(j),j]));
    const processing=Object.fromEntries(Object.entries(latest).filter(([,j])=>['queued','leased','failed'].includes(j.status)).map(([key,j])=>[key,{jobRef:j.jobRef,status:j.status,tries:j.tries,maxTries:3,createdAt:j.createdAt,deadlineAt:j.deadlineAt??j.createdAt+maxJobMs,leaseUntil:j.leaseUntil,nextAttemptAt:j.nextAttemptAt??null,error:j.error??null}]));
    const recheckSections=lesson6RecheckSections(s);
    return withBodies(s,{ref:s.ref,activity:s.activity,...(q51Guided(s)?{q51GuidedFeedback:true}:{}),...(recheckSections.length?{recheckSections}:{}),...(isBodyOutline(s)?{outlineOnly:true}:{}),...(isMulti(s)?{handoutMode:s.handoutMode,bodyProgress:s.bodyProgress,...(isPrepared(s)?{preparationMode:s.preparationMode,...preparationContext(s)}:{})}:{}),workflowMode:s.workflowMode||GUIDED,workflowVersion:s.workflowVersion||1,body:s.body||2,classRef:s.classRef,studentRef:s.studentRef,responses:s.responses,version:s.version,idea2Open:s.idea2Open,steps:s.steps,vocabulary:s.vocabulary,teacherComments:publicTeacherComments(s),commentThreads:publicThreads(s),commentVersion:s.commentVersion||0,...(s.lesson5IdeaSource?{lesson5IdeaSource:s.lesson5IdeaSource}:{}),...(s.lesson7IdeaSource?{lesson7IdeaSource:lesson7IdeaSummary(s.lesson7IdeaSource)}:{}),...(s.fashionIdeaSource?{fashionIdeas:fashionContext(s.fashionIdeaSource)}:{}),submittedSections:[...new Set(s.jobs.filter(j=>j.kind==='grade').map(j=>j.section))],processing,...(s.writingEntry?{writingEntry:s.writingEntry}:{}),...(s.practice01IdeaSource?{practice01IdeaSource:s.practice01IdeaSource}:{}),...(usesShare(s)?{practice:practiceStatus(s.practice),...(livingIdeas(s)&&s.practice?.status==='accepted'&&s.practice.seed&&!s.practice.seedApplied?{sheetPreview:s.practice.seed}:{}),...(canOfferLesson5(s)?{lesson5IdeaAvailable:true}:{}),...lesson7Offer(s)}:{})});
  };
  const expiryDue = (session, now) => session.jobs.some(job =>
    ['queued', 'leased'].includes(job.status) && (now >= (job.deadlineAt ?? job.createdAt + maxJobMs) ||
      (job.status === 'leased' && job.leaseUntil <= now)));
  const signed = content => `${content}.${sign(content)}`;
  const classroomGuidedToken = session => session.writingEntry&&session.classRef.startsWith('classroom-')&&
    Object.hasOwn(classroomGuidedSource,session.activity);
  const issue = s => signed(`${[PRACTICE01_IDEAS,PRACTICE01_OUTLINE,LIVING_IDEAS,LIVING_OUTLINE].includes(s.activity)?'writing-q51-':classroomGuidedToken(s)?'writing-guided-':s.fashionIdeaSource?'writing9-':isFashionIdeas(s)?'writing8-':isTwoQuestionOutline(s)?'writing4-':isLesson6Outline(s)?(s.classRef.startsWith('classroom-')?'writing6-classroom-':'writing6-'):s.lesson5IdeaSource?'writing5-':s.activity==='lesson7'&&s.lesson7IdeaSource?'writing7-':''}${s.ref}.${clock()+sessionMs}`);
  function signatureMatches(content,sig){
    const expected=sign(content);
    return typeof sig==='string'&&Buffer.byteLength(sig)===Buffer.byteLength(expected)&&timingSafeEqual(Buffer.from(sig),Buffer.from(expected));
  }
  const authorize = (ref,token) => {
    if (typeof token!=='string') fail('SESSION_UNAUTHORIZED',401);
    const [owner,expiry,sig,...extra] = token.split('.');
    if(extra.length||![ref,'writing3-'+ref,'writing9-homework-'+ref,'writing4-'+ref,'writing5-'+ref,'writing6-'+ref,'writing6-classroom-'+ref,'writing7-'+ref,'writing8-'+ref,'writing9-'+ref,'writing-guided-'+ref,'writing-q51-'+ref].includes(owner)||!/^\d+$/.test(expiry||'')||Number(expiry)<=clock()||!signatureMatches(`${owner}.${expiry}`,sig))fail('SESSION_UNAUTHORIZED',401);
    return owner;
  };
  function authorizeHomework(ref,token){
    if(typeof token!=='string'||(!token.startsWith('writing5-')&&!token.startsWith('writing-guided-')))
      fail('LESSON5_HOMEWORK_AUTH_REQUIRED',403);
    const owner=authorize(ref,token);
    if(owner!=='writing5-'+ref&&owner!=='writing-guided-'+ref)fail('LESSON5_HOMEWORK_AUTH_REQUIRED',403);
  }
  function authorizeLesson7(ref,token){
    if(typeof token!=='string'||(!token.startsWith('writing7-')&&!token.startsWith('writing-guided-')))
      fail('LESSON7_HOMEWORK_AUTH_REQUIRED',403);
    const owner=authorize(ref,token);
    if(owner!=='writing7-'+ref&&owner!=='writing-guided-'+ref)fail('LESSON7_HOMEWORK_AUTH_REQUIRED',403);
  }
  function authorizeFashion(ref,token){
    const owner=authorize(ref,token);
    if(owner!=='writing9-'+ref&&owner!=='writing9-homework-'+ref&&owner!=='writing-guided-'+ref)fail('LESSON9_HOMEWORK_AUTH_REQUIRED',403);
  }
  const fashionContext=({sourceVersion,whyMessage,effects,classRef,assignmentId,contentVersion})=>({
    sourceVersion,whyMessage,effects,...(classRef?{classroomSource:{assignmentId,contentVersion}}:{}),
  });
  async function fashionScope(input,activity){
    if(!object(input)||!/^IC[0-9]+$/.test(input.classRef||'')||!id(input.studentRef)||
      !homeworkAssignment(input.assignmentId,activity)||!Number.isSafeInteger(input.contentVersion)||input.contentVersion<1)
      fail('WRITING_ENTRY_REQUIRED',403);
    return fashionRosterScope(input,activity);
  }
  async function fashionRosterScope({classRef,studentRef},activity){
    const lesson=lessonFor(activity);
    if(lesson.topic!==FASHION_TOPIC||activity==='lesson9'&&(!isWhole(lesson)||isMulti(lesson)||lesson.body!==1))
      fail('WRITING_ENTRY_MISMATCH',409);
    const room=(await api.roster(activity,classRef)).find(row=>row.classRef===classRef);
    if(!room?.students.some(student=>student.studentRef===studentRef))fail('STUDENT_OUT_OF_SCOPE',403);
    return {activity,classRef,studentRef};
  }
  const classroomFashionEntry=input=>object(input)&&classroomIdeasEntry(input,'lesson8');
  async function classroomFashionTarget(input){
    if(!/^IC[0-9]+$/.test(input.targetClassRef||''))fail('STUDENT_OUT_OF_SCOPE',403);
    const snapshot=lesson9Snapshot?.();
    if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
    const room=snapshot.classes.find(row=>row.classRef===input.targetClassRef);
    if(room?.classroomCourseId!==input.classRef.slice('classroom-'.length)||
      !room.students.some(student=>student.studentRef===input.studentRef))fail('STUDENT_OUT_OF_SCOPE',403);
    return fashionRosterScope({classRef:room.classRef,studentRef:input.studentRef},'lesson9');
  }
  async function fashionHandoutScope(input){
    if(classroomFashionEntry(input))return classroomFashionTarget(input);
    await fashionScope(input,'lesson8');
    return fashionRosterScope(input,'lesson9');
  }
  const matchesFashionImport=(source,input)=>source.assignmentId===input.assignmentId&&
    (!classroomFashionEntry(input)||source.classRef===input.classRef&&source.contentVersion===input.contentVersion);
  const fashionSourceKey=({classRef,studentRef,assignmentId,contentVersion})=>
    JSON.stringify(['lesson8',classRef,studentRef,assignmentId,contentVersion]);
  const fashionHandoutKey=({classRef,studentRef})=>JSON.stringify(['lesson9',classRef,studentRef]);
  const fashionSourceMatches=(source,{classRef,studentRef,assignmentId,contentVersion})=>
    source&&isFashionIdeas(source)&&source.classRef===classRef&&source.studentRef===studentRef&&
    source.writingEntry?.assignmentId===assignmentId&&source.writingEntry?.contentVersion===contentVersion;
  function fashionSourceComplete(source){
    const progress=lesson6Progress(source,lessonFor('lesson8').sharePolicy);
    return progress.completed&&progress.bodies.every(body=>body.passed)&&
      workflowFor(source).order.flatMap(section=>requiredFields(source,section)).every(field=>string(source.responses[field]));
  }
  function assertFashionAssignment(session,assignmentId){
    const imported=session.fashionIdeaSource;
    const sourceAssignment=assignmentId.replace('writing-lesson9-','writing-lesson8-');
    // The import belongs to the learner and the Lesson 8 assignment. The
    // Homework service verifies the current Lesson 9 entry on its own route.
    if(imported&&(imported.assignmentId!==sourceAssignment||
      imported.targetAssignmentId&&imported.targetAssignmentId!==assignmentId))
      fail('WRITING_ENTRY_MISMATCH',403);
  }
  async function openedFashionHandout(session,writing=false){
    const owner=(writing?'writing9-homework-':'writing9-')+session.ref;
    const projection=publicSession(forWriting(session,owner));
    if(session.fashionIdeaSource){
      const source=session.fashionIdeaSource;
      const current=await store.readIdentity(fashionSourceKey({...session,...source}));
      projection.fashionIdeas.sourceChanged=Boolean(current&&current.version!==source.sourceVersion);
    }
    return {session:projection,token:signed(`${owner}.${clock()+sessionMs}`)};
  }
  const lesson7IdeaSummary=({fields,sourceVersion,stance})=>({fields,sourceVersion,stance});
  const verifiedOutline=s=>isTwoQuestionOutline(s)&&s.writingEntry&&s.practice?.status==='accepted'&&
    s.practice.policy===lessons.lesson4?.sharePolicy;
  const sourceIdeas=s=>Object.fromEntries(['idea1','idea2'].flatMap(field=>{
    const text=s.responses?.[bodyKey(2,field)];
    return typeof text==='string'&&text.trim()&&text.length<=4000?[[field,text]]:[];
  }));
  const canOfferLesson5=s=>verifiedOutline(s)&&lessons.lesson5&&
    (!lessons.lesson5.classes||lessons.lesson5.classes.includes(s.classRef))&&Object.keys(sourceIdeas(s)).length>0;
  async function lesson5ClassroomTarget(input){
    if(!classroomIdeasEntry(input,'lesson4')||!/^IC[0-9]+$/.test(input.targetClassRef||''))
      fail('WRITING_ENTRY_REQUIRED',403);
    const snapshot=lesson5Snapshot?.();
    if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
    const room=snapshot.classes.find(row=>row.classroomCourseId===input.classRef.slice('classroom-'.length));
    if(!room||room.classRef!==input.targetClassRef||!room.students.some(student=>student.studentRef===input.studentRef))
      fail('STUDENT_OUT_OF_SCOPE',403);
    return {activity:'lesson5',classRef:room.classRef,studentRef:input.studentRef};
  }
  const lesson4ClassroomKey=input=>
    JSON.stringify(['lesson4',input.classRef,input.studentRef,input.assignmentId,input.contentVersion]);
  const lesson5HandoutKey=target=>JSON.stringify(['lesson5',target.classRef,target.studentRef]);
  const matchesLesson4Classroom=(session,input)=>session?.activity==='lesson4'&&
    session.classRef===input.classRef&&session.studentRef===input.studentRef&&
    session.writingEntry?.assignmentId===input.assignmentId&&session.writingEntry.contentVersion===input.contentVersion;
  const readyForLesson5=session=>verifiedOutline(session)&&
    [1,2].every(body=>lesson4BodyProgress(session,body).passed)&&Boolean(sourceIdeas(session).idea1);
  const matchesLesson5Import=(imported,input)=>imported.assignmentId===input.assignmentId&&
    imported.contentVersion===input.contentVersion;
  const lesson7Key=({classRef,studentRef})=>JSON.stringify(['lesson7',classRef,studentRef]);
  const lesson6Key=({classRef,studentRef,assignmentId,contentVersion})=>
    JSON.stringify(['lesson6',classRef,studentRef,assignmentId,contentVersion]);
  const lesson6Matches=(session,input)=>Boolean(session&&isLesson6Outline(session)&&
    session.classRef===input.classRef&&session.studentRef===input.studentRef&&
    session.writingEntry?.assignmentId===input.assignmentId&&session.writingEntry.contentVersion===input.contentVersion);
  function lesson6ReadyForLesson7(source){
    const progress=lesson6Progress(source,lessonFor('lesson6').sharePolicy);
    return progress.accepted&&progress.completed&&progress.bodies.every(body=>body.passed)&&Boolean(sourceIdeas(source).idea1);
  }
  async function classroomLesson7Target(input){
    if(!object(input)||!classroomIdeasEntry(input,'lesson6')||!/^IC[0-9]+$/.test(input.targetClassRef||''))
      fail('WRITING_ENTRY_REQUIRED',403);
    if(!lessons.lesson7||lessons.lesson6?.topic!==lessons.lesson7.topic)fail('LESSON7_TRANSFER_UNAVAILABLE',404);
    const snapshot=lesson5Snapshot?.();
    if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
    const pair=snapshot.classes.find(row=>row.classRef===input.targetClassRef&&
      row.classroomCourseId===input.classRef.slice('classroom-'.length));
    const released=(await api.roster('lesson7',input.targetClassRef)).find(row=>row.classRef===input.targetClassRef);
    if(!pair?.students.some(student=>student.studentRef===input.studentRef)||
      !released?.students.some(student=>student.studentRef===input.studentRef))fail('STUDENT_OUT_OF_SCOPE',403);
    return {activity:'lesson7',classRef:pair.classRef,studentRef:input.studentRef};
  }
  function matchesLesson7Source(record,input){
    return record?.assignmentId===input.assignmentId&&record.contentVersion===input.contentVersion;
  }
  function lesson7Offer(s){
    if(!(lesson7HomeworkImport||lesson7CanOpen)||!isLesson6Outline(s)||!lessons.lesson7||
      lessons.lesson6.topic!==lessons.lesson7.topic||!(lessons.lesson7.classes||[]).includes(s.classRef))return {};
    if(!lesson7HomeworkImport)return {lesson7Transfer:{eligible:false,version:s.version,suspended:true}};
    return {lesson7Transfer:{eligible:lesson6ReadyForLesson7(s),version:s.version}};
  }
  async function lesson7Context(input,assignmentLesson='lesson6'){
    if(!object(input)||!/^IC[0-9]+$/.test(input.classRef||'')||!id(input.studentRef)||
      !homeworkAssignment(input.assignmentId,assignmentLesson)||!Number.isSafeInteger(input.contentVersion)||input.contentVersion<1)
      fail('WRITING_ENTRY_REQUIRED',403);
    for(const activity of assignmentLesson==='lesson7'?['lesson7']:['lesson6','lesson7']){
      const room=(await api.roster(activity)).find(row=>row.classRef===input.classRef);
      if(!room?.students.some(student=>student.studentRef===input.studentRef))fail('STUDENT_OUT_OF_SCOPE',403);
    }
    return {activity:'lesson7',classRef:input.classRef,studentRef:input.studentRef};
  }
  function assertLesson7Assignment(session,assignmentId){
    // Lesson 6 owns the imported ideas; the Lesson 7 assignment may reopen that
    // exact learner/class session only when its authority class is the same.
    const sourceAssignment=assignmentId.replace('writing-lesson7-','writing-lesson6-');
    const mapped=session.lesson7HandoutSource;
    if(session.lesson7IdeaSource&&session.lesson7IdeaSource.assignmentId!==sourceAssignment&&
      !(mapped&&matchesLesson7Source(session.lesson7IdeaSource,mapped)))fail('WRITING_ENTRY_MISMATCH',403);
  }
  function projectGuidedWritingOutline(s,activity,classRef,studentRef){
    if(!s)fail('SESSION_NOT_FOUND',404);
    if(s.activity!==activity||s.classRef!==classRef||s.studentRef!==studentRef||s.body!==2||
      s.outlineOnly||s.handoutMode||(s.workflowMode||GUIDED)!==GUIDED)fail('WRITING_ENTRY_MISMATCH',409);
    const steps=Object.fromEntries(ORDER.map(key=>[key,{status:s.steps[key]?.status,approval:s.steps[key]?.approval}]));
    return {activity:s.activity,classRef,studentRef,ref:s.ref,version:s.version,
      ...(s.writingEntry?{writingEntry:s.writingEntry}:{}),questionHash:createHash('sha256').update(lessonFor(activity).topic).digest('hex'),body:2,workflowMode:GUIDED,
      approved:ORDER.every(key=>steps[key].status==='passed'&&FIELDS[key].every(field=>string(s.responses[field]))),
      responses:Object.fromEntries(Object.values(FIELDS).flat().map(field=>[field,s.responses[field]])),steps,vocabulary:s.vocabulary};
  }
  function lesson5Offer(s,token){
    if(!token.startsWith('writing4-')||!canOfferLesson5(s))return {};
    return {lesson5IdeaTicket:signed(`lesson5-ideas.${s.ref}.${s.version}.${clock()+120000}`)};
  }
  async function readIdeaSource(input){
    if(input.activity!=='lesson5'||typeof input.lesson5IdeaTicket!=='string'||input.lesson5IdeaTicket.length>200)fail('LESSON5_HOMEWORK_AUTH_REQUIRED',403);
    const [purpose,ref,version,expiry,sig,...extra]=input.lesson5IdeaTicket.split('.');
    if(extra.length||purpose!=='lesson5-ideas'||!uuid.test(ref||'')||!/^\d+$/.test(version||'')||!/^\d+$/.test(expiry||'')||Number(expiry)<=clock()||
       !signatureMatches(`${purpose}.${ref}.${version}.${expiry}`,sig))fail('LESSON5_HOMEWORK_AUTH_REQUIRED',403);
    const source=await store.read(ref);
    if(!source||!verifiedOutline(source)||source.classRef!==input.classRef||source.studentRef!==input.studentRef)
      fail('LESSON5_HOMEWORK_AUTH_REQUIRED',403);
    if(source.version!==Number(version))fail('LESSON5_HOMEWORK_CHANGED',409);
    return source;
  }
  const edit = async (ref, token, change, saveRequestId, practiceAccess=false) => {
    const owner=authorize(ref,token);
    // Saving, revising and Check all persist learner work. Reading expiry
    // and the separate practice channel must keep their existing behavior.
    const verifySave=practiceAccess?null:await lesson9SaveCheck(owner,ref,id=>store.read(id),api.roster,fail,lesson9Snapshot);
    const result = await store.edit(ref, s=>{
      forWriting(s,owner);
      verifySave?.(s);
      if(s.lesson5IdeaSource)authorizeHomework(ref,token);
      if(s.lesson7IdeaSource)authorizeLesson7(ref,token);
      if(s.fashionIdeaSource)authorizeFashion(ref,token);
      if(usesShare(s)&&!practiceAccess&&
        (!shareEnabled(lessonFor(s.activity))||s.practice?.status!=='accepted'||s.practice.policy!==lessonFor(s.activity).sharePolicy))
        fail('PRACTICE_NOT_ACCEPTED',422);
      return change(s);
    }, saveRequestId);
    if (!result) fail('SESSION_NOT_FOUND',404);
    return result;
  };
  function makeJob(s,kind,section,ideaIndex,selectedBody) {
    const lesson=lessonFor(s.activity),guided=q51Guided(s),promptVersion=lesson.promptVersion+(guided?Q51_GUIDED_SUFFIX:'');
    const pair=isPractice01Ideas(s)&&section===Q51_PAIR;
    const bodyIndex=pair||isPrepared(s)&&section==='outline'?0:isMulti(s)?bodyIndexOf(section)||selectedBody:null;
    if(isMulti(s)&&!(pair||isPrepared(s)&&section==='outline'?[0]:[1,2]).includes(bodyIndex))fail('BODY_IDENTITY_MISSING');
    const snapshot = {activity:s.activity,workflowMode:s.workflowMode||GUIDED,body:bodyIndex??s.body??2,...(isBodyOutline(s)?{outlineOnly:true}:{}),...(isMulti(s)?{bodyIndex,handoutMode:s.handoutMode,...(isPrepared(s)?{preparationMode:s.preparationMode,...preparationContext(s)}:{})}:{}),topic:lesson.topic,responses:structuredClone(s.responses),history:section?s.steps[section].history.map(h=>({feedback:h.feedback,status:h.status,snapshot:h.snapshot})):[],ideaIndex};
    const policy=ideaPolicy(s);
    if(policy)snapshot.ideaPolicy=policy;
    if(kind==='vocab'&&depthApproved(s,bodyIndex)){
      snapshot.oneIdea=true;
      for(const field of chainFields(bodyIndex,2))delete snapshot.responses[field];
    }
    if(s.practice01IdeaSource&&policy?.depth.length){
      snapshot.chosenStance=s.practice01IdeaSource.stance;
      snapshot.chosenMessage=s.practice01IdeaSource.messages?.[bodyIndex-1];
      if(s.supplementalIdeas?.[bodyIndex]&&localKey(section)==='si2')
        snapshot.supplement=[1,2].map(i=>s.responses[bodyKey(3-bodyIndex,'idea'+i)]).filter(string);
    }
    if(guided)snapshot.q51GuidedFeedback=true;
    if(s.activity===LIVING_OUTLINE)snapshot.chosenStance=s.practice01IdeaSource?.stance;
    if(isPractice01Ideas(s)) {
      snapshot.q51Check=pair?'pair-v2':'body-v2';
      if(pair)snapshot.directions=[s.steps.body1_topic.direction,s.steps.body2_topic.direction];
    }
    const job = {productId:PRODUCT,sessionRef:s.ref,jobRef:randomUUID(),kind,section,ideaIndex,workflowMode:s.workflowMode||GUIDED,snapshotHash:hash(snapshot),snapshot,promptVersion,status:'queued',tries:0,createdAt:clock(),deadlineAt:clock()+maxJobMs,leaseUntil:0,leaseToken:null,attempts:[]};
    if(isBodyOutline(s))job.outlineOnly=true;
    if(bodyIndex!==null&&bodyIndex!==undefined)job.bodyIndex=bodyIndex;if(isPrepared(s)){job.preparationMode=s.preparationMode;job.preparationKind=preparationContext(s).preparationKind;}
    job.operationKey = `${PRODUCT}:${job.jobRef}:${job.promptVersion}`;
    job.inputHash=relevant(job,s.responses);
    // Ghim nguyên prompt vào job trước ACK; retry/redeploy giữ cùng payload và operationKey.
    if(renderJob)job.prompt=renderJob({...envelope(job),snapshot});
    s.jobs.push(job);
    return job;
  }
  function supersede(s,j,reason){
    if(!['queued','leased'].includes(j.status))return;
    j.status='superseded';j.error=null;j.supersededReason=reason;j.supersededAt=clock();
    if(j.kind==='grade'&&s.steps[j.section].status==='pending'){s.steps[j.section].status='revision';s.steps[j.section].error=null;}
  }
  function currentLesson6Rule(s){
    if(!isLesson6Outline(s)||!ideaPolicy(s))return;
    s.ideaRuleVersion=1;
    if(needsSecondIdea(s)&&passed(s,'body2_topic'))invalidateIdeaCheck(s,'body2_topic','second_idea_required');
  }
  function validateIdeas(s,section){
    const policy=ideaPolicy(s);
    if(!policy)return;
    const key=localKey(section);
    if(!['outline','topic','si2'].includes(key))return;
    for(const n of section==='outline'?[1,2]:[bodyIndexOf(section)]){
      const prefix=n?'body'+n+'_':'';
      const first=s.responses[prefix+'idea1'],second=s.responses[prefix+'idea2'];
      const optional=n&&policy.minimum[n-1]===1&&key!=='si2';
      if(emptyIdea(first)||(!optional||second?.trim())&&emptyIdea(second))fail('EMPTY_RESPONSE');
      if(sameIdea(first,second))fail('IDEAS_REPEATED',422);
      if(key==='si2'&&s.supplementalIdeas?.[n]&&s.practice01IdeaSource&&
        [1,2].some(i=>sameIdea(second,s.responses[bodyKey(3-n,'idea'+i)])))fail('IDEAS_REPEATED',422);
    }
  }
  function invalidateIdeaCheck(session, section, reason) {
    for(const job of session.jobs)if(job.section===section)supersede(session,job,reason);
    const step=session.steps[section];
    step.status=step.history.length?'revision':'draft';step.error=null;
    delete step.approval;delete step.direction;delete step.fashionStance;
  }
  function resetDepth(s,b,reason) {
    const key=bodyKey(b,'depth');
    if(s.steps[key]){
      invalidateIdeaCheck(s,key,reason);
      s.steps[key].status='draft';
    }
    for(const job of s.jobs)if(job.kind==='vocab'&&job.bodyIndex===b)supersede(s,job,reason);
    delete s.vocabulary[vocabularyKey(s,0,b)];
  }
  function resetPractice01Pair(s) {
    for(const job of s.jobs)if(job.section===Q51_PAIR)supersede(s,job,'pair_changed');
    s.steps[Q51_PAIR]={status:'draft',history:s.steps[Q51_PAIR]?.history||[],error:null};
  }
  function queuePractice01Pair(s) {
    if(s.steps[Q51_PAIR]?.status!=='draft'||practice01StanceRelation(s)!=='passed')return;
    makeJob(s,'grade',Q51_PAIR,0);
    s.steps[Q51_PAIR].status='pending';
  }
  function vocabulary(s,n,delay=0,b){
    if(!vocabEligible(s,n,b))return;
    const vk=vocabularyKey(s,n,b),latest=s.jobs.find(j=>j.jobRef===s.vocabulary[vk]?.jobRef);
    const current=ideaPolicy(s)?.depth.length?relevant({snapshot:{ideaPolicy:ideaPolicy(s),oneIdea:depthApproved(s,b)},kind:'vocab',bodyIndex:b},s.responses):
      hash(Object.fromEntries(dependencies(null,n,s.workflowMode,b,s.preparationMode,preparationContext(s).preparationKind).map(k=>[k,s.responses[k]])));
    if(latest&&latest.inputHash===current&&['queued','leased','completed'].includes(latest.status))return;
    for(const j of s.jobs)if(j.kind==='vocab'&&j.ideaIndex===n&&(!isMulti(s)||j.bodyIndex===b))supersede(s,j,'content_changed');
    const v=makeJob(s,'vocab',null,n,b);
    // Một khoảng ngắn gộp các lần Edit liên tiếp trước khi phát AI.
    v.nextAttemptAt=clock()+delay;
    s.vocabulary[vk]={status:'queued',jobRef:v.jobRef};
  }
  function pass(s,section,source){
    const step=s.steps[section];step.status='passed';step.error=null;
    step.approval={source,at:new Date(clock()).toISOString()};
    const b=bodyIndexOf(section);
    if(depthSection(section))step.approval.basis=depthBasis(s,b);
    if(ideaPolicy(s)?.autoOpen&&b&&localKey(section)==='si1')s.bodyProgress[b].idea2Open=true;
    if(isWhole(s)){if(localKey(section)==='si2'||depthSection(section))vocabulary(s,0,0,b);}
    else if(section[0]==='x')vocabulary(s,Number(section.at(-1)));
  }
  function receipt(s,input,change){
    s.operations||={};const signature=hash(input);
    if(s.operations[input.requestId]){if(s.operations[input.requestId].hash!==signature)fail('REQUEST_ID_CONFLICT',409);return publicSession(s);}
    if(s.version!==input.baseVersion)fail('VERSION_CONFLICT',409);
    change();s.operations[input.requestId]={hash:signature,at:clock(),action:input.action==='useTwo'?'useTwo':input.action==='swapBodies'?'swapBodies':input.field?'edit':'attest',field:input.field??null,section:input.section??null};
    if(Object.keys(s.operations).length>200)delete s.operations[Object.keys(s.operations)[0]];
    return publicSession(s);
  }
  function resultValid(job,result) {
    if (!object(result)) return false;
    if(depthSection(job.section))return job.kind==='grade'&&
      ['passed','needs_revision'].includes(result.resultStatus)&&string(result.feedback)&&result.feedback.length<=700&&
      Object.keys(result).every(key=>['resultStatus','feedback'].includes(key));
    if(q51GuidedJob(job)){
      return ['passed','needs_revision'].includes(result.resultStatus)&&string(result.feedback)&&result.feedback.length<=700&&
        (!isPractice01Ideas(job.snapshot)||job.section===Q51_PAIR||(livingIdeas(job.snapshot)?
          (job.bodyIndex===1?result.direction==='reasons':result.direction===job.snapshot.responses.stance):
          validOutlineDirection(result.direction))||result.resultStatus==='needs_revision'&&result.direction==='unclear')&&
        validQ51GuidedFeedback(job,result);
    }
    if(job.section===Q51_PAIR&&isPractice01Ideas(job.snapshot)){
      return ['passed','needs_revision'].includes(result.resultStatus)&&string(result.feedback)&&
        result.feedback.trim().split(/\s+/).length<=160&&Object.keys(result).every(key=>['resultStatus','feedback'].includes(key));
    }
    if(job.kind==='grade'){
      const outline=isBodyOutline(job)&&!isTwoQuestionOutline({...job,activity:job.snapshot?.activity});
      const keys=outline?['resultStatus','feedback','direction']:['resultStatus','feedback'];
      const fashionEffects=isFashionIdeas(job.snapshot)&&job.bodyIndex===2;
      if(fashionEffects){
        keys.push('stance');
        if(!FASHION_STANCES.includes(result.stance)&&!(result.resultStatus==='needs_revision'&&result.stance==='unclear'))return false;
      }
      if(isLesson6Outline(job.snapshot)){
        keys.push('coverage');
        const evidence=result.coverage;
        if(!object(evidence)||Object.keys(evidence).length>4||result.resultStatus==='passed'&&!Object.keys(evidence).length||
          !Object.entries(evidence).every(([dimension,proof])=>{
            const fields=workflowFor(job.snapshot).fields[job.section];
            return Object.hasOwn(LESSON6_DIMENSIONS,dimension)&&object(proof)&&fields.includes(proof.field)&&
              string(proof.quote)&&proof.quote.length<=250&&job.snapshot.responses[proof.field]?.includes(proof.quote);
          }))return false;
      }
      // The rubric asks for concise feedback. Accept a bounded overrun on grade results.
      return ['passed','needs_revision'].includes(result.resultStatus)&&string(result.feedback)&&result.feedback.trim().split(/\s+/).length<=300&&Object.keys(result).every(k=>keys.includes(k))
        &&(!outline||validOutlineDirection(result.direction)||result.resultStatus==='needs_revision'&&result.direction==='unclear');
    }
    const keys=job.snapshot?.oneIdea?['A1','X1','B1']:job.ideaIndex===0?['A1','X1','B1','A2','X2','B2']:['A','X','B'];
    if(Object.keys(result).sort().join(',')!==[...keys].sort().join(','))return false;
    return keys.every(k=>Array.isArray(result[k]) && result[k].length===2 && result[k].every(v=>object(v) && Object.keys(v).sort().join(',')==='meaningVi,phrase' && string(v.phrase) && v.phrase.trim().split(/\s+/).length<=5 && string(v.meaningVi)));
  }
  function envelope(job) {
    return Object.fromEntries(['productId','sessionRef','jobRef','kind','section','ideaIndex','bodyIndex','snapshotHash','promptVersion','operationKey','leaseToken','attemptRef'].map(k=>[k,job[k]]));
  }
  function sameEnvelope(job,body) {return Object.entries(envelope(job)).every(([key,value])=>body[key]===value);}
  function terminalFailure(s,j,error){
    j.status='failed';j.error=error;
    if(j.kind==='grade'){s.steps[j.section].status='technical_error';s.steps[j.section].error=error;}
    else s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]={status:'failed',jobRef:j.jobRef,error};
  }
  function expire(s,now=clock()){
    for(const j of s.jobs){
      if(!['queued','leased'].includes(j.status))continue;
      if(now>=(j.deadlineAt??j.createdAt+maxJobMs)){terminalFailure(s,j,'JOB_WAIT_EXHAUSTED');continue;}
      if(j.status==='leased'&&j.leaseUntil<=now){
        if(j.tries>=3)terminalFailure(s,j,'TECHNICAL_RETRIES_EXHAUSTED');
        else {j.status='queued';j.error='ATTEMPT_TIMEOUT';j.nextAttemptAt=now+retryDelays[j.tries];}
      }
    }
  }
  function projectFashionWritingOutline(session,{activity,classRef,studentRef}){
    if(session.activity!==activity||session.classRef!==classRef||session.studentRef!==studentRef||
      !isWhole(session)||isMulti(session)||isBodyOutline(session)||session.body!==1)fail('WRITING_ENTRY_MISMATCH',409);
    const policy=workflowFor(session);
    const steps=Object.fromEntries(policy.order.map(key=>[key,{status:session.steps[key]?.status,approval:session.steps[key]?.approval}]));
    return {
      activity,classRef,studentRef,ref:session.ref,version:session.version,body:1,workflowMode:WHOLE,
      ...(session.writingEntry?{writingEntry:session.writingEntry}:{}),
      questionHash:createHash('sha256').update(FASHION_TOPIC).digest('hex'),
      approved:policy.order.every(key=>steps[key].status==='passed'&&policy.fields[key].every(field=>string(session.responses[field]))),
      responses:Object.fromEntries(Object.values(policy.fields).flat().map(field=>[field,session.responses[field]])),
      steps,vocabulary:session.vocabulary,...(session.fashionIdeaSource?{fashionIdeas:fashionContext(session.fashionIdeaSource)}:{}),
    };
  }
  function importClassroomGuidedIdeas(source,session,previous,requestId=randomUUID()) {
    const {activity}=session;
    const sourceField={lesson5:'lesson5IdeaSource',lesson7:'lesson7IdeaSource',lesson9:'fashionIdeaSource'}[activity];
    if(session[sourceField]||session.steps.topic?.status!=='draft'||session.steps.topic.history.length||
      session.jobs.some(job=>job.kind==='grade'&&job.section==='topic'))return;
    const fashion=activity==='lesson9';
    const information=activity==='lesson7'?lesson6Progress(source,lessonFor('lesson6').sharePolicy):null;
    const ready=activity==='lesson5'?verifiedOutline(source)&&lesson4BodyProgress(source,2).passed:
      fashion?fashionSourceComplete(source):information.completed&&information.bodies.every(body=>body.passed);
    if(!ready)return;
    const ideas=fashion?Object.fromEntries(['idea1','idea2'].map(field=>[field,source.responses[bodyKey(1,field)]])):sourceIdeas(source);
    const additions=Object.entries(ideas).filter(([field,value])=>string(value)&&canFillIdea(session,field,previous));
    if(!additions.length&&!fashion)return;
    Object.assign(session.responses,Object.fromEntries(additions));
    session[sourceField]={
      ...source.writingEntry,fields:additions.map(([field])=>field),sourceVersion:source.version,
      sourceSessionRef:source.ref,requestId,at:new Date(clock()).toISOString(),
      ...(activity==='lesson5'?{status:'checked'}:activity==='lesson7'?{stance:source.responses.stance}:{
        sourceRef:source.ref,targetAssignmentId:session.writingEntry.assignmentId,
        targetContentVersion:session.writingEntry.contentVersion,whyMessage:source.responses.body1_topicSentence,
        effects:{stance:source.practice.stance,message:source.responses.body2_topicSentence,
          ideas:[source.responses.body2_idea1,source.responses.body2_idea2].filter(string)},
      }),
    };
    session.version++;
  }

  function makeSession(input,lesson,writingEntry){
    const policy=workflowFor(lesson);
    return ref=>({ref,activity:input.activity,...(writingEntry?{writingEntry:{assignmentId:writingEntry.assignmentId,contentVersion:writingEntry.contentVersion}}:{}),...(isBodyOutline(lesson)?{outlineOnly:true}:{}),handoutMode:lesson.handoutMode,...(isPrepared(lesson)?{preparationMode:lesson.preparationMode,...preparationContext(lesson)}:{}),...(isMulti(lesson)?{bodyProgress:{1:{idea2Open:false},2:{idea2Open:false}}}:{}),workflowMode:lesson.workflowMode||GUIDED,workflowVersion:1,body:lesson.body,classRef:input.classRef,studentRef:input.studentRef,responses:Object.fromEntries([...Object.values(policy.fields).flat(),...(isBodyOutline(lesson)&&!isTwoQuestionOutline(lesson)?['stance']:[])].map(k=>[k,''])),version:0,idea2Open:false,steps:Object.fromEntries(policy.order.map(k=>[k,{status:'draft',history:[],error:null}])),jobs:[],vocabulary:{},saves:{}});
  }
  const opened=(current,writing=false)=>{
    const token=writing?signed('writing'+current.activity.slice(6)+'-'+current.ref+'.'+(clock()+sessionMs)):issue(current);
    return {session:publicSession(forWriting(current,token.split('.')[0])),token};
  };
  // The authenticated Writing bridge verifies Docs ownership before opening a session.
  function lesson3WritingTarget(input){
    const lesson=lessonFor('lesson3');
    if(!object(input)||Object.keys(input).length!==4||!uuid.test(input.studentRef||'')||
      !Number.isSafeInteger(input.contentVersion)||input.contentVersion<1||
      !isBodyOutline(lesson)||isTwoQuestionOutline(lesson))
      fail('WRITING_ENTRY_REQUIRED',403);
    const target={activity:'lesson3',classRef:input.classRef,studentRef:input.studentRef};
    const identity=[target.activity,target.classRef,target.studentRef];
    const legacy=input.classRef==='IC2376'&&input.assignmentId==='hw-k67-fast-food-intro-1370'&&lesson.classes?.includes(input.classRef);
    if(legacy)return {target,key:JSON.stringify(identity)};
    const classroom=typeof input.assignmentId==='string'&&/^hw-classroom-fast-food-intro-([1-9][0-9]{0,19})-([1-9][0-9]{0,19})$/.exec(input.assignmentId);
    if(!classroom||input.classRef!=='classroom-'+classroom[1])fail('WRITING_ENTRY_REQUIRED',403);
    const writingEntry={assignmentId:input.assignmentId,contentVersion:input.contentVersion};
    return {target,key:JSON.stringify([...identity,input.assignmentId,input.contentVersion]),writingEntry};
  }
  function assertLesson3WritingSession(session,{target,writingEntry}){
    if(session.activity!==target.activity||session.classRef!==target.classRef||session.studentRef!==target.studentRef||
      !isBodyOutline(session)||!Number.isSafeInteger(session.version)||
      (writingEntry&&(session.writingEntry?.assignmentId!==writingEntry.assignmentId||
        session.writingEntry?.contentVersion!==writingEntry.contentVersion)))fail('WRITING_ENTRY_MISMATCH',409);
  }
  const api = {
    authorizeSession(ref,token) {authorize(ref,token);},
    lesson(activity='lesson5'){return publicLesson(lessonFor(activity));},
    async roster(activity='lesson5',onlyClassRef) {const lesson=lessonFor(activity);return (await roster(activity,lesson.rosterScope,onlyClassRef)).filter(c=>!lesson.classes||lesson.classes.includes(c.classRef));},
    async readCourseApproval(input){
      const {activity,...member}=input;
      if(!practiceActivities.includes(activity)&&activity!=='lesson9')fail('WRITING_ENTRY_REQUIRED',403);
      const check=()=>checkPracticeMember(member,activity==='lesson9'?lesson9Snapshot:courseSnapshot,fail);
      check();
      const {classRef,studentRef}=member;
      const target={activity,classRef,studentRef};
      const session=await store.readIdentity(JSON.stringify([activity,classRef,studentRef]));
      check();
      if(!session)return {...target,approved:false};
      if(session.activity!==activity||session.studentRef!==studentRef||session.classRef!==classRef||session.writingEntry)
        fail('WRITING_ENTRY_MISMATCH',403);
      let approved;
      if(activity==='lesson3')approved=session.outlineOnly===true&&outlineRelation(session)==='passed';
      else if(activity==='lesson9')approved=projectFashionWritingOutline(session,target).approved;
      else if(['lesson5','lesson7'].includes(activity))approved=projectGuidedWritingOutline(session,activity,classRef,studentRef).approved;
      else{
        const policy=workflowFor(session);
        const handoff=activity==='lesson11'?policy:{...policy,fields:{...policy.fields,outline:requiredFields(session,'outline')}};
        approved=effectiveOutline(session,handoff).complete===true;
      }
      return {...target,approved};
    },
    openCoursePractice:coursePractice({read:courseSnapshot,lessonFor,store,makeSession,fail,project:session=>({
      session:publicSession(session),token:signed('writing-guided-'+session.ref+'.'+(clock()+sessionMs))
    })}),
    async publicRoster(activity){
      if(courseSnapshot&&practiceActivities.includes(activity)){
        const snapshot=courseSnapshot();
        if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
        return (await api.roster(activity)).filter(row=>!snapshot.refs.includes(row.classRef));
      }
      const rows=await api.roster(activity);
      return activity==='lesson9'&&legacyFashionClasses?rows.filter(row=>legacyFashionClasses.includes(row.classRef)):rows;
    },
    async open(input,token,{verifiedLesson5=false,lesson4Entry=null,verifiedClassroomIdeas=false,verifiedPractice01=false}={}) {
      if ([PRACTICE01_OUTLINE,LIVING_OUTLINE].includes(input?.activity) || [PRACTICE01_IDEAS,LIVING_IDEAS].includes(input?.activity)&&!verifiedPractice01)
        fail('WRITING_ENTRY_REQUIRED',403);
      if (!object(input) || !id(input.activity) || !id(input.classRef) || !id(input.studentRef)) fail('IDENTITY_INVALID');
      if (input.classRef.startsWith('classroom-')) {
        const {activity,classRef,studentRef,writingEntry}=input;
        if(!verifiedClassroomIdeas || Object.keys(input).length!==4 || !object(writingEntry) ||
          Object.keys(writingEntry).length!==2 || !classroomIdeasEntry({classRef,studentRef,...writingEntry},activity))
          fail('WRITING_ENTRY_REQUIRED',403);
        const lesson=lessonFor(activity);
        if(!usesShare(lesson))fail('WRITING_ENTRY_MISMATCH',409);
        const key=JSON.stringify([activity,classRef,studentRef,writingEntry.assignmentId,writingEntry.contentVersion]);
        const session=await store.open(key,makeSession({activity,classRef,studentRef},lesson,writingEntry));
        if(session.activity!==activity||session.classRef!==classRef||session.studentRef!==studentRef||
          session.writingEntry?.assignmentId!==writingEntry.assignmentId||session.writingEntry.contentVersion!==writingEntry.contentVersion)
          fail('WRITING_ENTRY_MISMATCH',409);
        return opened(session);
      }
      if(courseSnapshot&&!verifiedLesson5&&!verifiedClassroomIdeas&&practiceActivities.includes(input.activity)){
        const snapshot=courseSnapshot();
        if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
        if(snapshot.refs.includes(input.classRef))fail('WRITING_ENTRY_REQUIRED',403);
      }
      if(input.activity==='lesson9'&&legacyFashionClasses&&!legacyFashionClasses.includes(input.classRef))
        fail('LESSON9_HOMEWORK_AUTH_REQUIRED',403);
      const rows=await api.roster(input.activity);
      if (!rows.some(c=>c.classRef===input.classRef && c.students.some(s=>s.studentRef===input.studentRef))) fail('STUDENT_OUT_OF_SCOPE',403);
      const lesson=lessonFor(input.activity);
      const writingEntry=usesShare(lesson)?input.writingEntry:undefined;
      if(usesShare(lesson)&&(!object(writingEntry)||!homeworkAssignment(writingEntry.assignmentId,input.activity)||
        !Number.isSafeInteger(writingEntry.contentVersion)||writingEntry.contentVersion<1))fail('WRITING_ENTRY_REQUIRED',403);
      const key=JSON.stringify([input.activity,input.classRef,input.studentRef,...(writingEntry?[writingEntry.assignmentId,writingEntry.contentVersion]:[])]);
      if(verifiedLesson5&&input.activity!=='lesson5')fail('WRITING_ENTRY_REQUIRED',403);
      let source=input.lesson5IdeaTicket===undefined?null:await readIdeaSource(input);
      if(verifiedLesson5&&lesson4Entry!==null){
        const {assignmentId,contentVersion}=lesson4Entry;
        if(!/^hw-k67-writing-lesson4-[1-9]\d{0,17}$/.test(assignmentId||'')||
          !Number.isSafeInteger(contentVersion)||contentVersion<1)fail('WRITING_ENTRY_REQUIRED',403);
        const candidate=await store.readIdentity(JSON.stringify(['lesson4',input.classRef,input.studentRef,assignmentId,contentVersion]));
        if(candidate){
          if(candidate.activity!=='lesson4'||candidate.classRef!==input.classRef||candidate.studentRef!==input.studentRef||
            candidate.writingEntry?.assignmentId!==assignmentId||candidate.writingEntry?.contentVersion!==contentVersion)
            fail('WRITING_ENTRY_MISMATCH',409);
          if(verifiedOutline(candidate))source=candidate;
        }
      }
      const s=await store.open(key,makeSession(input,lesson,writingEntry));
      if(source)return store.edit(s.ref,async(current,readPrevious)=>{
        // Apply once, before the first Topic Check. Never alter a submitted outline or later progress.
        if(lesson5HomeworkImport&&!current.lesson5IdeaSource&&current.steps.topic?.status==='draft'&&
           !current.jobs.some(job=>job.kind==='grade'&&job.section==='topic')){
          const previous=await readPrevious();
          const additions=Object.entries(sourceIdeas(source)).filter(([field])=>canFillIdea(current,field,previous));
          if(additions.length){
            Object.assign(current.responses,Object.fromEntries(additions));
            current.version++;
            current.lesson5IdeaSource={fields:additions.map(([field])=>field),sourceVersion:source.version,
              sourceSessionRef:source.ref,assignmentId:source.writingEntry.assignmentId,contentVersion:source.writingEntry.contentVersion,
              status:lesson4BodyProgress(source,2).passed?'checked':'draft',at:new Date(clock()).toISOString()};
          }
        }
        return opened(current,verifiedLesson5);
      });
      if(s.lesson5IdeaSource&&!verifiedLesson5)authorizeHomework(s.ref,token);
      if(s.lesson7IdeaSource)fail('LESSON7_HOMEWORK_AUTH_REQUIRED',403);
      if(s.fashionIdeaSource)fail('LESSON9_HOMEWORK_AUTH_REQUIRED',403);
      return opened(s,verifiedLesson5);
    },
    async openPractice01Ideas(input){
      const {ideas,outline,classRef,studentRef,writingEntry,identity}=practice01Binding(input);
      const result=await api.open({activity:ideas,classRef,studentRef,writingEntry},undefined,{verifiedPractice01:true});
      if(ideas===LIVING_IDEAS&&result.session.completed){
        const source=result.session;
        const [target]=await store.readIdentities([JSON.stringify([outline,...identity,source.version])]);
        const seed=target?.practice01IdeaSource;
        result.session.outlineAvailable=target?.activity===outline&&seed?.ref===source.ref&&seed.version===source.version;
      }
      return result;
    },
    // Operator CLI only. Recover the last accepted result from the immutable grading receipt.
    async recoverPractice01PeerApproval({ref,assignmentId,classRef,version,jobRef,dryRun=true}){
      const section='body2_topic';
      const denied=()=>fail('Q51_RECOVERY_EVIDENCE_CHANGED',409);
      if(!uuid.test(ref)||!uuid.test(jobRef)||!homeworkAssignment(assignmentId,PRACTICE01_IDEAS)||
        !/^IC[0-9]+$/.test(classRef)||!Number.isSafeInteger(version))denied();
      const {detail}=await store.audit.read(ref,{jobRef,limit:1});
      const attempts=(detail?.attempts??[]).filter(attempt=>attempt.status==='completed'&&attempt.response_text&&attempt.finished_at);
      if(detail?.input?.section!==section||attempts.length!==1)denied();
      const attempt=attempts[0];
      const result=parseAiResult(attempt.response_text,detail.input.operation_key);
      if(result.resultStatus!=='passed'||!validOutlineDirection(result.direction))denied();
      const check=session=>{
        if(!isPractice01Ideas(session??{})||session.writingEntry?.assignmentId!==assignmentId||
          session.classRef!==classRef||session.version!==version||session.practice?.status!=='accepted')denied();
        const step=session.steps[section];
        if(step.status==='passed'&&session.q51ApprovalRecovery?.jobRef===jobRef)return 'already_recovered';
        const source=session.jobs.find(job=>job.jobRef===jobRef);
        const last=step.history.at(-1);
        const fields=workflowFor(session).fields[section];
        const snapshot=detail.input.snapshot;
        if(step.status!=='revision'||last?.jobRef!==jobRef||last.status!=='passed'||source?.status!=='completed'||
          source.resultHash!==hash(result)||source.snapshotHash!==detail.input.snapshot_hash||
          session.steps.body1_topic.status!=='passed'||snapshot.responses.stance!==session.responses.stance||
          !Number.isSafeInteger(session.practice.finishedAt)||session.practice.finishedAt>Date.parse(detail.input.created_at)||
          fields.some(key=>snapshot.responses[key]!==session.responses[key]||last.snapshot[key]!==session.responses[key]))denied();
        return 'eligible';
      };
      const status=check(await store.read(ref));
      if(dryRun||status==='already_recovered')return {status,dryRun};
      return store.edit(ref,session=>{
        const current=check(session);
        if(current!=='eligible')return {status:current,dryRun:false};
        const step=session.steps[section];
        step.status='passed';step.error=null;step.direction=result.direction;
        step.approval={source:'ai',at:new Date(attempt.finished_at).toISOString()};
        session.q51ApprovalRecovery={jobRef,section,version,reason:'legacy_peer_invalidation',restoredAt:clock()};
        resetPractice01Pair(session);
        queuePractice01Pair(session);
        return {status:'recovered',dryRun:false,comparison:session.steps[Q51_PAIR].status};
      });
    },
    async transferPractice01Ideas(input){
      const {ideas,outline,classRef,studentRef,writingEntry,identity}=practice01Binding(input);
      if (!uuid.test(input.ideasRef||'') || !Number.isSafeInteger(input.ideasVersion))
        fail('WRITING_ENTRY_REQUIRED',403);
      const activity=outline, lesson=lessonFor(activity);
      const sourceIdentity=JSON.stringify([ideas,...identity]);
      const targetIdentity=JSON.stringify([activity,...identity,input.ideasVersion]);
      return store.transferOutline(sourceIdentity,targetIdentity,makeSession({activity,classRef,studentRef},lesson,writingEntry),
        source=>{
          if (!source || source.ref!==input.ideasRef || source.version!==input.ideasVersion ||
              !isPractice01Ideas(source) || source.activity!==ideas || outlineRelation(source)!=='passed')
            fail('PRACTICE01_IDEAS_CHANGED',409);
        },(source,target)=>{
          if (!target.practice01IdeaSource) {
            if (target.version!==0) fail('WRITING_ENTRY_MISMATCH',409);
            const fields=[1,2].flatMap(body=>[1,2].map(idea=>bodyKey(body,'idea'+idea)));
            for (const field of fields) target.responses[field]=source.responses[field];
            target.practice01IdeaSource={
              ref:source.ref,version:source.version,shareFingerprint:source.practice.fingerprint,
              stance:source.responses.stance,
              messages:[1,2].map(body=>source.responses[bodyKey(body,'topicSentence')]),
            };
            target.version++;
          }
          return opened(target);
        });
    },
    async practice01OutlineSnapshot(input){
      const {identity,ideas,outline}=practice01Binding(input);
      if (!uuid.test(input.ideasRef||'') || !uuid.test(input.outlineRef||'') ||
          !Number.isSafeInteger(input.ideasVersion) || !Number.isSafeInteger(input.outlineVersion))
        fail('WRITING_ENTRY_REQUIRED',403);
      const [source,target]=await store.readIdentities([
        JSON.stringify([ideas,...identity]),
        JSON.stringify([outline,...identity,input.ideasVersion]),
      ]);
      const seed=target?.practice01IdeaSource;
      const checked=target&&effectiveOutline(target,workflowFor(target));
      if (!source||!target||source.activity!==ideas||target.activity!==outline||source.ref!==input.ideasRef||source.version!==input.ideasVersion||
          outlineRelation(source)!=='passed'||seed?.ref!==source.ref||seed.version!==source.version||
          seed.shareFingerprint!==source.practice.fingerprint||target.ref!==input.outlineRef||
          target.version!==input.outlineVersion||!checked.complete||
          ![1,2].every(body=>target.vocabulary['body'+body]?.status==='ready'))
        fail('PRACTICE01_OUTLINE_CHANGED',409);
      const snapshot={
        ref:target.ref,version:target.version,source:seed,
        question:lessonFor(outline).topic,
        responses:checked.one.length?checked.responses:target.responses,vocabulary:target.vocabulary,
        ...(checked.one.length?{oneIdeaBodies:checked.one,ideaRuleVersion:1,
          depthApprovals:Object.fromEntries(checked.one.map(n=>[n,target.steps[bodyKey(n,'depth')].approval]))}:{}),
      };
      return {...snapshot, fingerprint:hash(snapshot)};
    },
    async openClassroomGuidedWriting(input){
      const target=classroomGuidedEntry(input);
      const {activity,classRef,studentRef,writingEntry,key}=target;
      const lesson=lessonFor(activity);
      const fashion=activity==='lesson9';
      if (activity === 'lesson11' || activity === 'lesson13' || activity === 'lesson15') {
        if (!isMulti(lesson) || !isWhole(lesson) || !isPrepared(lesson) || isBodyOutline(lesson) || input.source != null)
          fail('WRITING_ENTRY_MISMATCH',409);
        if(['lesson13','lesson15'].includes(activity)&&input.sourceClass){
          const from=input.sourceClass;
          if(!/^IC[0-9]+$/.test(from))fail('WRITING_ENTRY_MISMATCH',409);
          const existing=await store.readIdentity(key);
          if(existing){
            assertClassroomGuidedSession(existing,target);
            return opened(existing);
          }
          const sourceKey=JSON.stringify([activity,from,studentRef]);
          // Only the authenticated Homework bridge supplies the mapped class and verified student.
          const source=await store.readIdentity(sourceKey);
          if(source){
            const validate=s=>{
              if(!s||s.writingEntry||s.activity!==activity||s.classRef!==from||s.studentRef!==studentRef||
                s.ref!==source.ref||s.version!==source.version||s.workflowMode!==lesson.workflowMode||
                s.preparationMode!==lesson.preparationMode||s.handoutMode!==lesson.handoutMode||
                s.jobs.some(j=>['queued','leased'].includes(j.status)))fail('WRITING_SOURCE_CHANGED',409);
            };
            const imported=await store.transferOutline(sourceKey,key,makeSession(target,lesson,writingEntry),validate,(src,dest)=>{
              assertClassroomGuidedSession(dest,target);
              if(dest.version||dest.importedOutline||Object.values(dest.responses).some(Boolean))return dest;
              for(const field of ['responses','steps','bodyProgress','vocabulary']){
                if(src[field])dest[field]=structuredClone(src[field]);
              }
              dest.importedOutline={ref:src.ref,version:src.version,classRef:from};
              dest.version++;
              return dest;
            });
            return opened(imported);
          }
        }
        const session=await store.open(key,makeSession(target,lesson,writingEntry));
        assertClassroomGuidedSession(session,target);
        return opened(session);
      }
      if(isMulti(lesson)||isBodyOutline(lesson)||(lesson.body??2)!==(fashion?1:2)||
        (fashion?!isWhole(lesson):(lesson.workflowMode||GUIDED)!==GUIDED))fail('WRITING_ENTRY_MISMATCH',409);
      const initial=makeSession(target,lesson,writingEntry);
      const sourceActivity=classroomGuidedSource[activity];
      const permitted=activity==='lesson5'?lesson5HomeworkImport:activity==='lesson7'?lesson7HomeworkImport:fashionHomeworkImport;
      if(input.source!==undefined&&input.source!==null){
        if(!object(input.source))fail('WRITING_ENTRY_REQUIRED',403);
        const {assignmentId,contentVersion,classRef:legacyClassRef}=input.source;
        const size=Object.keys(input.source).length;
        const privateSource=size===2&&classroomIdeasEntry({classRef,studentRef,assignmentId,contentVersion},sourceActivity);
        const mappedLegacySource=size===3&&typeof legacyClassRef==='string'&&/^IC[0-9]+$/.test(legacyClassRef)&&
          homeworkAssignment(assignmentId,sourceActivity)&&Number.isSafeInteger(contentVersion)&&contentVersion>0;
        if(!privateSource&&!mappedLegacySource)fail('WRITING_ENTRY_REQUIRED',403);
        const sourceClassRef=privateSource?classRef:legacyClassRef;
        const sourceKey=JSON.stringify([sourceActivity,sourceClassRef,studentRef,assignmentId,contentVersion]);
        if(permitted&&await store.readIdentity(sourceKey)){
          return store.transferOutline(sourceKey,key,initial,source=>{
            if(!source||source.activity!==sourceActivity||source.classRef!==sourceClassRef||source.studentRef!==studentRef||
              source.writingEntry?.assignmentId!==assignmentId||source.writingEntry.contentVersion!==contentVersion)
              fail('WRITING_ENTRY_MISMATCH',409);
          },(source,session,previous)=>{
            assertClassroomGuidedSession(session,target);
            importClassroomGuidedIdeas(source,session,previous);
            return opened(session);
          });
        }
      }
      const session=await store.open(key,initial);
      assertClassroomGuidedSession(session,target);
      return opened(session);
    },
    async readClassroomGuidedWritingOutline(input){
      const target=classroomGuidedEntry(input);
      const session=await store.readIdentity(target.key);
      if(!session)fail('SESSION_NOT_FOUND',404);
      assertClassroomGuidedSession(session,target);
      if (target.activity === 'lesson11' || target.activity === 'lesson13' || target.activity === 'lesson15') {
        const lesson = lessonFor(target.activity);
        const policy = workflowFor(session);
        // Match Check: only partial agreement requires a position limit.
        const handoff = ['lesson13','lesson15'].includes(target.activity)
          ? {...policy,fields:{...policy.fields,outline:requiredFields(session,'outline')}}
          : policy;
        const {one,sections,responses,complete}=effectiveOutline(session,handoff);
        const steps = Object.fromEntries(sections.map(section => {
          const step = session.steps[section];
          return [section, {status:step?.status, approval:{source:step?.approval?.source??null}}];
        }));
        return {
          ref:session.ref, activity:session.activity, classRef:session.classRef, studentRef:session.studentRef,
          writingEntry:session.writingEntry, version:session.version, workflowMode:session.workflowMode,
          handoutMode:session.handoutMode, preparationMode:session.preparationMode, bodies:{1:{},2:{}},
          questionHash:createHash('sha256').update(lesson.topic.normalize('NFC').replace(/\s+/gu,' ').trim()).digest('hex'),
          approved:complete,oneIdeaBodies:one,responses,
          steps, vocabulary:session.vocabulary,
        };
      }
      return target.activity==='lesson9'?projectFashionWritingOutline(session,target):
        projectGuidedWritingOutline(session,target.activity,target.classRef,target.studentRef);
    },
    async openLesson3Writing(input){
      const context=lesson3WritingTarget(input);
      const {target,key,writingEntry}=context;
      const initial=makeSession(target,lessonFor(target.activity),writingEntry);
      const session=await store.open(key,ref=>writingEntry?{...initial(ref),brainstorm:newBrainstorm()}:initial(ref));
      assertLesson3WritingSession(session,context);
      return opened(session,true);
    },
    // Internal only. Homework verifies the active student, source revision and pairing.
    async brainstorm(input,command){
      const context=lesson3WritingTarget(input);
      if(!context.writingEntry||typeof input.studentRef!=='string')fail('WRITING_ENTRY_REQUIRED',403);
      const current=await store.readIdentity(context.key);
      if(!current)fail('SESSION_NOT_FOUND',404);
      assertLesson3WritingSession(current,context);
      const answer=await store.edit(current.ref,s=>{
        assertLesson3WritingSession(s,context);
        if(s.ref!==current.ref||!s.brainstorm)fail('WRITING_ENTRY_MISMATCH',409);
        return applyBrainstorm(s,command,{id,hash,invalidateIdeaCheck,fail});
      });
      if(!answer)fail('SESSION_NOT_FOUND',404);
      return answer;
    },
    async readLesson3WritingOutline(input){
      const context=lesson3WritingTarget(input);
      const {activity,classRef,studentRef}=context.target;
      const session=await store.readIdentity(context.key);
      if(!session)fail('SESSION_NOT_FOUND',404);
      assertLesson3WritingSession(session,context);
      const fields=['stance',...Object.values(workflowFor(session).fields).flat()];
      const responses=Object.fromEntries(fields.map(field=>{
        const value=session.responses?.[field];
        if(typeof value!=='string'||value.length>16000)fail('WRITING_ENTRY_MISMATCH',409);
        return [field,value];
      }));
      const steps=Object.fromEntries([1,2].map(body=>{
        const key='body'+body+'_topic';
        return [key,{status:session.steps?.[key]?.status==='passed'?'passed':'draft'}];
      }));
      return {activity,classRef,studentRef,version:session.version,...(context.writingEntry?{ref:session.ref}:{}),
        questionHash:createHash('sha256').update(lessonFor(activity).topic).digest('hex'),
        ...(session.brainstorm?.confirmed===true?{confirmed:true}:{}),
        outlineOnly:true,approved:outlineRelation(session)==='passed',workflowMode:session.workflowMode,handoutMode:session.handoutMode,responses,steps};
    },
    async offerClassroomLesson5(input){
      if(!lesson5HomeworkImport||!lesson5Snapshot||!lessons.lesson5)return false;
      let target;
      try{target=await lesson5ClassroomTarget(input);}
      catch(error){if(error.message==='STUDENT_OUT_OF_SCOPE')return false;throw error;}
      const source=await store.readIdentity(lesson4ClassroomKey(input));
      if(!matchesLesson4Classroom(source,input)||!readyForLesson5(source))return false;
      const destination=await store.readIdentity(lesson5HandoutKey(target));
      return [destination?.lesson5HandoutSource,destination?.lesson5IdeaSource].every(
        imported=>!imported||matchesLesson5Import(imported,input));
    },
    async openClassroomLesson5(input){
      if(!lesson5HomeworkImport||!lesson5Snapshot||!lessons.lesson5)fail('LESSON5_TRANSFER_UNAVAILABLE',404);
      const target=await lesson5ClassroomTarget(input);
      const session=await store.readIdentity(lesson5HandoutKey(target));
      projectGuidedWritingOutline(session,'lesson5',target.classRef,target.studentRef);
      if(!session.lesson5HandoutSource||!matchesLesson5Import(session.lesson5HandoutSource,input))
        fail('WRITING_ENTRY_MISMATCH',403);
      return {session:publicSession(session),token:signed('writing-guided-'+session.ref+'.'+(clock()+sessionMs))};
    },
    async transferClassroomLesson5(input){
      if(!lesson5HomeworkImport||!lesson5Snapshot||!lessons.lesson5)fail('LESSON5_TRANSFER_UNAVAILABLE',404);
      const target=await lesson5ClassroomTarget(input);
      const {sourceRef,sourceVersion,requestId}=input;
      if(!uuid.test(sourceRef||'')||!uuid.test(requestId||'')||!Number.isSafeInteger(sourceVersion)||sourceVersion<0)
        fail('LESSON5_TRANSFER_INVALID',422);
      return store.transferOutline(lesson4ClassroomKey(input),lesson5HandoutKey(target),makeSession(target,lessonFor('lesson5')),source=>{
        if(!matchesLesson4Classroom(source,input)||source.ref!==sourceRef)fail('WRITING_ENTRY_MISMATCH',403);
        if(source.version!==sourceVersion||source.jobs.some(job=>['queued','leased'].includes(job.status)))
          fail('LESSON5_SOURCE_CHANGED',409);
        if(!readyForLesson5(source))fail('LESSON5_SOURCE_INCOMPLETE',409);
      },(source,session,previous)=>{
        projectGuidedWritingOutline(session,'lesson5',target.classRef,target.studentRef);
        if([session.lesson5HandoutSource,session.lesson5IdeaSource].some(
          imported=>imported&&!matchesLesson5Import(imported,input)))fail('WRITING_ENTRY_MISMATCH',403);
        if(!session.lesson5HandoutSource){
          importClassroomGuidedIdeas(source,session,previous,requestId);
          session.lesson5HandoutSource={...source.writingEntry,sourceSessionRef:sourceRef,sourceVersion,requestId};
        }
        return {targetVersion:session.version};
      });
    },
    async offerClassroomLesson7(input){
      if(!lesson7HomeworkImport||!lesson5Snapshot||!lessons.lesson7)return {eligible:false};
      let target;
      try{target=await classroomLesson7Target(input);}
      catch(error){if(error.message==='STUDENT_OUT_OF_SCOPE')return {eligible:false};throw error;}
      const source=await store.readIdentity(lesson6Key(input));
      if(!lesson6Matches(source,input)||!lesson6ReadyForLesson7(source))return {eligible:false};
      const current=await store.readIdentity(lesson7Key(target));
      const eligible=[current?.lesson7HandoutSource,current?.lesson7IdeaSource].every(
        recorded=>!recorded||matchesLesson7Source(recorded,input));
      return {eligible,version:source.version};
    },
    async openHomeworkLesson7(input){
      if(object(input)&&classroomIdeasEntry(input,'lesson6')){
        const target=await classroomLesson7Target(input);
        const session=await store.readIdentity(lesson7Key(target));
        projectGuidedWritingOutline(session,'lesson7',target.classRef,target.studentRef);
        if(!matchesLesson7Source(session.lesson7HandoutSource,input))fail('WRITING_ENTRY_MISMATCH',403);
        return opened(session,true);
      }
      const target=await lesson7Context(input);
      const session=await store.open(JSON.stringify([target.activity,target.classRef,target.studentRef]),makeSession(target,lessonFor('lesson7')));
      if(session.lesson7IdeaSource&&session.lesson7IdeaSource.assignmentId!==input.assignmentId)fail('WRITING_ENTRY_MISMATCH',403);
      return opened(session,true);
    },
    async openLesson7Writing(input){
      const target=await lesson7Context(input,'lesson7');
      const session=await store.open(JSON.stringify([target.activity,target.classRef,target.studentRef]),makeSession(target,lessonFor('lesson7')));
      assertLesson7Assignment(session,input.assignmentId);
      return opened(session,true);
    },
    async readLesson7WritingOutline(input){
      const {classRef,studentRef}=await lesson7Context(input,'lesson7');
      const session=await store.readIdentity(JSON.stringify(['lesson7',classRef,studentRef]));
      if(!session)fail('SESSION_NOT_FOUND',404);
      assertLesson7Assignment(session,input.assignmentId);
      return projectGuidedWritingOutline(session,'lesson7',classRef,studentRef);
    },
    async transferHomeworkLesson7(input){
      if(!lesson7HomeworkImport)fail('LESSON7_TRANSFER_UNAVAILABLE',404);
      const mapped=object(input)&&classroomIdeasEntry(input,'lesson6');
      const target=mapped?await classroomLesson7Target(input):await lesson7Context(input);
      if(!uuid.test(input.sourceRef||'')||!uuid.test(input.requestId||'')||!Number.isSafeInteger(input.sourceVersion)||input.sourceVersion<0)
        fail('LESSON7_TRANSFER_INVALID',422);
      const {assignmentId,contentVersion,sourceVersion,sourceRef,requestId}=input;
      const validate=source=>{
        if(!lesson6Matches(source,input)||source.ref!==sourceRef)fail('WRITING_ENTRY_MISMATCH',403);
        if(source.version!==sourceVersion||mapped&&source.jobs.some(job=>['queued','leased'].includes(job.status)))
          fail('LESSON7_SOURCE_CHANGED',409);
        if(!(mapped?lesson6ReadyForLesson7(source):lesson7Offer(source).lesson7Transfer?.eligible))
          fail('LESSON7_SOURCE_INCOMPLETE',409);
      };
      return store.transferOutline(lesson6Key(input),lesson7Key(target),makeSession(target,lessonFor('lesson7')),validate,(source,session,previous)=>{
        if(mapped){
          projectGuidedWritingOutline(session,'lesson7',target.classRef,target.studentRef);
          if([session.lesson7HandoutSource,session.lesson7IdeaSource].some(
            recorded=>recorded&&!matchesLesson7Source(recorded,input)))fail('WRITING_ENTRY_MISMATCH',403);
          if(!session.lesson7HandoutSource){
            importClassroomGuidedIdeas(source,session,previous,requestId);
            session.lesson7HandoutSource={assignmentId,contentVersion,sourceSessionRef:sourceRef,sourceVersion,requestId};
          }
          const fields=session.lesson7IdeaSource?.requestId===requestId?session.lesson7IdeaSource.fields:[];
          return {fields,sourceVersion,targetVersion:session.version,status:fields.length?'applied':'unchanged'};
        }
        if(session.lesson7HandoutSource||session.lesson7IdeaSource&&session.lesson7IdeaSource.assignmentId!==assignmentId)
          fail('WRITING_ENTRY_MISMATCH',403);
        let fields=[];
        if(!session.lesson7IdeaSource&&session.steps.topic?.status==='draft'&&!session.steps.topic.history.length&&
          !session.jobs.some(job=>job.kind==='grade'&&job.section==='topic')){
          const additions=Object.entries(sourceIdeas(source)).filter(([field])=>canFillIdea(session,field,previous));
          fields=additions.map(([field])=>field);
          if(fields.length){
            Object.assign(session.responses,Object.fromEntries(additions));
            session.version++;
            session.lesson7IdeaSource={fields,sourceVersion,sourceSessionRef:sourceRef,assignmentId,contentVersion,
              requestId,stance:source.responses.stance,at:new Date(clock()).toISOString()};
          }
        }
        return {fields,sourceVersion,targetVersion:session.version,status:fields.length?'applied':'unchanged'};
      });
    },
    async offerFashionHandout(input){
      if(!fashionHomeworkImport||!lessons.lesson9)return false;
      const classroomSource=classroomFashionEntry(input);
      if(!classroomSource)await fashionScope(input,'lesson8');
      let target;
      try{target=classroomSource?await classroomFashionTarget(input):await fashionRosterScope(input,'lesson9');}
      catch(error){if(error.message==='STUDENT_OUT_OF_SCOPE')return false;throw error;}
      const source=await store.readIdentity(fashionSourceKey(input));
      if(!fashionSourceMatches(source,input)||!fashionSourceComplete(source))return false;
      if(!classroomSource)return true;
      const imported=(await store.readIdentity(fashionHandoutKey(target)))?.fashionIdeaSource;
      return !imported||matchesFashionImport(imported,input);
    },
    // Internal bridge only. The caller has authenticated the learner. Recheck
    // current course membership without manufacturing a Homework assignment.
    async readFashionPracticeScope(input){
      const check=()=>checkPracticeMember(input,lesson9Snapshot,fail);
      check();
      const {classRef,studentRef}=input;
      const target=await fashionRosterScope({classRef,studentRef},'lesson9');
      check();
      const session=await store.readIdentity(fashionHandoutKey(target));
      check();
      if(!session)fail('SESSION_NOT_FOUND',404);
      if(session.activity!=='lesson9'||session.classRef!==classRef||session.studentRef!==studentRef||
        typeof session.ref!=='string'||!session.ref.trim())fail('WRITING_ENTRY_MISMATCH',403);
      return {classRef,studentRef,activity:'lesson9',ref:session.ref};
    },
    async openFashionPractice(input){
      const check=()=>checkPracticeMember(input,lesson9Snapshot,fail);
      check();
      const {classRef,studentRef}=input;
      const target=await fashionRosterScope({classRef,studentRef},'lesson9');
      check();
      const session=await store.open(fashionHandoutKey(target),makeSession(target,lessonFor('lesson9')));
      if(session.activity!=='lesson9'||session.classRef!==classRef||session.studentRef!==studentRef)
        fail('WRITING_ENTRY_MISMATCH',403);
      const result=await openedFashionHandout(session);
      check();
      return result;
    },
    async openFashionHandout(input){
      const target=await fashionHandoutScope(input);
      const session=await store.readIdentity(fashionHandoutKey(target));
      const source=session?.fashionIdeaSource;
      if(!source)fail('SESSION_NOT_FOUND',404);
      if(!matchesFashionImport(source,input))fail('WRITING_ENTRY_MISMATCH',403);
      return openedFashionHandout(session);
    },
    async openLesson9Writing(input){
      const target=await fashionScope(input,'lesson9');
      const session=await store.open(fashionHandoutKey(target),makeSession(target,lessonFor('lesson9')));
      assertFashionAssignment(session,input.assignmentId);
      return openedFashionHandout(session,true);
    },
    async readLesson9WritingOutline(input){
      const target=await fashionScope(input,'lesson9');
      const session=await store.readIdentity(fashionHandoutKey(target));
      if(!session)fail('SESSION_NOT_FOUND',404);
      assertFashionAssignment(session,input.assignmentId);
      return projectFashionWritingOutline(session,target);
    },
    async transferFashionIdeas(input,{inClass=false}={}){
      if(!fashionHomeworkImport)fail('LESSON9_TRANSFER_UNAVAILABLE',404);
      if(!inClass)await fashionScope(input,'lesson8');
      const targetHandout=inClass?await fashionHandoutScope(input):null;
      const {assignmentId,contentVersion,sourceRef,sourceVersion,requestId,targetAssignmentId,targetContentVersion}=input;
      const classroomSource=inClass&&classroomIdeasEntry(input,'lesson8');
      const writingAssignment=assignmentId.replace('writing-lesson8-','writing-lesson9-');
      if(!inClass&&targetAssignmentId!==writingAssignment)fail('WRITING_ENTRY_MISMATCH',403);
      const target=inClass?targetHandout:
        await fashionScope({...input,assignmentId:targetAssignmentId,contentVersion:targetContentVersion},'lesson9');
      if(!uuid.test(sourceRef||'')||!uuid.test(requestId||'')||!Number.isSafeInteger(sourceVersion)||sourceVersion<0)
        fail('LESSON9_TRANSFER_INVALID',422);
      return store.transferOutline(fashionSourceKey(input),fashionHandoutKey(target),makeSession(target,lessonFor('lesson9')),source=>{
        if(!fashionSourceMatches(source,input)||source.ref!==sourceRef)fail('WRITING_ENTRY_MISMATCH',403);
        if(source.version!==sourceVersion)fail('LESSON9_SOURCE_CHANGED',409);
        if(!fashionSourceComplete(source))fail('LESSON9_SOURCE_INCOMPLETE',409);
      },(source,session,previous)=>{
        assertFashionAssignment(session,writingAssignment);
        if(classroomSource&&session.fashionIdeaSource&&!matchesFashionImport(session.fashionIdeaSource,input))
          fail('WRITING_ENTRY_MISMATCH',403);
        if(session.fashionIdeaSource)return {status:'unchanged',fields:[],sourceVersion:session.fashionIdeaSource.sourceVersion,
          sourceChanged:session.fashionIdeaSource.sourceVersion!==sourceVersion,targetVersion:session.version};
        const fields=[];
        if(session.steps.topic?.status==='draft'&&!session.steps.topic.history.length&&
          !session.jobs.some(job=>job.kind==='grade'&&job.section==='topic')){
          for(const field of ['idea1','idea2']){
            if(canFillIdea(session,field,previous)){
              session.responses[field]=source.responses[bodyKey(1,field)];
              fields.push(field);
            }
          }
        }
        session.fashionIdeaSource={
          assignmentId,contentVersion,...(!inClass?{targetAssignmentId,targetContentVersion}:{}),
          ...(classroomSource?{classRef:input.classRef}:{}),sourceRef,sourceVersion,requestId,fields,
          whyMessage:source.responses.body1_topicSentence,
          effects:{stance:source.practice.stance,message:source.responses.body2_topicSentence,ideas:[source.responses.body2_idea1,source.responses.body2_idea2].filter(string)},
        };
        session.version++;
        return {status:'applied',fields,sourceVersion,targetVersion:session.version};
      });
    },
    async readFashionIdeasProgress(input){
      const scope=object(input)&&classroomIdeasEntry(input,'lesson8') ? input : await fashionScope(input,'lesson8');
      const session=await store.readIdentity(JSON.stringify(['lesson8',scope.classRef,scope.studentRef,input.assignmentId,input.contentVersion]));
      if(!session)return null;
      if(!isFashionIdeas(session)||session.classRef!==scope.classRef||session.studentRef!==scope.studentRef||
        session.writingEntry?.assignmentId!==input.assignmentId||session.writingEntry?.contentVersion!==input.contentVersion)
        fail('WRITING_ENTRY_MISMATCH',409);
      return lesson6Progress(session,lessonFor('lesson8').sharePolicy);
    },
    async readHomeworkLesson5Outline(input){
      if(!object(input)||!/^IC[0-9]+$/.test(input.classRef||'')||!id(input.studentRef))fail('WRITING_ENTRY_REQUIRED',403);
      const rooms=await api.roster('lesson5');
      const room=rooms.find(c=>c.classRef===input.classRef);
      if(!room?.students.some(s=>s.studentRef===input.studentRef))fail('STUDENT_OUT_OF_SCOPE',403);
      const s=await store.readIdentity(JSON.stringify(['lesson5',input.classRef,input.studentRef]));
      return projectGuidedWritingOutline(s,'lesson5',input.classRef,input.studentRef);
    },
    async readLesson4Progress(input) {
      if (!object(input) || (!classroomIdeasEntry(input,'lesson4') && (!/^IC[0-9]+$/.test(input.classRef || '') ||
          !id(input.studentRef) || !homeworkAssignment(input.assignmentId,'lesson4') ||
          !Number.isSafeInteger(input.contentVersion) || input.contentVersion < 1))) fail('WRITING_ENTRY_REQUIRED',403);
      const session = await store.readIdentity(JSON.stringify(['lesson4',input.classRef,input.studentRef,input.assignmentId,input.contentVersion]));
      if (!session) return null;
      if (session.activity !== 'lesson4' || session.classRef !== input.classRef || session.studentRef !== input.studentRef ||
          session.writingEntry?.assignmentId !== input.assignmentId || session.writingEntry?.contentVersion !== input.contentVersion)
        fail('WRITING_ENTRY_MISMATCH',409);
      const accepted = session.practice?.status === 'accepted';
      const bodies = [1,2].map(body => lesson4BodyProgress(session, body));
      return {ref:session.ref,version:session.version,accepted,bodies};
    },
    async readLesson6Progress(input) {
      if(!object(input))fail('WRITING_ENTRY_REQUIRED',403);
      if(!classroomIdeasEntry(input,'lesson6')){
        if(!/^IC[0-9]+$/.test(input.classRef||'')||!id(input.studentRef)||
          !homeworkAssignment(input.assignmentId,'lesson6')||!Number.isSafeInteger(input.contentVersion)||input.contentVersion<1)
          fail('WRITING_ENTRY_REQUIRED',403);
        const room=(await api.roster('lesson6')).find(row=>row.classRef===input.classRef);
        if(!room?.students.some(student=>student.studentRef===input.studentRef))fail('IDENTITY_NOT_ALLOWED',403);
      }
      const session=await store.readIdentity(JSON.stringify(['lesson6',input.classRef,input.studentRef,input.assignmentId,input.contentVersion]));
      if(!session)return null;
      if(!isLesson6Outline(session)||session.classRef!==input.classRef||session.studentRef!==input.studentRef||
        session.writingEntry?.assignmentId!==input.assignmentId||session.writingEntry?.contentVersion!==input.contentVersion)
        fail('WRITING_ENTRY_MISMATCH',409);
      return lesson6Progress(session,lessonFor('lesson6').sharePolicy);
    },
    async read(ref,token) {
      const owner=authorize(ref,token);const s=await store.read(ref);if(!s)fail('SESSION_NOT_FOUND',404);
      forWriting(s,owner);
      if(s.lesson5IdeaSource)authorizeHomework(ref,token);
      if(s.lesson7IdeaSource)authorizeLesson7(ref,token);
      if(s.fashionIdeaSource)authorizeFashion(ref,token);
      if(expiryDue(s,clock()))return edit(ref,token,current=>{expire(current);return publicSession(current);},undefined,true);
      return publicSession(s);
    },
    async readForPoll(ref, token, ifNoneMatch) {
      const owner = authorize(ref, token);
      // Existing Fashion tabs must refresh the view even if the stored row has not changed.
      const viewVersion = owner.startsWith('writing') ? 'v3' : 'v1';
      const prefix = `W/"handout67-session-${viewVersion}:${ref}:`;
      const knownRevision = typeof ifNoneMatch === 'string' && ifNoneMatch.startsWith(prefix) && ifNoneMatch.endsWith('"')
        ? ifNoneMatch.slice(prefix.length, -1) : null;
      const row = await store.readForPoll(ref, knownRevision, maxJobMs);
      if (!row) fail('SESSION_NOT_FOUND', 404);
      if(row.requires_homework||row.payload?.lesson5IdeaSource)authorizeHomework(ref,token);
      if(row.requires_lesson7_homework||row.payload?.lesson7IdeaSource)authorizeLesson7(ref,token);
      if(row.requires_fashion_homework||row.payload?.fashionIdeaSource)authorizeFashion(ref,token);
      const etag = `${prefix}${row.revision}"`;
      const now = clock();
      const needsExpiry = row.payload
        ? expiryDue(row.payload, now)
        : row.next_transition_at !== null && Number(row.next_transition_at) <= now;
      // Expiry can change the stored row during the read. The next poll can obtain its new ETag.
      if (needsExpiry) return {session:await edit(ref, token, current => {expire(current);return publicSession(current);},undefined,true)};
      if (!row.payload) return {etag, notModified:true};
      return {etag, session:publicSession(forWriting(row.payload,owner)),...lesson5Offer(row.payload,token)};
    },
    async practice(ref,token){
      authorize(ref,token);
      const s=await store.read(ref);
      if(!s||!usesShare(s)||!shareEnabled(lessonFor(s.activity)))fail('PRACTICE_NOT_FOUND',404);
      return practiceStatus(s.practice);
    },
    async savePractice(ref,token,input){
      if(input?.draftAction){
        authorize(ref,token);
        const session=await store.read(ref);
        if(!session||!usesShare(session)||!shareEnabled(lessonFor(session.activity)))fail('PRACTICE_NOT_FOUND',404);
        const policy=lessonFor(session.activity).sharePolicy;
        const state=s=>s.chatDraft?.policy===policy?s.chatDraft:{version:0,links:[],saved:0};
        const draft=state(session);
        if(input.draftAction==='read')return {draft};
        if(input.draftAction==='resume'){
          if(!practiceReader||!draft.links.length||draft.links.length>2||draft.version!==input.version)fail('SHARE_DRAFT_CONFLICT',409);
          const scope=[session.activity,policy,session.ref];
          const data=await readChain(draft.links,link=>practiceReader(session.activity,link),scope);
          const result=resumeText(data.messages,scope);
          return edit(ref,token,s=>{
            if(state(s).version!==draft.version)fail('SHARE_DRAFT_CONFLICT',409);
            s.chatDraft={...draft,saved:draft.links.length,version:draft.version+1,policy};
            return {draft:s.chatDraft,...result};
          },undefined,true);
        }
        if(input.draftAction!=='save')fail('SHARE_REQUEST_INVALID');
        return edit(ref,token,s=>{
          s.chatDraft={...revise(state(s),input,normalizeLesson4Share),policy};
          return {draft:s.chatDraft};
        },undefined,true);
      }
      if(!object(input)||!id(input.requestId))fail('SHARE_REQUEST_INVALID');
      const url=input.links?sources(input.links,normalizeLesson4Share).join(' '):normalizeLesson4Share(input.url);
      if(!url)fail('SHARE_URL_INVALID',422);
      return edit(ref,token,s=>{
        if(!usesShare(s)||!shareEnabled(lessonFor(s.activity)))fail('PRACTICE_NOT_FOUND',404);
        if(input.links&&(s.chatDraft?.version!==input.version||s.chatDraft.links.join(' ')!==url||s.chatDraft.policy!==lessonFor(s.activity).sharePolicy))fail('SHARE_DRAFT_CONFLICT',409);
        const previousPractice=s.practice?.id;
        const outcome=queueLesson4Share(s,{url,requestId:input.requestId,policy:lessonFor(s.activity).sharePolicy},clock());
        if((isFashionIdeas(s)||isPractice01Ideas(s))&&previousPractice!==s.practice.id){
          if(isPractice01Ideas(s))resetPractice01Pair(s);
          for(const section of workflowFor(s).order){
            for(const job of s.jobs)if(job.section===section)supersede(s,job,'share_changed');
            const step=s.steps[section];
            step.status=step.history.length?'revision':'draft';step.error=null;
            delete step.approval;delete step.fashionStance;delete step.direction;
          }
          s.version++;
        }
        return outcome;
      },undefined,true);
    },
    async save(ref,token,input) {
      if (!object(input) || !Number.isSafeInteger(input.baseVersion) || !id(input.requestId) || !object(input.responses)) fail('SAVE_INVALID');
      return edit(ref,token,s=>{
        const signature=hash(input);
        if(s.saves[input.requestId]) {if(s.saves[input.requestId]!==signature)fail('REQUEST_ID_CONFLICT',409);return publicSession(s);}
        if(s.version!==input.baseVersion)fail('VERSION_CONFLICT',409);
        if(Object.entries(input.responses).some(([k,v])=>s.responses[k]!==v))currentLesson6Rule(s);
        for(const [field,value] of Object.entries(input.responses)) {
          if(s.brainstorm&&s.responses[field]!==value)markOutlineChange(s,field);
          if(isBodyOutline(s)&&!isTwoQuestionOutline(s)&&field==='stance'){
            if(value!==''&&!validOutlineStance(s,value))fail('OUTLINE_STANCE_INVALID');
            if(isPractice01Ideas(s)&&value!==s.responses.stance){
              for(const candidate of workflowFor(s).order)if(!livingIdeas(s)||candidate!=='body1_topic')invalidateIdeaCheck(s,candidate,'stance_changed');
              resetPractice01Pair(s);
            }
            s.responses.stance=value;continue;
          }
          // A second idea absent at planning time is an editable draft until SI2 is checked.
          // Validate it together with SI2, without silently changing the approved source.
          if(typeof value==='string'&&value.length<=4000&&/^body[12]_idea2$/.test(field)&&value!==s.responses[field]){
            const b=bodyIndexOf(field),second=bodyKey(b,'si2');
            if(allowsDepth(s,b)&&passed(s,bodyKey(b,'si1'))&&
               (!s.responses[field]?.trim()||s.supplementalIdeas?.[b])&&available(s,second)&&
               !['passed','pending'].includes(s.steps[second].status)){
              if(sameIdea(value,s.responses[bodyKey(b,'idea1')]))fail('IDEAS_REPEATED',422);
              s.supplementalIdeas??={};s.supplementalIdeas[b]=true;
              // A pending supplemental SI2 used the peer plan to check for overlap.
              for(const job of s.jobs)if(job.snapshot?.supplement&&job.bodyIndex!==b)
                supersede(s,job,'peer_idea_changed');
              s.responses[field]=value;
              continue;
            }
          }
          if(s.practice01IdeaSource && /^body[12]_idea[12]$/.test(field) && value!==s.responses[field])
            fail('PRACTICE01_APPROVED_IDEA_LOCKED',409);
          const section=sectionFor(s,field);
          if(!section || typeof value!=='string' || value.length>4000)fail('FIELD_INVALID');
          if(value!==s.responses[field]){
            if(isBodyOutline(s)){
              invalidateIdeaCheck(s,section,'content_changed');
              if(isPractice01Ideas(s)){
                resetPractice01Pair(s);
                // Jobs queued by the old release used both bodies. Do not apply their stale peer context.
                for(const job of s.jobs)if(job.section!==section&&job.section!==Q51_PAIR&&
                  job.snapshot?.q51Check!=='body-v2')supersede(s,job,'legacy_peer_changed');
              }
            }else if(!available(s,section)||['pending','passed'].includes(s.steps[section].status))fail('FIELD_LOCKED',409);
          }
          s.responses[field]=value;
        }
        s.version++;
        s.saves[input.requestId]=signature;
        // Giữ tối đa 200 biên nhận lưu gần nhất; version vẫn chặn replay cũ bị loại.
        if(Object.keys(s.saves).length>200)delete s.saves[Object.keys(s.saves)[0]];
        return publicSession(s);
      },input.requestId);
    },
    async reportSaveDisplay(ref,token,input) {
      authorize(ref,token);
      return store.audit.reportSaveDisplay(ref,input,clock());
    },
    async check(ref,token,input) {
      if(!object(input) || typeof input.section!=='string' || !id(input.requestId) || !Number.isSafeInteger(input.baseVersion))fail('CHECK_INVALID');
      return edit(ref,token,s=>{
        expire(s);
        const pairRetry=isPractice01Ideas(s)&&q51Guided(s)&&input.section===Q51_PAIR&&input.bodyIndex===0;
        const vocabRetry=[PRACTICE01_OUTLINE,LIVING_OUTLINE].includes(s.activity)&&q51Guided(s)&&input.section==='vocabulary'&&[1,2].includes(input.bodyIndex);
        const depth=depthSection(input.section);
        if(depth) {
          checkBody(s,input,input.section);
          if(!allowsDepth(s,input.bodyIndex))fail('CHECK_INVALID');
        }else if(!pairRetry&&!vocabRetry){
          if(!workflowFor(s).order.includes(input.section))fail('CHECK_INVALID');
          checkBody(s,input,input.section);
        }
        const prior=s.jobs.find(j=>j.requestId===input.requestId);
        if(prior) {if(prior.requestHash!==hash(input))fail('REQUEST_ID_CONFLICT',409);return {jobRef:prior.jobRef,session:publicSession(s)};}
        if(s.version!==input.baseVersion)fail('VERSION_CONFLICT',409);
        if (pairRetry || vocabRetry){
          let job;
          if(pairRetry){
            const step=s.steps[Q51_PAIR],last=step?.history.at(-1);
            if(practice01StanceRelation(s)!=='passed'||!step||
              step.status!=='technical_error'&&(step.status!=='revision'||last?.promptVersion?.endsWith(Q51_GUIDED_SUFFIX)))
              fail('STEP_LOCKED',409);
            job=makeJob(s,'grade',Q51_PAIR,0);
            step.status='pending';step.error=null;
          } else {
            const b=input.bodyIndex,vk=vocabularyKey(s,0,b);
            if(!vocabEligible(s,0,b)||s.vocabulary[vk]?.status!=='failed')fail('VOCAB_RETRY_UNAVAILABLE',409);
            job=makeJob(s,'vocab',null,0,b);s.vocabulary[vk]={status:'queued',jobRef:job.jobRef};
          }
          job.requestId=input.requestId;job.requestHash=hash(input);
          return {jobRef:job.jobRef,session:publicSession(s)};
        }
        const b=input.bodyIndex;
        if(depth){
          if(depthPaused(s))fail('DEPTH_PAUSED',503);
          const p='body'+b+'_',step=s.steps[input.section]??={status:'draft',history:[],error:null};
          if(!passed(s,p+'topic')||!passed(s,p+'si1')||isPrepared(s)&&!passed(s,'outline')||
             ['pending','passed'].includes(step.status)||['pending','passed'].includes(s.steps[p+'si2'].status))fail('STEP_LOCKED',409);
          if(depthFields(b).some(k=>!string(s.responses[k])))fail('EMPTY_RESPONSE');
          const job=makeJob(s,'grade',input.section,1);
          job.requestId=input.requestId;job.requestHash=hash(input);
          step.status='pending';step.error=null;
          return {jobRef:job.jobRef,session:publicSession(s)};
        }
        if(!legacyLesson6(s))currentLesson6Rule(s);
        const status=s.steps[input.section].status;
        if(!available(s,input.section)||status==='pending'||status==='passed'&&!lesson6RecheckSections(s).includes(input.section))fail('STEP_LOCKED',409);
        if(isBodyOutline(s)&&!isTwoQuestionOutline(s)&&!(livingIdeas(s)&&input.section==='body1_topic')&&!validOutlineStance(s,s.responses.stance))fail('OUTLINE_STANCE_INVALID');
        if(requiredFields(s,input.section).some(k=>!string(s.responses[k])||
          q51Guided(s)&&/^(?:[ .…_–—-]*|để sau)$/i.test(s.responses[k].trim())))fail('EMPTY_RESPONSE');
        if(isPrepared(s)){const error=preparationError(s);if(error)fail(error);}
        validateIdeas(s,input.section);
        const n=input.section==='outline'?0:localKey(input.section)==='topic'?null:Number(input.section.at(-1));
        if(isPractice01Ideas(s)&&!s.steps[Q51_PAIR])resetPractice01Pair(s);
        const job=makeJob(s,'grade',input.section,n);
        job.requestId=input.requestId;job.requestHash=hash(input);
        s.steps[input.section].status='pending';s.steps[input.section].error=null;
        return {jobRef:job.jobRef,session:publicSession(s)};
      });
    },
    async attest(ref,token,input){
      if(!object(input)||!id(input.requestId)||!Number.isSafeInteger(input.baseVersion)||typeof input.section!=='string'||input.teacherPermission!==true)fail('ATTEST_INVALID');
      return edit(ref,token,s=>receipt(s,input,()=>{
        if(isBodyOutline(s))fail('ATTEST_INVALID');
        if(!workflowFor(s).order.includes(input.section))fail('ATTEST_INVALID');
        checkBody(s,input,input.section);
        if(!available(s,input.section)||passed(s,input.section))fail('STEP_LOCKED',409);
        if(!s.jobs.some(j=>j.kind==='grade'&&j.section===input.section))fail('CHECK_REQUIRED',409);
        if(requiredFields(s,input.section).some(k=>!string(s.responses[k])))fail('EMPTY_RESPONSE');
        if(isPrepared(s)){const error=preparationError(s);if(error)fail(error);}
        validateIdeas(s,input.section);
        for(const j of s.jobs)if(j.kind==='grade'&&j.section===input.section)supersede(s,j,'student_attested_teacher_permission');
        pass(s,input.section,'student_attested_teacher_permission');
      }));
    },
    async revise(ref,token,input){
      if(input?.action==='useTwo'){
        if(!id(input.requestId)||!Number.isSafeInteger(input.baseVersion)||![1,2].includes(input.bodyIndex))fail('EDIT_INVALID');
        return edit(ref,token,s=>receipt(s,input,()=>{
          const b=input.bodyIndex;
          if(!depthApproved(s,b))fail('STEP_LOCKED',409);
          resetDepth(s,b,'use_two');
          s.version++;
        }));
      }
      if(input?.action==='swapBodies'){
        if(!id(input.requestId)||!Number.isSafeInteger(input.baseVersion))fail('EDIT_INVALID');
        return edit(ref,token,s=>receipt(s,input,()=>{
          if(!isBodyOutline(s)||outlineRelation(s)!=='order')fail('OUTLINE_SWAP_UNAVAILABLE',409);
          const flip=key=>bodyKey(3-bodyIndexOf(key),localKey(key));
          const snapshot=entries=>Object.fromEntries(Object.entries(entries).map(([key,value])=>[flip(key),value]));
          for(const field of FIELDS.topic){
            const a=bodyKey(1,field),b=bodyKey(2,field);
            if(s.brainstorm){markOutlineChange(s,a);markOutlineChange(s,b);}
            [s.responses[a],s.responses[b]]=[s.responses[b],s.responses[a]];
          }
          [s.steps.body1_topic,s.steps.body2_topic]=[s.steps.body2_topic,s.steps.body1_topic];
          for(const section of workflowFor(s).order)for(const entry of s.steps[section].history)entry.snapshot=snapshot(entry.snapshot);
          for(const thread of s.commentThreads||[]){thread.field=flip(thread.field);thread.section=flip(thread.section);}
          for(const comment of s.teacherComments||[]){comment.section=flip(comment.section);comment.snapshot=snapshot(comment.snapshot);}
          currentLesson6Rule(s);
          s.commentVersion=(s.commentVersion||0)+1;
          s.version++;
        }));
      }
      if(!object(input)||!id(input.requestId)||!Number.isSafeInteger(input.baseVersion)||typeof input.field!=='string'||!string(input.value))fail('EDIT_INVALID');
      return edit(ref,token,s=>receipt(s,input,()=>{
        if(isBodyOutline(s))fail('EDIT_INVALID');
        const section=sectionFor(s,input.field);if(!section)fail('EDIT_INVALID');checkBody(s,input,input.field);
        if(!available(s,section))fail('FIELD_LOCKED',409);
        if(s.responses[input.field]===input.value)return;
        if(s.practice01IdeaSource&&/^body[12]_idea[12]$/.test(input.field))
          fail('PRACTICE01_APPROVED_IDEA_LOCKED',409);
        if(isPrepared(s)&&input.field==='chosenSolution'&&!solutionsFor(s).includes(input.value))fail('SOLUTION_INVALID');
        if(isOpinion(s)&&input.field==='agreementLevel'&&!AGREEMENT_LEVELS.includes(input.value))fail('AGREEMENT_INVALID');
        s.responses[input.field]=input.value;s.version++;
        if(ideaPolicy(s)?.depth.length) {
          if(section==='outline'){
            for(const n of [1,2])resetDepth(s,n,'outline_changed');
          }else{
            const b=bodyIndexOf(section),local=localKey(section);
            const affected=local==='topic'?['topic','si1','si2']:local==='si1'?['si1','si2']:['si2'];
            if(local!=='si2'||!depthApproved(s,b))resetDepth(s,b,'content_changed');
            for(const name of affected){
              const key=bodyKey(b,name);
              invalidateIdeaCheck(s,key,'content_changed');
              const step=s.steps[key];
              step.status='draft';
              delete step.editedAfterApproval;
              step.editedAt=new Date(clock()).toISOString();
            }
            return;
          }
        }
        if(s.activity===LIVING_OUTLINE){
          // Each body's second chain is graded against its first one. The other body
          // and the earlier steps keep their approvals and vocabulary.
          const b=bodyIndexOf(section);
          for(const key of workflowFor(s).order){
            if(bodyIndexOf(key)!==b||!dependencies(key,Number(key.at(-1)),s.workflowMode,b).includes(input.field))continue;
            invalidateIdeaCheck(s,key,'content_changed');
            const step=s.steps[key];
            step.status='draft';
            delete step.editedAfterApproval;
            step.editedAt=new Date(clock()).toISOString();
          }
          for(const job of s.jobs)if(job.kind==='vocab'&&job.bodyIndex===b)supersede(s,job,'content_changed');
          delete s.vocabulary[vocabularyKey(s,0,b)];
          return;
        }
        if(s.activity==='lesson9'&&token?.startsWith('writing9-')){
          const policy=workflowFor(s);
          const affected=policy.order.filter(key=>dependencies(key,Number(key.at(-1)),s.workflowMode).includes(input.field));
          for(const job of s.jobs)if(job.kind==='vocab'||affected.includes(job.section))supersede(s,job,'content_changed');
          for(const key of affected){
            const step=s.steps[key];
            step.status=step.history.length?'revision':'draft';step.error=null;
            delete step.approval;delete step.editedAfterApproval;
          }
          if(affected.includes('topic')||affected.includes('si1'))s.idea2Open=false;
          s.vocabulary={};
          return;
        }
        if(isPrepared(s)&&section==='outline'){
          for(const j of s.jobs)supersede(s,j,'outline_changed');
          for(const key of workflowFor(s).order){const step=s.steps[key];step.status=step.history.length?'revision':'draft';step.error=null;delete step.approval;delete step.editedAfterApproval;}
          s.steps.outline.status='revision';s.bodyProgress={1:{idea2Open:false},2:{idea2Open:false}};s.vocabulary={};return;
        }
        s.steps[section].editedAt=new Date(clock()).toISOString();
        if(passed(s,section))s.steps[section].editedAfterApproval=true;
        for(const j of s.jobs)if(dependencies(j.section,j.ideaIndex,j.workflowMode,j.bodyIndex,j.preparationMode,j.preparationKind).includes(input.field))supersede(s,j,'content_changed');
        if(/^[axb][12]$/.test(localKey(input.field)))vocabulary(s,isWhole(s)?0:Number(input.field.at(-1)),1000,bodyIndexOf(input.field));
      }));
    },
    async replyComment(ref,token,input){
      return edit(ref,token,s=>{changeThread(s,{role:'student',key:s.studentRef,name:'Học viên'},input,clock());return publicSession(s);});
    },
    async openIdea2(ref,token,input={}) {return edit(ref,token,s=>{const b=isMulti(s)?input.bodyIndex:undefined;if(isMulti(s)&&![1,2].includes(b))fail('BODY_IDENTITY_MISSING');if(!ideaPassed(s,1,b))fail('IDEA1_INCOMPLETE',409);if(isMulti(s))s.bodyProgress[b].idea2Open=true;else s.idea2Open=true;return publicSession(s);});},
    async retryVocabulary(ref,token,n,input={}) {return edit(ref,token,s=>{
      const b=isMulti(s)?input.bodyIndex:undefined,vk=vocabularyKey(s,n,b);
      if(!vocabEligible(s,n,b))fail('VOCAB_LOCKED',409);
      if(s.vocabulary[vk]?.status!=='failed')fail('VOCAB_RETRY_UNAVAILABLE',409);
      const job=makeJob(s,'vocab',null,n,b);s.vocabulary[vk]={status:'queued',jobRef:job.jobRef};return publicSession(s);
    });},
    async claim() {
      return store.queue((sessions,context)=>{
        const now=context?.now??clock();
        for(const s of sessions)expire(s,now);
        const active=context?.activeLeases??sessions.flatMap(s=>s.jobs).filter(j=>j.status==='leased'&&j.leaseUntil>now).length;
        // Mặc định không có trần riêng của webapp; n8n nhận một job/execution.
        // maxLeases chỉ dùng khi fixture cần kiểm chính sách quota cũ.
        let capacity=maxLeases===null?Infinity:Math.max(0,maxLeases-active);const claimed=[];
        for(const s of sessions) for(const j of s.jobs) {
          if(!['queued','leased'].includes(j.status) || (j.status==='leased'&&j.leaseUntil>now))continue;
          if((renderJob && !j.prompt && !versionAvailable(j)) || j.tries>=3) {
            j.status='failed';j.error='TECHNICAL_RETRIES_EXHAUSTED';
            if(j.kind==='grade') {s.steps[j.section].status='technical_error';s.steps[j.section].error=j.error;}
            else s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]={status:'failed',jobRef:j.jobRef};
            continue;
          }
          if(!capacity || claimed.length>=1||(j.nextAttemptAt||0)>now)continue;
          j.status='leased';j.tries++;j.leaseUntil=now+leaseMs;j.leaseToken=randomUUID();capacity--;
          j.attemptRef=randomUUID();j.attempts||=[];j.attempts.push({number:j.tries,ref:j.attemptRef,leaseHash:hash(j.leaseToken)});
          claimed.push({...envelope(j),snapshot:j.snapshot,leaseUntil:j.leaseUntil,...(j.prompt?{prompt:j.prompt}:{})});
        }
        return claimed.map(job=>renderJob&&!job.prompt?{...job,prompt:renderJob(job)}:job);
      },()=>({now:clock(),maxJobMs,maxLeases}));
    },
    async complete(input) {
      if(!object(input) || !id(input.jobRef) || !id(input.sessionRef))fail('CALLBACK_INVALID');
      const result=await store.edit(input.sessionRef,s=>{
        const j=s.jobs.find(j=>j.jobRef===input.jobRef);if(!j)fail('JOB_NOT_FOUND',404);
        if(!sameEnvelope(j,input))fail('CALLBACK_IDENTITY_MISMATCH',409);
        if(j.status==='superseded')return {jobRef:j.jobRef,status:j.status};
        if(j.status==='completed') {if(j.resultHash!==hash(input.result))fail('CALLBACK_RESULT_CONFLICT',409);return {jobRef:j.jobRef,status:j.status,resultHash:j.resultHash};}
        // Kết quả sau hạn toàn lượt không được mở bước, dù lease cuối còn hiệu lực.
        if(['queued','leased'].includes(j.status)&&(j.deadlineAt??j.createdAt+maxJobMs)<=clock()){
          expire(s);return {jobRef:j.jobRef,status:j.status,error:j.error};
        }
        if(j.status!=='leased'||j.leaseUntil<=clock())fail('LEASE_EXPIRED',409);
        if(input.error==='TECHNICAL_FAILURE') {
          j.status=j.tries<3?'queued':'failed';j.error=id(input.errorCode)?input.errorCode:input.error;
          j.nextAttemptAt=j.status==='queued'?clock()+retryDelays[j.tries]:null;
          if(j.status==='failed') {
            if(j.kind==='grade') {s.steps[j.section].status='technical_error';s.steps[j.section].error=j.error;}
            else s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]={status:'failed',jobRef:j.jobRef};
          }
          return {jobRef:j.jobRef,status:j.status};
        }
        if(!resultValid(j,input.result))fail('RESULT_INVALID',422);
        if(j.kind==='grade' && (s.steps[j.section].status!=='pending'||relevant(j,s.responses)!==(j.inputHash??relevant(j,j.snapshot.responses))))fail('SNAPSHOT_STALE',409);
        if(j.kind==='vocab'&&(!vocabEligible(s,j.ideaIndex,j.bodyIndex)||s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]?.jobRef!==j.jobRef||relevant(j,s.responses)!==(j.inputHash??relevant(j,j.snapshot.responses))))fail('VOCAB_STALE',409);
        j.status='completed';j.error=null;j.resultHash=hash(input.result);j.result=input.result;
        if(j.kind==='grade') {
          const step=s.steps[j.section];step.status=input.result.resultStatus==='passed'?'passed':'revision';step.error=null;
          const fields=depthSection(j.section)?depthFields(j.bodyIndex):j.section===Q51_PAIR?Object.values(workflowFor(s).fields).flat():workflowFor(s).fields[j.section];
          step.history.push({number:step.history.length+1,status:step.status,feedback:input.result.feedback,...(q51GuidedJob(j)?{promptVersion:j.promptVersion,...(step.status==='revision'?{reasonCode:input.result.reasonCode,focusField:input.result.focusField}:input.result.suggestion?{suggestion:input.result.suggestion}:{})}:{}),snapshot:Object.fromEntries(fields.map(k=>[k,j.snapshot.responses[k]])),jobRef:j.jobRef});
          if(step.status==='passed')pass(s,j.section,'ai');
          if(isBodyOutline(s)&&!isTwoQuestionOutline(s)&&j.section!==Q51_PAIR)step.direction=input.result.direction;
          if(isPractice01Ideas(s)&&j.section!==Q51_PAIR)queuePractice01Pair(s);
          if(isFashionIdeas(s)&&j.section==='body2_topic')step.fashionStance=input.result.stance;
          if(isLesson6Outline(s)){
            step.dimensions=Object.keys(input.result.coverage);
            currentLesson6Rule(s);
          }
        } else {
          if(!vocabEligible(s,j.ideaIndex,j.bodyIndex)||s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]?.jobRef!==j.jobRef)fail('VOCAB_STALE',409);
          s.vocabulary[vocabularyKey(s,j.ideaIndex,j.bodyIndex)]={status:'ready',jobRef:j.jobRef,sourceHash:j.snapshotHash,groups:input.result};
        }
        // Giữ receipt identity/hash để replay; nội dung đã nằm trong history/vocab của phiên.
        delete j.snapshot;delete j.result;delete j.prompt;
        return {jobRef:j.jobRef,status:j.status,resultHash:j.resultHash};
      });
      if(!result)fail('SESSION_NOT_FOUND',404);
      return result;
    },
    async job(ref) {
      const j=await store.findJob(ref);if(!j)fail('JOB_NOT_FOUND',404);
      return {jobRef:j.jobRef,productId:j.productId,status:j.status,resultHash:j.resultHash??null,tries:j.tries,createdAt:j.createdAt,leaseUntil:j.leaseUntil,error:j.error??null};
    },
    async sweep(){return store.queue(sessions=>{for(const s of sessions)expire(s);return {checked:sessions.length};});},
    async forProcessing(input){
      if(!object(input)||!id(input.jobRef))fail('CALLBACK_INVALID');
      const job=await store.findJob(input.jobRef,input.sessionRef);if(!job)fail('JOB_NOT_FOUND',404);
      if(!sameEnvelope(job,input))fail('CALLBACK_IDENTITY_MISMATCH',409);
      if(['completed','queued','failed','superseded'].includes(job.status))return job;
      if((job.deadlineAt??job.createdAt+maxJobMs)<=clock()){
        await store.edit(job.sessionRef,s=>{expire(s);});return store.findJob(input.jobRef,input.sessionRef);
      }
      if(job.status!=='leased'||job.leaseUntil<=clock())fail('LEASE_EXPIRED',409);
      if(!job.prompt&&renderJob&&versionAvailable(job))job.prompt=renderJob({...envelope(job),snapshot:job.snapshot});
      if(typeof job.prompt!=='string'||!job.prompt)fail('PROMPT_MISSING',503);
      return {...job,executionRef:id(input.executionRef)?input.executionRef:null};
    },
    async savedResponse(job){return store.audit.response(job.jobRef,job.attemptRef);},
    async receive(input){
      if(!object(input)||!id(input.jobRef)||!id(input.sessionRef)||typeof input.outputText!=='string')fail('AI_RESPONSE_INVALID');
      const j=await store.findJob(input.jobRef,input.sessionRef);if(!j)fail('JOB_NOT_FOUND',404);
      for(const key of ['productId','sessionRef','jobRef','kind','section','ideaIndex','bodyIndex','snapshotHash','promptVersion','operationKey'])if(input[key]!==j[key])fail('CALLBACK_IDENTITY_MISMATCH',409);
      const attempt=j.attempts?.find(a=>a.ref===input.attemptRef&&a.leaseHash===hash(input.leaseToken));
      if(!attempt)fail('CALLBACK_IDENTITY_MISMATCH',409);
      const captured=await store.audit.capture(j,attempt,input,clock());
      if(j.status==='superseded')return {jobRef:j.jobRef,status:'superseded',...captured};
      if(!sameEnvelope(j,input)||j.status==='failed'||j.leaseUntil<=clock())return {jobRef:j.jobRef,status:'late_response_saved',...captured};
      if(j.status==='queued'&&captured.replayed)return {jobRef:j.jobRef,status:j.status,...captured};
      if(input.transportError)return api.complete({...input,error:'TECHNICAL_FAILURE',errorCode:id(input.transportError)?input.transportError:'AI_TRANSPORT_INVALID'});
      let result;
      try{result=parseAiResult(input.outputText,j.operationKey);}catch(error){
        return api.complete({...input,error:'TECHNICAL_FAILURE',errorCode:error.message==='AI_OPERATION_MISMATCH'?'AI_OPERATION_MISMATCH':'AI_JSON_INVALID'});
      }
      if(q51GuidedJob(j)&&Array.isArray(result?.focusField)&&result.focusField.length===1&&typeof result.focusField[0]==='string')
        result={...result,focusField:result.focusField[0]};
      if(!resultValid(j,result))return api.complete({...input,error:'TECHNICAL_FAILURE',errorCode:'AI_RESULT_INVALID'});
      return api.complete({...input,result});
    }
  };
  return api;
}
