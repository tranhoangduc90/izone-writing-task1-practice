import {LIVING_IDEAS,LIVING_OUTLINE,LIVING_STARTER,livingShareEnabled,verifyLivingConversation,livingShareAnalyzer} from './writing-practice02-share.mjs';
import pg from 'pg';
import fs from 'node:fs';
import {OAuth2Client} from 'google-auth-library';
import {createSharedTeacherVerifier} from './teacher-shared-session.mjs';
import {createTeacher} from './teacher.mjs';
import {validateTeacherRegistry} from './teacher-registry.mjs';
import { createWake } from './wake.mjs';
import {createNativeDispatch} from './native-dispatch.mjs';
import { promptRenderer } from './prompt.mjs';
import { config,rosterAdapter } from './config.mjs';
import {createLesson5CourseRoster,lesson5TeacherRegistry,fashionScope,useCourseClasses,mergeCourseMembers} from './lesson5-course-roster.mjs';
import {confirmedActivities,confirmedCourseRoster,readConfirmedCourseReleases} from './confirmed-course-releases.mjs';
import { createStore,postgresAdapter } from './store.mjs';
import { createService } from './service.mjs';
import { createApi } from './http.mjs';
import {createProcessor,gatewayAdapter} from './processor.mjs';
import {createLesson4ShareWorker, lesson4ShareAnalyzer, lesson4ShareEnabled} from './writing-lesson4-share.mjs';
import {lesson6ShareEnabled} from './writing-lesson6.mjs';
import {LESSON6_RECOGNIZER_VERSION,lesson6ShareAnalyzer,verifyLesson6Conversation} from './writing-lesson6-share.mjs';
import {FASHION_RECOGNIZER_VERSION,fashionShareAnalyzer,fashionShareEnabled,verifyFashionConversation} from './writing-fashion-homework.mjs';
import {readSpeakingShare} from './vendor/chatgpt-share-reader.mjs';
import {createPractice01ShareClient} from './writing-practice01-share-transport.mjs';
import {PRACTICE01_IDEAS,PRACTICE01_RECOGNIZER_VERSION,PRACTICE01_STARTER,practice01ShareEnabled,practice01ShareAnalyzer,verifyPractice01Conversation} from './writing-practice01-share.mjs';

// Chỉ mở tiến trình Handout 67. Không import app/server/notifier Writing hoặc biến env chung.
const settings=config();
const dispatchMode=process.env.HANDOUT67_DISPATCH_MODE||'n8n';
if(!['n8n','native'].includes(dispatchMode)) throw Error('HANDOUT67_DISPATCH_MODE_INVALID');
const nativeDispatch=dispatchMode==='native';
const pool=new pg.Pool({connectionString:settings.databaseUrl,max:5,connectionTimeoutMillis:5000,statement_timeout:10000,idleTimeoutMillis:30000});
const target=await pool.query('SELECT current_database() AS db, current_user AS role');
if(target.rows[0].db!=='handout_writing67'||target.rows[0].role!=='handout67_runtime')throw new Error('Database thực tế sai đích.');
await pool.query('SELECT ref FROM handout67.session LIMIT 1');
const reportWakeError=()=>console.error('Handout Writing 67: chưa đánh thức được đường chấm; job vẫn được giữ.');
const legacyWake=nativeDispatch?null:createWake({url:settings.wakeUrl,secret:settings.wakeSecret,hasWork:async()=>{const result=await pool.query("SELECT (j->>'jobRef') || ':' || COALESCE(j->>'tries','0') AS key FROM handout67.session s, jsonb_array_elements(s.payload->'jobs') j WHERE j->>'status'='queued' AND COALESCE((j->>'nextAttemptAt')::bigint,0)<=$1",[Date.now()]);return result.rows.map(r=>r.key);},onError:reportWakeError});
let wake=legacyWake;
const store=createStore(postgresAdapter(pool),{onQueueCommitted:()=>wake?.request?.(),onQueueError:reportWakeError});
await pool.query('SELECT job_ref FROM handout67.grading_attempt LIMIT 1');
const renderJob=await promptRenderer(settings.promptFile,{classes:settings.classes}),lessons=renderJob.lessons;
const staticRoster=rosterAdapter(settings);
const courseRosterPath=process.env.HANDOUT67_LESSON5_COURSE_ROSTER_FILE;
const lesson5CourseRoster=courseRosterPath?createLesson5CourseRoster(courseRosterPath,code=>console.error('Handout67: '+code),process.env.HANDOUT67_VERIFIED_PRACTICE==='1'):()=>null;
if(courseRosterPath){
  const {defaultClass}=lessons.lesson5;
  Object.defineProperties(lessons.lesson5,{
    classes:{enumerable:true,get:()=>{
      const snapshot=lesson5CourseRoster();
      if(!snapshot)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
      return snapshot.refs;
    }},
    defaultClass:{enumerable:true,get(){return this.classes.includes(defaultClass)?defaultClass:this.classes[0];}},
  });
}
const lesson4CourseOutlines=process.env.HANDOUT67_LESSON4_COURSE_OUTLINES==='1';
if(lesson4CourseOutlines&&(!courseRosterPath||!lessons.lesson4))throw Error('LESSON4_COURSE_OUTLINES_INVALID');
const lesson6CourseOutlines=process.env.HANDOUT67_LESSON6_COURSE_OUTLINES==='1';
if(lesson6CourseOutlines&&(!courseRosterPath||!lessons.lesson6))throw Error('LESSON6_COURSE_OUTLINES_INVALID');
function outlineCourseRoster(){
  const snapshot=lesson5CourseRoster();
  if(!snapshot)throw Object.assign(new Error('ROSTER_UNAVAILABLE'),{status:503});
  return snapshot.classes;
}
const lesson8CourseOutlines=process.env.HANDOUT67_LESSON8_COURSE_OUTLINES==='1';
if(lesson8CourseOutlines&&(!courseRosterPath||!lessons.lesson8))throw Error('LESSON8_COURSE_OUTLINES_INVALID');
const classroomLesson4Roster=lesson4CourseOutlines?outlineCourseRoster:undefined;
const classroomLesson6Roster=lesson6CourseOutlines?outlineCourseRoster:undefined;
const classroomLesson8Roster=lesson8CourseOutlines?outlineCourseRoster:undefined;
for(const [activity,enabled] of Object.entries({lesson4:lesson4CourseOutlines,lesson6:lesson6CourseOutlines,lesson8:lesson8CourseOutlines})){
  if(enabled)useCourseClasses(lessons[activity],lesson5CourseRoster);
}
const lesson7Scope=process.env.HANDOUT67_LESSON7_COURSE_SCOPE?.split(',').filter(Boolean)||[];
if(lesson7Scope.some(ref=>!/^IC[0-9]+$/.test(ref))||lesson7Scope.length&&(!courseRosterPath||!lessons.lesson7))
  throw Error('LESSON7_COURSE_SCOPE_INVALID');
function lesson7CourseRoster(){
  if(!lesson7Scope.length)return null;
  const snapshot=lesson5CourseRoster();
  if(!snapshot)return null;
  const classes=snapshot.classes.filter(row=>lesson7Scope.includes(row.classRef)&&row.students.length);
  const refs=classes.map(row=>row.classRef);
  const teachers=snapshot.teachers.map(grant=>({...grant,classes:grant.classes.filter(ref=>refs.includes(ref))})).filter(grant=>grant.classes.length);
  return {classes,refs,teachers};
}
const releaseFile=process.env.HANDOUT67_CONFIRMED_RELEASES_FILE;
if(releaseFile&&!courseRosterPath)throw Error('HANDOUT67_CONFIRMED_RELEASES_ROSTER_REQUIRED');
let lastReleaseError;
function releasedRoster(activity){
  if(!releaseFile||!confirmedActivities.includes(activity))return null;
  try{
    const releases=readConfirmedCourseReleases(releaseFile);
    lastReleaseError=undefined;
    return confirmedCourseRoster(lesson5CourseRoster(),releases,activity);
  }catch{
    if(!lastReleaseError)console.error('Handout67: HANDOUT67_CONFIRMED_RELEASES_UNAVAILABLE');
    lastReleaseError=true;
    return null;
  }
}
const automaticPractice=process.env.HANDOUT67_VERIFIED_PRACTICE==='1';
if(automaticPractice&&(!courseRosterPath||!releaseFile))throw Error('COURSE_PRACTICE_CONFIG_REQUIRED');
const existingReleaseClasses=new Map();
for(const activity of confirmedActivities){
  if(!lessons[activity]||(!releaseFile&&(activity!=='lesson7'||!lesson7Scope.length)))continue;
  const {classes,defaultClass}=lessons[activity];
  existingReleaseClasses.set(activity,classes||settings.classes);
  Object.defineProperties(lessons[activity],{
    classes:{enumerable:true,get:()=>[...new Set([...existingReleaseClasses.get(activity),...(automaticPractice?lesson5CourseRoster()?.refs||[]:[]),
      ...(activity==='lesson7'?lesson7CourseRoster()?.refs||[]:[]),...(releasedRoster(activity)?.refs||[])])]},
    defaultClass:{enumerable:true,get(){return this.classes.includes(defaultClass)?defaultClass:this.classes[0];}},
  });
}
const fashionAccess=fashionScope(process.env.HANDOUT67_FASHION_COURSE_SCOPE,settings.classes,lesson5CourseRoster);
if(fashionAccess.enabled&&(!courseRosterPath||!lessons.lesson8||!lessons.lesson9))throw Error('FASHION_COURSE_SCOPE_INVALID');
const fashionCourseRoster=fashionAccess.read;
const historicalFashion=[...(lessons.lesson9?.classes||[])];
if(fashionAccess.all){
  useCourseClasses(lessons.lesson9,fashionCourseRoster);
  if(!lesson8CourseOutlines) useCourseClasses(lessons.lesson8,fashionCourseRoster);
}
let q51CurrentRoster;
const subjectActive=process.env.HANDOUT67_SUBJECT_CHOICES==='1';
const livingActive=livingShareEnabled(lessons[LIVING_IDEAS]);
if((lessons[LIVING_IDEAS]||lessons[LIVING_OUTLINE])&&(!livingActive||!lessons[LIVING_OUTLINE]))
  throw Error('PRACTICE02_LESSON_INCOMPLETE');
const q51Activities=[PRACTICE01_IDEAS,'practice01-outline',...(livingActive?[LIVING_IDEAS,LIVING_OUTLINE]:[])];
const q51CourseScope=(process.env.HANDOUT67_Q51_COURSE_SCOPE||'').split(',').map(ref=>ref.trim()).filter(Boolean);
const allK67Q51=q51CourseScope.length===1&&q51CourseScope[0]==='*';
if((!allK67Q51&&q51CourseScope.some(ref=>!/^IC[0-9]+$/.test(ref)))||new Set(q51CourseScope).size!==q51CourseScope.length||
   q51CourseScope.length&&(!courseRosterPath||q51Activities.some(activity=>!lessons[activity])))
  throw Error('Q51_COURSE_SCOPE_INVALID');
if(q51CourseScope.length){
  const allowed=new Set(q51CourseScope);
  const available=()=>lesson5CourseRoster()?.classes.filter(row=>
    !row.erpPracticeId&&(allK67Q51?/^IC[0-9]+$/.test(row.classRef):allowed.has(row.classRef)))??null;
  for(const activity of q51Activities){
    Object.defineProperty(lessons[activity],'classes',{enumerable:true,
      get:()=>allK67Q51?(available()?.map(row=>row.classRef)??[]):q51CourseScope});
  }
  q51CurrentRoster=available;
}
const roster=async(activity,scope,onlyClassRef)=>{
  if(q51CurrentRoster&&q51Activities.includes(activity)){
    const current=q51CurrentRoster();
    if(!current)throw Object.assign(new Error('ROSTER_UNAVAILABLE'),{status:503});
    return current;
  }
  if(activity==='lesson4'&&lesson4CourseOutlines){
    const current=lesson5CourseRoster();
    if(!current)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
    const legacy=await staticRoster(activity,scope).catch(()=>[]);
    return mergeCourseMembers(current,legacy,settings.classes,current);
  }
  if(activity==='lesson8'&&lesson8CourseOutlines)return outlineCourseRoster();
  if(activity==='lesson8'&&fashionAccess.enabled){
    const snapshot=fashionCourseRoster();
    if(!snapshot)throw Object.assign(new Error('ROSTER_UNAVAILABLE'),{status:503});
    return snapshot.classes;
  }
  if(activity==='lesson9'&&fashionAccess.enabled){
    const current=fashionCourseRoster();
    if(!current)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
    // For a live class the historical list cannot add members. Avoid a
    // remote legacy lookup on each save, including empty active classes.
    if(onlyClassRef&&fashionAccess.all&&lesson5CourseRoster()?.refs.includes(onlyClassRef))
      return current.classes;
    const legacy=await staticRoster(activity,scope).catch(error=>{if(!current)throw error;return [];});
    if(fashionAccess.all)return mergeCourseMembers(current,legacy,historicalFashion,lesson5CourseRoster());
    const combined=new Map(legacy.map(row=>[row.classRef,row]));
    for(const row of current?.classes||[]){
      const former=combined.get(row.classRef)?.students||[];
      const seen=new Set(row.students.map(s=>s.studentRef));
      combined.set(row.classRef,{...row,students:[...row.students,...former.filter(s=>!seen.has(s.studentRef))]});
    }
    return [...combined.values()];
  }
  if(automaticPractice&&existingReleaseClasses.has(activity)){
    const current=lesson5CourseRoster();
    if(!current)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
    if(onlyClassRef&&current.refs.includes(onlyClassRef))return current.classes;
    const historic=existingReleaseClasses.get(activity);
    const legacy=historic.some(ref=>!current.refs.includes(ref))?await staticRoster(activity,scope):[];
    return mergeCourseMembers(current,legacy,historic,current);
  }
  if(existingReleaseClasses.has(activity)){
    const current=activity==='lesson7'?lesson7CourseRoster()?.classes||[]:[];
    const published=releasedRoster(activity)?.classes||[];
    const legacy=(await staticRoster(activity,scope)).filter(row=>existingReleaseClasses.get(activity).includes(row.classRef));
    const combined=new Map(legacy.map(row=>[row.classRef,row]));
    for(const row of [...current,...published]){
      const previous=combined.get(row.classRef)?.students||[];
      const currentRefs=new Set(row.students.map(student=>student.studentRef));
      combined.set(row.classRef,{...row,students:[...row.students,...previous.filter(student=>!currentRefs.has(student.studentRef))]});
    }
    return [...combined.values()];
  }
  if(activity==='lesson6'&&courseRosterPath){
    const current=lesson5CourseRoster();
    if(!current)throw Object.assign(new Error('ROSTER_UNAVAILABLE'),{status:503});
    return current.classes;
  }
  const snapshot=activity==='lesson5'?lesson5CourseRoster():null;
  if(activity==='lesson5'&&courseRosterPath&&!snapshot)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
  return snapshot?snapshot.classes:staticRoster(activity,scope);
};
const legacyFashionClasses=fashionAccess.enabled?(process.env.HANDOUT67_FASHION_LEGACY_CLASSES||'').split(',').filter(Boolean):null;
if(legacyFashionClasses?.some(ref=>!historicalFashion.includes(ref)))throw Error('FASHION_COURSE_SCOPE_INVALID');
const writingEntryKey=process.env.HANDOUT67_WRITING_ENTRY_KEY_FILE?
  fs.readFileSync(process.env.HANDOUT67_WRITING_ENTRY_KEY_FILE,'utf8').trim():null;
if((subjectActive||livingActive||lesson4ShareEnabled(lessons.lesson4)||lesson6ShareEnabled(lessons.lesson6)||fashionShareEnabled(lessons.lesson8)||practice01ShareEnabled(lessons[PRACTICE01_IDEAS])||lessons['practice01-outline'])&&(!writingEntryKey||writingEntryKey.length<32||
  [settings.internalSecret,settings.secret].includes(writingEntryKey)))throw Error('WRITING_ENTRY_CONFIG_REQUIRED');
const q51GuidedClasses=(process.env.HANDOUT67_Q51_GUIDED_CLASSES||'').split(',').map(value=>value.trim()).filter(Boolean);
if(automaticPractice&&(!writingEntryKey||writingEntryKey.length<32))throw Error('WRITING_ENTRY_CONFIG_REQUIRED');
const service=createService({store,roster,courseSnapshot:automaticPractice?lesson5CourseRoster:null,lesson5Snapshot:courseRosterPath?lesson5CourseRoster:null,lesson9Snapshot:fashionAccess.enabled?lesson5CourseRoster:undefined,practiceReader:(activity,url)=>[LIVING_IDEAS,PRACTICE01_IDEAS].includes(activity)?readQ51Share(url):readSpeakingShare(url),secret:settings.secret,renderJob,lessons,q51GuidedClasses,
  fashionHomeworkImport:process.env.HANDOUT67_LESSON9_HOMEWORK==='1',legacyFashionClasses,
  lesson5HomeworkImport:process.env.HANDOUT67_LESSON5_HOMEWORK==='1',
  lesson7HomeworkImport:process.env.HANDOUT67_LESSON7_HOMEWORK==='1',lesson7CanOpen:lesson7Scope.length>0||!!releaseFile,retryDelays:[0,5000,15000]});
// Không có pump gọi AI nền; n8n phải chờ endpoint xử lý mỗi attempt để giữ trần chung.
const callAI=gatewayAdapter(settings);
const processor=createProcessor({service,callAI,onError:code=>console.error('Handout67: '+code)});
if(nativeDispatch) {
  const capacity=Number(process.env.HANDOUT67_NATIVE_CAPACITY||1);
  wake=createNativeDispatch({
    service,processor,capacity,
    async hasWork() {
      const data=await pool.query(`SELECT 1 FROM handout67.session s
        CROSS JOIN LATERAL jsonb_array_elements(s.payload->'jobs') j
        WHERE (j->>'status'='queued' AND COALESCE((j->>'nextAttemptAt')::bigint,0)<=$1)
          OR (j->>'status'='leased' AND COALESCE((j->>'leaseUntil')::bigint,0)<=$1) LIMIT 1`,[Date.now()]);
      return data.rowCount>0;
    },
    onReceipt:receipt=>console.log(JSON.stringify({event:'handout67_native_receipt',...receipt})),
    onError:(error,detail)=>{
      const code=/^HANDOUT67_[A-Z0-9_]+$/.test(error?.message??'')?error.message:'HANDOUT67_NATIVE_FAILED';
      const candidate=error?.code??error?.cause?.code;
      const sqlState=/^(?:[0-9]{2}|[A-Z]{2})[0-9A-Z]{3}$/.test(candidate??'')?candidate:undefined;
      console.error(JSON.stringify({event:'handout67_native_error',code,sqlState,...detail}));
    }
  });
}
const practice01Share=practice01ShareEnabled(lessons[PRACTICE01_IDEAS]);
const q51ShareKeyFile=process.env.HANDOUT67_Q51_SHARE_READER_KEY_FILE;
const readQ51Share=practice01Share||livingActive||subjectActive?createPractice01ShareClient({
  endpoint:process.env.HANDOUT67_Q51_SHARE_READER_URL,
  key:q51ShareKeyFile?fs.readFileSync(q51ShareKeyFile,'utf8').trim():undefined,
}):null;
import {createSubjectService} from './subject-choices-service.mjs';
import {createSubjectWorker} from './subject-choices-worker.mjs';
const subjectService=subjectActive?createSubjectService({store,readShare:readQ51Share}):null;
const shareWorkers=[
 subjectActive&&createSubjectWorker({store,readShare:readQ51Share,callAI}),
 livingActive&&createLesson4ShareWorker({store,readShare:readQ51Share,analyze:livingShareAnalyzer(callAI),
   starterUrl:LIVING_STARTER,activity:LIVING_IDEAS,verify:verifyLivingConversation,recognizerVersion:'living-alone-evidence-v1'}),
 practice01Share&&createLesson4ShareWorker({store,readShare:readQ51Share,analyze:practice01ShareAnalyzer(callAI),
   starterUrl:PRACTICE01_STARTER,activity:PRACTICE01_IDEAS,verify:verifyPractice01Conversation,recognizerVersion:PRACTICE01_RECOGNIZER_VERSION}),
 fashionShareEnabled(lessons.lesson8)&&createLesson4ShareWorker({store,readShare:readSpeakingShare,analyze:fashionShareAnalyzer(callAI),
   activity:'lesson8',verify:verifyFashionConversation,recognizerVersion:FASHION_RECOGNIZER_VERSION}),
 lesson4ShareEnabled(lessons.lesson4)&&createLesson4ShareWorker({store,readShare:readSpeakingShare,analyze:lesson4ShareAnalyzer(callAI)}),
 lesson6ShareEnabled(lessons.lesson6)&&createLesson4ShareWorker({store,readShare:readSpeakingShare,analyze:lesson6ShareAnalyzer(callAI),
  activity:'lesson6',verify:verifyLesson6Conversation,recognizerVersion:LESSON6_RECOGNIZER_VERSION}),
].filter(Boolean);
let shareWorking=false;
async function checkShare(){
  if(shareWorking)return;
  shareWorking=true;
  try{
    for(const worker of shareWorkers)await worker().catch(()=>console.error('Handout67: WRITING_SHARE_WORKER_FAILED'));
  }
  finally{shareWorking=false;}
}
const shareTimer=shareWorkers.length?setInterval(checkShare,2000):null;
shareTimer?.unref();
// Grant hiện có thuộc Handout67. Chỉ Lesson 5 nhận thêm grant đã đối soát từ roster khóa 67.
const oauth=new OAuth2Client();
oauth.transporter.defaults={...oauth.transporter.defaults,timeout:5000};
const registry=()=>{
  const value=JSON.parse(fs.readFileSync(settings.teacherFile,'utf8'));
  const lesson5Registry=lesson5TeacherRegistry(validateTeacherRegistry(value,settings.classes),lesson5CourseRoster());
  const lesson4Registry=lesson5TeacherRegistry(lesson5Registry,lesson4CourseOutlines?lesson5CourseRoster():null,'lesson4');
  const lesson6Registry=lesson5TeacherRegistry(lesson4Registry,lesson6CourseOutlines?lesson5CourseRoster():null,'lesson6');
  const lesson7Registry=lesson5TeacherRegistry(lesson6Registry,lesson7CourseRoster(),'lesson7');
  const fashion=fashionCourseRoster();
  const lesson8Registry=lesson5TeacherRegistry(lesson7Registry,lesson8CourseOutlines?lesson5CourseRoster():fashion,'lesson8');
  let registry=lesson5TeacherRegistry(lesson8Registry,fashion,'lesson9');
  for(const activity of confirmedActivities){
    registry=lesson5TeacherRegistry(registry,releasedRoster(activity),activity);
  }
  return registry;
};
if(settings.teacherFile)registry();
const teacher=settings.teacherFile?createTeacher({db:pool,store,roster,registry,lessons,classroomLesson4Roster,classroomLesson6Roster,classroomLesson8Roster,secret:settings.teacherSecret,verifyGoogleToken:async(token,audience)=>(await oauth.verifyIdToken({idToken:token,audience})).getPayload()}):null;
const ssoUrl=process.env.HANDOUT67_TEACHER_SSO_URL,ssoKeyFile=process.env.HANDOUT67_TEACHER_SSO_KEY_FILE;
if(Boolean(ssoUrl)!==Boolean(ssoKeyFile))throw Error('SSO_CONSUMER_CONFIG_REQUIRED');
const ssoBootstrapKey=ssoKeyFile?fs.readFileSync(ssoKeyFile,'utf8').trim():null;
const verifySharedTeacher=ssoUrl?createSharedTeacherVerifier({url:ssoUrl,key:ssoBootstrapKey}):null;
const server=createApi({service,fastFoodChain:process.env.HANDOUT67_FAST_FOOD_CHAIN==='1',subjectService,teacher,processor,...settings,verifySharedTeacher,ssoBootstrapKey,writingEntryKey,
  nativeWake:nativeDispatch?wake.request:null,legacyWakeSecret:settings.wakeSecret,
  onLesson7Transfer:receipt=>console.log(JSON.stringify({event:'handout67_lesson7_transfer',...receipt}))});
let sweeping=false,cleaning=false;
async function sweep(){if(sweeping)return;sweeping=true;try{await service.sweep();}catch{console.error('Handout67: chưa kiểm được thời hạn lượt chấm.');}finally{sweeping=false;}}
async function cleanup(){
  if(cleaning)return;cleaning=true;
  try{for(let i=0;i<20;i++){const removed=await store.audit.cleanup(Date.now(),100);if(!removed)break;}}
  catch{console.error('Handout67: chưa dọn được nhật ký hết hạn; dữ liệu vẫn giữ.');}
  finally{cleaning=false;}
}
const sweepTimer=setInterval(sweep,15000),cleanupTimer=setInterval(cleanup,3600000);
sweepTimer.unref();cleanupTimer.unref();void sweep();void cleanup();
void wake.tick();
server.listen(settings.port,'0.0.0.0',()=>console.log('Handout Writing 67 đã sẵn sàng nhận HTTP.'));
let closing=false;
async function stop(){
  if(closing)return;
  closing=true;
  clearInterval(sweepTimer);clearInterval(cleanupTimer);clearInterval(shareTimer);
  setTimeout(()=>process.exit(1),210000).unref();
  const drained=wake.close();
  server.close(async()=>{await drained;processor.close();await pool.end();process.exit(0);});
}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
