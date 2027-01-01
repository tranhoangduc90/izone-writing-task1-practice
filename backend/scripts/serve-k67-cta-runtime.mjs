import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { OAuth2Client } from 'google-auth-library';
import { Pool } from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClassroomReadOnlyClient, createGoogleDocsReadOnlyAuth } from '../src/reading-listening67/classroom-cta-google.js';
import { startBudgetObserver } from '../src/reading-listening67/google-shared-budget.js';
import { createCtaGoogleFetch, createCtaGoogleQuotaStore, ctaGoogleIdentity } from '../src/reading-listening67/classroom-cta-google-quota.js';
import { createK67InternalClient, createK67MappingReader, createK67PortalClient, createK67SpeakingClient, createK67WritingSocketClient } from '../src/reading-listening67/classroom-cta-clients.js';
import { createAutomaticCtaScope } from '../src/reading-listening67/classroom-cta-cohorts.js';
import { createK56ClassReader, createK67ClassReader, withK67EnrollmentCheck } from '../src/reading-listening67/classroom-cta-scope.js';
import { createPausedLearnerReader } from '../src/reading-listening67/classroom-cta-discovery.js';
import { createK67CtaStack } from '../src/reading-listening67/classroom-cta-stack.js';
import { createConfirmationInspector } from '../src/reading-listening67/classroom-cta-confirmation.js';
import { createCtaCadence } from '../src/reading-listening67/classroom-cta-cadence.js';
import { createCtaActivation } from '../src/reading-listening67/classroom-cta-activation.js';
import { createCtaActivationStore } from '../src/reading-listening67/classroom-cta-activation-store.js';
import { createK67NativeStore } from '../src/reading-listening67/classroom-cta-native-store.js';
import { loadDeliveryJournal } from '../src/reading-listening67/classroom-cta-delivery.mjs';
import { createAutomaticClassroomCtaScan, writingIsolationMode } from '../src/reading-listening67/classroom-cta-automatic.js';
import { createWritingHomeworkCatalog } from '../src/reading-listening67/classroom-cta-writing-homework.js';
import { createSpeakingCtaInventoryAdapter } from '../src/reading-listening67/classroom-cta-speaking-inventory.js';
import { createClassroomMappingAuthority } from '../src/reading-listening67/classroom-mapping-authority.js';
import { createNativeHomeworkCtaAdapter, createScheduledHomeworkRegistrar } from '../src/reading-listening67/classroom-cta-native-homework.js';
import { createClassroomReleaseObservation } from '../src/reading-listening67/classroom-cta-release-observation.js';
import { createPracticeCtaInventoryAdapter } from '../src/reading-listening67/classroom-cta-native-practice.js';
import { createClassroomCtaDocumentLock } from '../src/reading-listening67/classroom-cta-pipeline.js';
import { createPracticeMappingAuthority } from '../src/reading-listening67/classroom-practice-mapping.js';
import { createPracticeWriter } from '../src/reading-listening67/classroom-practice-writer.js';
import { createGoogleDocsAccount, createGoogleDocsTokenProvider, docsAccountEmails } from '../src/google-docs-write/google.js';
import { createPracticeVerifier } from '../src/reading-listening67/classroom-practice-verifier.js';
import { createReading67GoogleDocs } from '../src/reading-listening67/web-homework-docs.js';
import { verifyClassroomCopy } from '../src/reading-listening67/cta-confirmation-client.js';
import { createK67CtaHttp, createK67CtaWorkSignal, startK67CtaLoops } from '../src/reading-listening67/classroom-cta-http.js';
import { createK67WritingRegistry } from '../src/reading-listening67/classroom-cta-writing.js';
import { createSharedTeacherVerifier } from '../src/teacher-sso/consumer.js';

if (!process.env.K67_CTA_RUNTIME_CONFIG) throw Error('CTA_RUNTIME_CONFIG_MISSING');
const config = JSON.parse(readFileSync(process.env.K67_CTA_RUNTIME_CONFIG, 'utf8'));
const secret = path => readFileSync(path, 'utf8').trim();
const releaseRevision = process.env.K67_CTA_RUNTIME_REVISION;
const runtimeVersion = /^[a-f0-9]{40}$/.test(releaseRevision || '') ? releaseRevision : undefined;
// Scanner startup safeguards. Keep this block self-contained for the single-file runtime mount.
import {connect as connectLocal} from 'node:net';
import {lstat as statLocal, unlink as unlinkLocal} from 'node:fs/promises';
import {getHeapStatistics} from 'node:v8';

async function openObserver(start, options) {
  try { return await start(options); }
  catch (error) {
    const {socketPath,log}=options;
    if (error.code!=='EADDRINUSE'||socketPath!=='/run/budget/docs.sock') throw error;
    await releaseOrphan(socketPath,error);
    log({stage:'shared_docs_socket_recovered'});
    return start(options);
  }
}

async function releaseOrphan(path,original) {
  const before=await statLocal(path);
  if(!before.isSocket()||before.uid!==process.getuid()||before.nlink!==1)throw original;
  // A successful connection, a timeout, or a permission error must preserve the endpoint.
  const refused=await new Promise(resolve=>{
    const peer=connectLocal(path);
    const done=result=>{peer.destroy();resolve(result);};
    peer.once('connect',()=>done(false));
    peer.once('error',err=>done(err.code==='ECONNREFUSED'));
    peer.setTimeout(1000,()=>done(false));
  });
  if(!refused)throw original;
  const after=await statLocal(path);
  if(!after.isSocket()||before.dev!==after.dev||before.ino!==after.ino||
     before.ctimeMs!==after.ctimeMs||after.nlink!==1||before.uid!==after.uid)throw original;
  await unlinkLocal(path);
}

function memorySample() {
  const {rss,heapUsed,external,arrayBuffers}=process.memoryUsage();
  const read=name=>{
    try {
      const x=Number(readFileSync('/sys/fs/cgroup/'+name,'utf8'));
      return Number.isSafeInteger(x)&&x>=0?x:null;
    } catch {return null;}
  };
  return {stage:'scanner_memory',rss,heapUsed,external,arrayBuffers,
    heapLimit:getHeapStatistics().heap_size_limit,limit:read('memory.max'),
    current:read('memory.current'),peak:read('memory.peak')};
}

// Only background template reads share this queue. Don't queue interactive traffic or writes.
function limitTemplateReads(pressure) {
  let active=0;
  const queue=[];
  function pump(){
    while(queue.length && (active===0 || (active<2 && !pressure()))){
      const {read,resolve,reject}=queue.shift();
      active++;
      Promise.resolve().then(read).then(resolve,reject).finally(()=>{active--;pump();});
    }
  }
  return read=>new Promise((resolve,reject)=>{queue.push({read,resolve,reject});pump();});
}
// End scanner startup safeguards.

const log = event => console.log(JSON.stringify({ time: new Date().toISOString(), ...event, runtimeVersion }));
const id = /^[1-9][0-9]{0,19}$/;
if (!['127.0.0.1', '0.0.0.0'].includes(config.listenHost) || !Number.isInteger(config.listenPort)
  || config.listenPort < 1024 || config.listenPort > 65535 || !Number.isInteger(config.portal.databaseId)
  || (config.autoEnroll !== undefined && typeof config.autoEnroll !== 'boolean')
  || config.docsAccount !== 'ielts.izone@gmail.com' || typeof config.enabled !== 'boolean') throw Error('CTA_RUNTIME_CONFIGURATION_INVALID');

const automaticScan = config.automaticScan === undefined ? {} : config.automaticScan;
if (!automaticScan || typeof automaticScan !== 'object' || Array.isArray(automaticScan)
  || Object.entries(automaticScan).some(([key, value]) =>
    !['maxCourses', 'maxAssignments', 'maxCopies'].includes(key) || !Number.isSafeInteger(value) || value < 1)) {
  throw Error('CTA_AUTOMATIC_BUDGET_INVALID');
}

const activationEnabled = process.env.K67_CTA_ACTIVATION==='1';
// Probe lost TCP peers on the server even when the client namespace disappears.
// This affects only CTA connections. Healthy idle clients keep answering probes.
const pool = new Pool({ connectionString: secret(config.ctaDatabaseFile), max: 4, connectionTimeoutMillis: 4000,
  options: '-c tcp_keepalives_idle=60 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=3',
  application_name: 'k67-cta-' + process.pid + '-' + Date.now(),
});
const mappingPool = new Pool({ connectionString: secret(config.mappingDatabaseFile), max: 2, connectionTimeoutMillis: 4000 });
for (const connection of [pool, mappingPool]) connection.on('error', () => log({ stage: 'postgres', errorCode: 'CTA_DB_CONNECTION_LOST' }));
const getMappings = createK67MappingReader({ pool: mappingPool });
const resolveLegacyOwner = createClassroomMappingAuthority({pool:mappingPool}).learner;
function client(item, credentialHeader = 'authorization') {
  return createK67InternalClient({ origin: item.origin, token: secret(item.keyFile), credentialHeader,
    onRequest: ({ path, method }) => log({ stage: 'native_api', path, method }) });
}
const metabase = createK67PortalClient({
  origin: config.portal.origin,
  apiKey: config.portal.keyFile ? secret(config.portal.keyFile) : undefined,
  credentials: config.portal.sessionCredentialsFile ? JSON.parse(secret(config.portal.sessionCredentialsFile)) : undefined,
  credentialHeader: config.portal.credentialHeader,
  onRequest: ({ path, method }) => log({ stage: 'native_api', product: 'portal', path, method }),
});
const portalSql = `
SELECT JSON_OBJECT(
  'schemaVersion', 1, 'source', 'portal_erp_live',
  'observedAt', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ'),
  'count', COUNT(*),
  'classes', COALESCE(JSON_ARRAYAGG(JSON_OBJECT(
    'erpClassId', cc.id, 'classCode', cc.name, 'courseId', c.id,
    'courseShortName', c.short_name, 'status', cc.status,
    'classDeletedAt', cc.deleted_at, 'courseDeletedAt', c.deleted_at
  )), JSON_ARRAY())
) AS payload
FROM course_classes cc JOIN courses c ON c.id=cc.course_id
WHERE c.id=5 AND c.short_name='67' AND c.deleted_at IS NULL AND cc.deleted_at IS NULL AND cc.status='on_going'`;
const readClasses=createK67ClassReader(mappingPool);
const confirmClass=classId=>metabase('/api/dataset',{database:config.portal.databaseId,type:'native',
  native:{query:portalSql+' AND cc.id='+classId}});
const scopeStore=withK67EnrollmentCheck(createK67NativeStore({pool,runtimeVersion}),readClasses,confirmClass);
const quotaMode = process.env.K67_CTA_GOOGLE_QUOTA_MODE ?? 'off';
if (!['off', 'observe', 'guard'].includes(quotaMode)) throw Error('CTA_GOOGLE_QUOTA_MODE_INVALID');
const quotaContext = new AsyncLocalStorage();
const cadence=createCtaCadence(process.env.K67_CTA_CADENCE);
// Keep load shedding enabled during a schedule-only rollback.
const guardMode=process.env.K67_CTA_CLASSROOM_GUARD??'auto';
if(!['auto','on'].includes(guardMode))throw Error('CTA_CADENCE_GUARD_INVALID');
const shedBackground=!!cadence||guardMode==='on';
if(cadence&&!activationEnabled||shedBackground&&quotaMode!=='guard')throw Error('CTA_CADENCE_GUARD_REQUIRED');
const withReason=(details,action)=>quotaContext.run({...quotaContext.getStore(),...details},action);
const quotaStore = quotaMode === 'guard' ? createCtaGoogleQuotaStore({ pool }) : undefined;
// Begin quota startup gate.
async function waitForQuotaDatabase(store, sleep, emit) {
  let delayMs = 1000;
  for (;;) {
    try {
      await store.ready();
      return;
    } catch (error) {
      if (!['53300', 'EAI_AGAIN', 'ECONNREFUSED', '57P03'].includes(error?.code)) throw error;
      emit({ stage: 'cta_startup_wait', errorCode: error.code, delayMs });
      await sleep(delayMs);
      delayMs = Math.min(60000, delayMs * 2);
    }
  }
}
// End quota startup gate.
// Never wrap a scan, writer, observer or remote registration in this retry.
if (quotaStore) await waitForQuotaDatabase(quotaStore, sleep, log);

const traceGoogle = (url, options) => {
  const parsed = new URL(url);
  if (!['docs.googleapis.com', 'classroom.googleapis.com', 'www.googleapis.com'].includes(parsed.hostname)
    || parsed.protocol !== 'https:') throw Error('CTA_GOOGLE_DESTINATION_INVALID');
  log({ stage: 'google', product: parsed.hostname, method: options?.method || 'GET' });
  return fetch(url, { ...options, redirect: 'error' });
};
const sharedObserver=config.enabled&&quotaStore&&process.env.K67_SHARED_DOCS_SOCKET?
  await openObserver(startBudgetObserver,{pool,log,socketPath:process.env.K67_SHARED_DOCS_SOCKET,
    token:secret(process.env.K67_SHARED_DOCS_KEY_FILE)}):null;
const quotaTransport = (file, account, labels = {}) => quotaMode === 'off' ? traceGoogle : createCtaGoogleFetch({
  identity: ctaGoogleIdentity(JSON.parse(secret(file)), account),
  observeWrite:sharedObserver?.observe, quota: quotaStore, limits: config.googleQuotaLimits??(activationEnabled?{
    classroom:{read:{project:{limit:450},account:{limit:330}}},
    docs:{read:{project:{limit:200},account:{limit:48}},write:{project:{limit:100},account:{limit:30}}},
    drive:{read:{project:{limit:240},account:{limit:120}}},
  }:undefined),
  enforce: api=>!!quotaStore&&(quotaContext.getStore()?.automatic===true||shedBackground&&api==='classroom'),
  flow: ()=>quotaContext.getStore()?.automatic===true?'automatic_cta':'other',
  softPercent:shedBackground?70:100,
  priority:({api,requestType})=>api==='classroom'&&shedBackground&&(
    ['classes','membership','permission'].includes(requestType)||quotaContext.getStore()?.priority===true||
    !quotaContext.getStore()?.automatic&&requestType!=='copies'),
  context:()=>{
    const {runId,requestReason='scheduled_or_access',ageGroup}=quotaContext.getStore()??{};
    return {runId,requestReason,ageGroup};
  },
  log, ...labels,
});
function classroomReader(file, account, accountLabel, verifyFallbackScopes) {
  const transport = quotaMode === 'off' ? undefined : quotaTransport(file, account, { product: 'classroom', accountLabel });
  return createClassroomReadOnlyClient({ file, account, verifyFallbackScopes, fetcher: transport, fetchIdentity: transport,
    onRequest: transport ? undefined : () => log({ stage: 'google', product: 'classroom', account: accountLabel, method: 'GET' }),
  });
}
const fallbackEmail = 'tranhoangduc90@gmail.com';
const classroomGet = classroomReader(config.classroomOAuthFile, config.docsAccount, 'izone', false);
const classroomFallbackGet = config.classroomFallbackOAuthFile
  ? classroomReader(config.classroomFallbackOAuthFile, fallbackEmail, 'fallback', true) : undefined;
const docsFetch = quotaTransport(config.docsOAuthFile, config.docsAccount);
async function verifiedDocsAuth(file, account) {
  const credential = JSON.parse(secret(file));
  const auth = new OAuth2Client(credential.client_id ?? credential.clientId, credential.client_secret ?? credential.clientSecret);
  auth.setCredentials({ refresh_token: credential.refresh_token ?? credential.refreshToken });
  const access = await auth.getAccessToken();
  const identityFetch = quotaMode === 'off' ? fetch : docsFetch;
  const profile = await identityFetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { authorization: 'Bearer ' + access.token }, signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!profile.ok || (await profile.json()).user?.emailAddress !== account) throw Error('CTA_DOCS_ACCOUNT_MISMATCH');
  return auth;
}
const auth = await verifiedDocsAuth(config.docsOAuthFile, config.docsAccount);
if (config.classroomFallbackDocsOAuthFile && !classroomFallbackGet) throw Error('CTA_DOCS_FALLBACK_ACCOUNT_REQUIRED');
const fallbackDocsFetch = config.classroomFallbackDocsOAuthFile
  ? quotaTransport(config.classroomFallbackDocsOAuthFile, fallbackEmail) : undefined;
const fallbackDocsAuth = config.classroomFallbackDocsOAuthFile
  ? createGoogleDocsReadOnlyAuth({ file: config.classroomFallbackDocsOAuthFile, account: fallbackEmail,
    fetchIdentity: quotaMode === 'off' ? undefined : fallbackDocsFetch })
  : undefined;
if (fallbackDocsAuth) await fallbackDocsAuth.getAccessToken();
const docs = createReading67GoogleDocs(auth, { fetcher: docsFetch });
const verifyCopy = verifyClassroomCopy(auth, { fetcher: docsFetch });
const speakingApi = createK67SpeakingClient(client(config.speaking, 'x-speaking-worker-secret'));
const readingHomework = client(config.readingHomework);
const listeningHomework = client(config.listeningHomework);
const readingPractice = client(config.readingPractice, 'x-reading-admin');
const listeningPractice = client(config.listeningPractice, 'x-listening-admin');
const writingPool = config.writing?.enabled === true ? new Pool({
  connectionString: secret(config.writing.registryReadonlyFile), max: 1, connectionTimeoutMillis: 4000,
}) : null;
writingPool?.on('error', () => log({ stage: 'postgres', errorCode: 'CTA_WRITING_REGISTRY_CONNECTION_LOST' }));
function createWritingSubmit() {
  if (config.writing.socketPath) return createK67WritingSocketClient({ socketPath: config.writing.socketPath,
    token: secret(config.writing.keyFile), onRequest: ({ path, method }) => log({ stage: 'native_api', product: 'writing_homework', path, method }) });
  const send = client(config.writing, 'x-homework-cta-key');
  return event => send('/api/internal/classroom/register-cta', event);
}
const writingSubmit = writingPool && createWritingSubmit();
const autoFastFood = config.writing?.autoFastFood;
const autoWritingHomework = config.writing?.autoHomework;
function confirmationInspector(name) {
  const settings=({reading_homework:config.readingHomework,listening_homework:config.listeningHomework,
    reading_practice:config.readingPractice,listening_practice:config.listeningPractice})[name];
  return createConfirmationInspector({name,token:secret(settings.keyFile),
    onRequest:({path,method})=>log({stage:'native_api',path,method,product:name})});
}
const autoAdapters=[];
const writingRollout=process.env.K67_CTA_WRITING_ROLLOUT??'legacy';
if (autoFastFood||autoWritingHomework) autoAdapters.push(createWritingHomeworkCatalog({
  homework:autoWritingHomework,fastFood:autoFastFood,submit:writingSubmit,rollout:writingRollout,
}));
const speakingInventory = config.speaking.autoClassroom;
const speakingAdapter = speakingInventory?.enabled === true ? createSpeakingCtaInventoryAdapter({
  ...speakingInventory, request:client(speakingInventory, 'x-speaking-worker-secret'),
}) : undefined;
if (speakingAdapter) autoAdapters.push(speakingAdapter);
for (const [name,settings,request] of [
  ['reading_homework',config.readingHomework.autoClassroom,readingHomework],
  ['listening_homework',config.listeningHomework.autoClassroom,listeningHomework],
]) {
  if (settings?.enabled===true) autoAdapters.push(createNativeHomeworkCtaAdapter({name,request,settings,resolveLegacyOwner,inspectConfirmation:confirmationInspector(name)}));
}

const runTemplateRead=limitTemplateReads(()=>{
  const {current,limit}=memorySample();
  return Boolean(limit && current && current>=limit*0.7);
});
function createTemplateReader(authorization, documentClient, fetcher) {
  async function drive(id, suffix, fields) {
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(id)) throw Error('CTA_TEMPLATE_ID_INVALID');
    const credential = await authorization.getAccessToken();
    const uri = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + suffix + '?'
      + new URLSearchParams({...fields,supportsAllDrives:'true'});
    const response = await fetcher(uri, {
      headers: { authorization: 'Bearer ' + credential.token }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(()=>{});
      const code = 'CTA_TEMPLATE_HTTP_' + response.status;
      throw Object.assign(Error(code), { code, status: response.status,
        retryAfter: response.headers.get('Retry-After') });
    }
    return response.json();
  }
  async function file(id) {
    const metadata = await drive(id,'',{fields:'id,mimeType,trashed,owners(emailAddress)'});
    if (metadata.id !== id || metadata.trashed === true)
      throw Object.assign(Error('CTA_DOC_IDENTITY_MISMATCH'), { code: 'CTA_DOC_IDENTITY_MISMATCH' });
    return metadata;
  }
  return {
    file,
    async learnerCanRead(id,email) {
      let pageToken;
      for(let page=0;page<5;page++){
        const result=await drive(id,'/permissions',{
          fields:'nextPageToken,permissions(type,role,emailAddress,deleted,pendingOwner,expirationTime)',
          pageSize:'100',...(pageToken?{pageToken}:{}),
        });
        if(result.permissions?.some(permission=>permission.type==='user'&&['reader','commenter','writer'].includes(permission.role)&&
          permission.emailAddress?.toLowerCase()===email&&!permission.deleted&&!permission.pendingOwner&&
          (!permission.expirationTime||Date.parse(permission.expirationTime)>Date.now())))return true;
        if(!result.nextPageToken||result.nextPageToken===pageToken)return false;
        pageToken=result.nextPageToken;
      }
      return false;
    },
    async read(id) {
      return runTemplateRead(async()=>{
        const metadata = await file(id);
        return metadata.mimeType === 'application/vnd.google-apps.document' ? documentClient.read(id,{publishedOnly:true}) : null;
      });
    },
  };
}
const templateDocs={...createTemplateReader(auth, docs, docsFetch),write:(id,plan)=>docs.write(id,plan)};
const fallbackTemplateDocs=fallbackDocsAuth
  ? createTemplateReader(fallbackDocsAuth, createReading67GoogleDocs(fallbackDocsAuth, { fetcher: fallbackDocsFetch }), fallbackDocsFetch)
  : undefined;
const practiceReleaseObservation=config.practiceClassroomScheduleObservation===true?createClassroomReleaseObservation({pool}):undefined;
const practiceProducts={};
const authorizePracticeSource=createPracticeMappingAuthority({pool:mappingPool});
const heldDocument=new AsyncLocalStorage();
const acquireDoc=createClassroomCtaDocumentLock({pool});
const lockPracticeDoc=(id,action)=>heldDocument.getStore()===id?action():
  acquireDoc(id,()=>heldDocument.run(id,action));
const activationStore=activationEnabled?createCtaActivationStore({pool}):null;
if(activationStore){
  if(!quotaStore)throw Error('CTA_ACTIVATION_QUOTA_REQUIRED');
  await activationStore.policy();
  await activationStore.load();
}
const readPaused = createPausedLearnerReader(mappingPool);
const activation=activationStore?createCtaActivation({store:activationStore,cadence,readClasses,readPaused,log,
  dispatchDocument:createClassroomCtaDocumentLock({pool,dispatch:true}),
  docs,verifyCopy,lockDocument:lockPracticeDoc,autoEnroll:config.autoEnroll===true,
  nativeStore:scopeStore}):null;
let practiceWriter;
if(config.practiceClassroomWriter!==undefined){
  const {primaryCredentialsFile,fallbackCredentialsFile}=config.practiceClassroomWriter??{};
  if(![primaryCredentialsFile,fallbackCredentialsFile].every(path=>typeof path==='string'&&isAbsolute(path))||
     primaryCredentialsFile===fallbackCredentialsFile)throw Error('CTA_PRACTICE_WRITE_CONFIG_INVALID');
  const accounts=Object.fromEntries([['primary',primaryCredentialsFile],['fallback',fallbackCredentialsFile]]
    .map(([role,file])=>{
      const getToken=createGoogleDocsTokenProvider({credentials:JSON.parse(secret(file))});
      const fetcher = quotaTransport(file, docsAccountEmails[role]);
      return [role,createGoogleDocsAccount({role,getToken,fetcher,publishedOnly:true})];
    }));
  await pool.query('SELECT document_id,product,binding_id,attempt FROM reading_listening67.cta_classroom_practice_attempt LIMIT 0');
  practiceWriter=createPracticeWriter({pool,accounts,log});
}
for(const [name,settings,request] of [
  ['reading_practice',config.readingPractice.autoClassroom,readingPractice],
  ['listening_practice',config.listeningPractice.autoClassroom,listeningPractice],
]) {
  const canVerify=Boolean(settings?.verifyKeyFile);
  if(settings?.enabled!==true&&!canVerify)continue;
  if(settings?.enabled===true&&settings.readOnly===false&&!canVerify)throw Error('CTA_PRACTICE_VERIFY_CONFIG_INVALID');
  const adapter=createPracticeCtaInventoryAdapter({...settings,name,request,docs:templateDocs,fallbackDocs:fallbackTemplateDocs,sharedWriter:practiceWriter,
    inspectConfirmation:confirmationInspector(name),authorizeSource:canVerify?authorizePracticeSource:undefined,lockDocument:lockPracticeDoc,releaseObservations:practiceReleaseObservation,
    submittedOwnerEmails:Object.values(docsAccountEmails)});
  if(settings.enabled===true)autoAdapters.push(adapter);
  if(canVerify)practiceProducts[name]={key:secret(settings.verifyKeyFile),adapter};
}
const practiceVerifier=Object.keys(practiceProducts).length?createPracticeVerifier({products:practiceProducts,
  readers:[classroomGet,classroomFallbackGet].filter(Boolean),log}):undefined;
const runAutomatic = autoAdapters.length ? createAutomaticClassroomCtaScan({
  get:classroomGet,fallbackGet:classroomFallbackGet,docs:templateDocs,fallbackDocs:fallbackTemplateDocs,
  deliveryJournal:loadDeliveryJournal(pool,log),
  adapters:autoAdapters,log,classroomSchedules:practiceReleaseObservation,maxScheduleCourses:config.practiceClassroomScheduleCourses ?? 0,
  ...automaticScan, reduceReads:process.env.K67_CTA_REDUCE_READS==='1', isolateWriting:writingIsolationMode(process.env.K67_CTA_ISOLATE_WRITING), readPaused, quotaRetry: quotaStore, activation, cadence, withReason,
  readScope:createAutomaticCtaScope({read67:readClasses,read56:createK56ClassReader(mappingPool)}),
}) : undefined;
const scanAutomatic = runAutomatic && (input => withReason({automatic:true,runId:input.runId,requestReason:'rotation'},()=>runAutomatic(input)));
const workSignal = createK67CtaWorkSignal();

const { runtime, manualDocuments, ready } = createK67CtaStack({
  pool, runtimeVersion, readClasses, scopeStore, readPaused, classroomGet, classroomFallbackGet, docs, verifyCopy, speakingApi, log,
  autoEnroll: config.autoEnroll === true, scanAutomatic, cadence, activation, speakingInventory: speakingAdapter,
  onWorkAvailable: workSignal.notify,
  writingConfiguration: writingPool ? {
    readRegistry: createK67WritingRegistry({ pool: writingPool, useReadonlyView: config.writing.useReadonlyView === true,
      classCodes: config.writing.classCodes }),
    submit: writingSubmit,
  } : undefined,
  readingHomework: createScheduledHomeworkRegistrar({ name:'reading_homework', activation, request: readingHomework, log,
    adapter: autoAdapters.find(product => product.name === "reading_homework") }),
  listeningHomework: createScheduledHomeworkRegistrar({name:'listening_homework',activation,request:listeningHomework,log,
    adapter: autoAdapters.find(product => product.name === 'listening_homework') }),
  readingPractice: event => readingPractice('/api/admin/register-cta', event),
  listeningPractice: event => listeningPractice('/api/admin/register-cta', event),
  async resolveSpeakingCourse(scope) {
    // Registry scopes absent from Portal can be included only with an explicitly approved ERP pair.
    const erpClassId = config.extraSpeakingClasses?.[scope.classCode];
    if (!id.test(erpClassId || '')) throw Error('SPEAKING_CLASSROOM_APPROVAL_MISSING');
    const approved = (await getMappings([{ erpClassId }])).filter(row => row.status === 'approved');
    if (approved.length !== 1 || approved[0].courseId !== scope.courseId || approved[0].approvedCourseReferences !== 1) {
      throw Error('SPEAKING_CLASSROOM_APPROVAL_MISSING');
    }
    const row = await classroomGet('courses/' + scope.courseId, { fields: 'id,name,courseState' });
    if (row.id !== scope.courseId || row.courseState !== 'ACTIVE' || !row.name) throw Error('SPEAKING_CLASSROOM_UNAVAILABLE');
    return { classCode: scope.classCode, courseId: scope.courseId, classroomName: row.name };
  },
});
await ready();
const activeRuntime = config.enabled ? runtime : {
  async manual() { throw Object.assign(new Error('CTA_RUNTIME_STANDBY'), { code: 'CTA_RUNTIME_STANDBY' }); },
};
let manualPage;
if (config.enabled && config.manualPage?.enabled === true) {
  const page = config.manualPage;
  const origin = new URL(page.origin);
  const ssoUrl = new URL(page.ssoUrl);
  const subjects = JSON.parse(secret(page.operatorSubjectsFile));
  if (origin.protocol !== 'https:' || origin.origin !== page.origin || !['http:', 'https:'].includes(ssoUrl.protocol)
    || ssoUrl.pathname !== '/internal/identity/k67-cta' || ssoUrl.username || ssoUrl.password || ssoUrl.search || ssoUrl.hash
    || !Array.isArray(subjects) || !subjects.length || subjects.some(subject => !/^[0-9]{10,32}$/.test(subject) || typeof subject !== 'string')) {
    throw Error('CTA_OPERATOR_CONFIGURATION_INVALID');
  }
  const operators = new Set(subjects);
  const verify = createSharedTeacherVerifier({ url: ssoUrl.href, key: secret(page.ssoKeyFile),
    fetcher: (url, options) => fetch(url, { ...options, redirect: 'error' }) });
  manualPage = { origin: origin.origin, async authorize(request) {
    const identity = await verify(request);
    if (!operators.has(identity.sub)) throw Object.assign(Error('CTA_OPERATOR_FORBIDDEN'), { status: 403 });
  } };
}
const server = createK67CtaHttp({ runtime: activeRuntime, manualDocuments: config.enabled ? manualDocuments : undefined,
  manualPage, practiceVerifier, token: secret(config.operatorTokenFile), ready, log });
server.listen(config.listenPort, config.listenHost, () => log({ stage: 'runtime', mode: config.enabled ? 'active' : 'standby', quotaMode, shedBackground, isolatedWriting:(process.env.K67_CTA_ISOLATE_WRITING??'0').split(':')[0],
  reduceReads:process.env.K67_CTA_REDUCE_READS==='1',sharedDocsShadow:Boolean(sharedObserver),writingRollout:writingRollout.split(':')[0], cadence:cadence?.mode??'off' }));
if(config.enabled){
  log(memorySample());
  setInterval(()=>log(memorySample()),60000).unref();
}
const stop = config.enabled ? startK67CtaLoops({ runtime, workSignal, log }) : async () => {};
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await Promise.all([stop(), new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))]);
  await sharedObserver?.close();
  await Promise.all([pool.end(), mappingPool.end(), writingPool?.end()]);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown().catch(() => {
  log({ stage: 'shutdown', errorCode: 'CTA_SHUTDOWN_INCOMPLETE' });
  process.exitCode = 1;
}));
