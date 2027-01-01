import {directEvidence} from './delivery67.mjs';
/**
 * Khởi tạo hàng Docs riêng từ cấu hình private. Bản thử chỉ chấp nhận danh sách
 * hồ sơ giả được ghim; đường Classroom thật dùng owner V1 và không tự bật.
 * Token lấy trong bộ nhớ, không ghi log. Lỗi Google không chặn lưu bài trên SQL.
 */
import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {OAuth2Client} from 'google-auth-library';
import {createGoogleDocsAccount,createGoogleDocsTokenProvider} from '../google-docs-write/google.js';
import {WebGradingError} from './web-grader.js';
import {createReading67GoogleDocs,locateReading67Homework,planReading67HomeworkWrite} from './web-homework-docs.js';
import {createReading67HomeworkOwner} from './web-homework-owner.js';
import {createReading67Homework} from './web-homework.js';
import {createHomeworkSharedStatusWriter} from './web-homework-shared-writer.js';
import {loadHomeworkSharedDocs} from './web-homework-shared-config.js';
import {createReading67CtaRegistrar,waitForReading67Cta} from './web-homework-cta.js';
import {createReading67OwnerEntry} from './web-owner-entry.js';
import {createClassroomHomework} from './web-classroom-homework.js';
import {classroomHomeworkDocs,createClassroomHomeworkSource,withClassroomHomeworkFallback} from './web-classroom-homework-source.js';
import {docsAccountEmails} from '../google-docs-write/google.js';
import {createClassroomMappingAuthority} from './classroom-mapping-authority.js';
import {createReading67Postgres} from './web-postgres.js';
import {publisherFromEnv,verifyClassroomCopy} from './cta-confirmation-client.js';
const run=promisify(execFile);
const fail=code=>{throw new WebGradingError(code,403);};

async function classroomAuth(path,role){
 const credentials=JSON.parse(await fs.readFile(path,'utf8'));
 const getToken=createGoogleDocsTokenProvider({credentials});
 const account=createGoogleDocsAccount({role,getToken});
 return {async getAccessToken(){await account.ensureIdentity(()=>{});return getToken();}};
}

export async function createReading67HomeworkRuntime({config,db,content,identity,ownerSource,verifyGoogle,contract,resultSummary,progressText,completionText,managedCodes=[],sharedDocs}){
 const locate=(d,b)=>locateReading67Homework(d,b,contract),planWrite=(d,b,j)=>planReading67HomeworkWrite(d,b,j,contract);
 const metadata={code:content.code,version:content.version,homeworkLesson:config.homeworkLesson,...(content.practice?{practiceRequired:true}:{})};
 let auth;
 if(config.googleAuth.kind==='command'){
  let cached,until=0;
  auth={async getAccessToken(){if(Date.now()<until)return cached;const result=await run(config.googleAuth.command,config.googleAuth.args,{timeout:25000,maxBuffer:65536,windowsHide:true});cached=JSON.parse(result.stdout).token;if(typeof cached!=='string'||cached.length<20)throw Error('DOC_AUTH_UNAVAILABLE');until=Date.now()+45*60000;return cached;}};
 }else if(config.googleAuth.kind==='oauth-file'){
  const value=JSON.parse(await fs.readFile(config.googleAuth.path,'utf8'));
  auth=new OAuth2Client(value.client_id,value.client_secret);auth.setCredentials({refresh_token:value.refresh_token});
 }else throw Error('DOC_AUTH_CONFIG_REQUIRED');
 const docs=createReading67GoogleDocs(auth);
 const adminKey=(await fs.readFile(config.adminKeyFile,'utf8')).trim();if(adminKey.length<32)throw Error('CTA_ADMIN_KEY_REQUIRED');
 let owner;
 if(config.owner.kind==='explicit_test_fixture'){
  const fixture=JSON.parse(await fs.readFile(config.owner.path,'utf8'));
  if(fixture.mode!=='explicit_test_fixture'||fixture.code!==content.code||fixture.version!==content.version||fixture.homeworkLesson!==config.homeworkLesson)throw Error('DOC_FIXTURE_INVALID');
  const targets=fixture.targets;
  if(!Array.isArray(targets)||!targets.length||new Set(targets.map(t=>t.documentId)).size!==targets.length)throw Error('DOC_FIXTURE_INVALID');
  async function verify(target){
   const expected=targets.find(t=>t.classId===target.classId&&t.studentRef===target.studentRef);
   if(!expected||Object.keys(expected).filter(k=>k!=='googleUserId').some(k=>target[k]!==expected[k])||(target.googleUserId&&target.googleUserId!==expected.googleUserId))fail('DOC_IDENTITY_MISMATCH');
   const doc=await docs.read(expected.documentId);locate(doc,{document_id:expected.documentId,tab_id:expected.tabId,code:content.code});
   return {...expected,sourceMode:'explicit_test_fixture'};
  }
  owner={verify,async resolve(scope,cached){
   const target=targets.find(t=>t.classId===scope.courseId&&t.studentRef===scope.ownerId&&t.code===scope.code&&t.version===scope.version);
   if(!target)throw new WebGradingError('HOMEWORK_NOT_FOUND',409);
   return verify(cached||target);
  },async resolveClassroom(input){
   const matching=targets.filter(t=>t.courseId===input.courseId&&t.googleUserId===input.googleUserId);
   if(matching.length!==1)fail('OWNER_MISMATCH');return matching[0];
  }};
 }else if(config.owner.kind==='http')owner=createReading67HomeworkOwner({url:config.owner.url,key:(await fs.readFile(config.owner.keyFile,'utf8')).trim(),auth,docs,metadata,ownerSource,locate,
  checkLegacyOwner:config.classroomHomework?.enabled===true?target=>legacySource.checkLegacyOwner(target,issuedLink):undefined});
 else throw Error('DOC_OWNER_CONFIG_REQUIRED');
 let classroomHomework,mappingDb,classroomSharedDocs;
 let legacySource;
 async function issuedLink(target){
  if(!target.tabId&&!target.lookupIssuedTab)return null;
  const {rows}=await db.query(`SELECT b.target,j.payload FROM reading_listening67.web_homework_binding b
   JOIN reading_listening67.web_homework_job j ON j.binding_id=b.id AND j.kind='cta' AND j.sequence=0
   AND j.status='verified' AND j.verified_at IS NOT NULL
   WHERE b.owner_id=$1 AND b.course_id=$2 AND b.assignment_code=$3 AND b.content_version=$4`,
   [target.studentRef,target.classId,metadata.code,metadata.version]);
  if(rows.length!==1)return null;
  const {target:bound,payload}=rows[0];
  if(target.lookupIssuedTab&&!target.tabId)target.tabId=bound?.tabId;
  const keys=['studentRef','classId','code','version','courseId','courseWorkId','submissionId','documentId','tabId'];
  if(keys.some(k=>!target[k]||bound?.[k]!==target[k])||bound.googleUserId!==target.googleUserId||
     payload?.code!==metadata.code||payload.version!==metadata.version||payload.url!==homework.entryUrl)return null;
  await ownerEntry?.refresh?.();
  const expected=ownerEntry?.url(payload.url,{ownerId:target.studentRef,courseId:target.classId,
    code:metadata.code,version:metadata.version},target);
  if(!expected||expected===payload.url)return null;
  const link=new URL(expected);
  return link.searchParams.get('documentId')===target.documentId?expected:null;
 }
 let classroomDocs=docs;
 if(config.classroomHomework?.enabled===true){
  if(typeof verifyGoogle!=='function'||!config.classroomHomework.mappingConnectionFile)
   throw Error('CLASSROOM_HOMEWORK_AUTH_REQUIRED');
  const tables=await db.query(`SELECT to_regclass('reading_listening67.web_classroom_homework_assignment') AS assignment,
    to_regclass('reading_listening67.web_classroom_homework_challenge') AS challenge,
    to_regclass('reading_listening67.web_classroom_homework_session') AS session`);
  if(!tables.rows[0]?.assignment||!tables.rows[0].challenge||!tables.rows[0].session)
   throw Error('CLASSROOM_HOMEWORK_MIGRATION_REQUIRED');
  mappingDb=createReading67Postgres({
   connectionString:(await fs.readFile(config.classroomHomework.mappingConnectionFile,'utf8')).trim(),max:2,
  });
  const authority=createClassroomMappingAuthority({pool:mappingDb});
  let source;
  try {
   await authority.ready();
   const {sourceCredentialsFile,fallbackSourceCredentialsFile,sharedDocsConfigFile}=config.classroomHomework;
   if(fallbackSourceCredentialsFile&&(!sourceCredentialsFile||fallbackSourceCredentialsFile===sourceCredentialsFile))
    throw Error('CLASSROOM_HOMEWORK_READ_ACCOUNTS_INVALID');
   classroomSharedDocs=await loadHomeworkSharedDocs(sharedDocsConfigFile,db);
   const primary=sourceCredentialsFile?await classroomAuth(sourceCredentialsFile,'primary'):auth;
   const fallback=fallbackSourceCredentialsFile?await classroomAuth(fallbackSourceCredentialsFile,'fallback'):null;
   const primaryDocs=createReading67GoogleDocs(primary);
   const fallbackDocs=fallback?createReading67GoogleDocs(fallback):null;
   classroomDocs=classroomHomeworkDocs(primaryDocs,fallbackDocs);
   const reader=(sourceAuth,sourceDocs)=>createClassroomHomeworkSource({
    auth:sourceAuth,docs:sourceDocs,locate,metadata,authority,
    allowReadOnlyCopy:Boolean(classroomSharedDocs),
    submittedReopenCourseIds:config.classroomHomework.submittedReopenCourseIds,
    submittedOwnerEmails:Object.values(docsAccountEmails),
   });
   source=withClassroomHomeworkFallback(reader(primary,primaryDocs),
    fallback?reader(fallback,fallbackDocs):null,event=>console.log(JSON.stringify({...event,assignmentCode:metadata.code})));
  }catch(error){await classroomSharedDocs?.close();await mappingDb.close();throw error;}
  classroomHomework=createClassroomHomework({db,source,metadata,verifyGoogle,readOnly:config.classroomHomework.readOnly,
   writeScopes:config.classroomHomework.writeScopes,
   log:event=>console.log(JSON.stringify(event)),
  });
  legacySource=source;
  const legacyOwner=owner;
  owner={...legacyOwner,
   verify:target=>classroomHomework.isScope(target?.classId)?classroomHomework.verify(target):legacyOwner.verify(target),
   resolve:(scope,cached,options)=>classroomHomework.isScope(scope.courseId)
    ?classroomHomework.verify(cached):legacyOwner.resolve(scope,cached,options),
  };
 }
 const ownerEntry=createReading67OwnerEntry({db,identity,ownerSource,metadata,policy:config.ownerEntry});
 if(ownerEntry&&config.owner.kind==='http'&&legacySource){
  ownerEntry.delivery=directEvidence({db,metadata,issuedLink,docs,locate,
   verify:t=>owner.resolve({courseId:t.classId,ownerId:t.studentRef,code:t.code,version:t.version},t,{deferDocumentCheck:true})});
 }
 const product=content.code.startsWith('67-listening-')?'listening-homework':'reading-homework';
 const sharedWriter=sharedDocs&&createHomeworkSharedStatusWriter({db,product,managedCodes,...sharedDocs});
 const classroomWriter=classroomSharedDocs&&createHomeworkSharedStatusWriter({db,product,...classroomSharedDocs});
 const homework=createReading67Homework({db,metadata,pageBase:config.pageBase,owner,docs,planWrite,resultSummary,progressText,completionText,managedCodes,ownerEntry,classroomHomework,classroomDocs,
  selectClassroomWriter:classroomWriter?s=>classroomSharedDocs.applies(s.courseId.split('-')[1])?classroomWriter:null:undefined,
  selectSharedStatusWriter:sharedWriter?s=>!classroomHomework?.isScope(s.courseId)&&sharedDocs.applies(s.courseId)?sharedWriter:null:undefined});
 const publishPending=config.owner.kind==='http'&&ownerEntry?publisherFromEnv(process.env,{product,docs,planWrite}):null;
 let stopped=false,running=null,timer;
 async function tick(){if(stopped)return;running=homework.once();try{await running;}catch(error){console.error(JSON.stringify({event:'reading67_homework_error',code:error.code||'DOC_RETRY'}));}finally{running=null;if(!stopped)timer=setTimeout(tick,500);}}
 const registerClassroomCopy=classroomHomework&&async function registerClassroomCopy(event){
  const {target,scope}=await classroomHomework.bindCopy(event,homework.register);
  if(event.check_only){
   await homework.inspectClassroomCta(scope,target);
   return {documentId:target.documentId,assignmentCode:metadata.code,version:metadata.version,status:'eligible'};
  }
  const receipt=await waitForReading67Cta({scope,event,tabId:target.tabId,homework,metadata,docs:classroomDocs,planWrite});
  return {...receipt,version:metadata.version};
 };
 return {homework,docs,owner,ownerEntry,classroomHomework,registerClassroomCopy,adminKey,registerCta:createReading67CtaRegistrar({homework,owner,docs,identity,metadata,locate,planWrite,ownerEntry,publishPending,
  verifyClassroomCopy:verifyClassroomCopy(auth)}),start(){tick();},async close(){stopped=true;clearTimeout(timer);await running;await Promise.all([mappingDb?.close(),classroomSharedDocs?.close()]);},mode:config.owner.kind};
}
