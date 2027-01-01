import {inspectSnapshot} from './classroom-cta-snapshot.js';

// Only these audited pre-rollout source and content pairs, never a course-wide exception.
const issuedSnapshots=new Map([
  // Writing Lesson 13: 14 original copies predating the Young Leaders button.
  ["53f2ac246350ab0ce15c4af57156548a196b917bf3c455e6bb2806576b096db0","c2404e37fc89d4b48aee950c27a6a88fdd4f48711ed6c0a5ff8fc83d0c7883cd"],
  ["e2ab741cd714847fa7b338a08949fc63397b7e45006696bb1ba0d2306c45ae41","9502a1ccb3c2926d24c35a63f7b299cbe8aad913b2f98cd257b98e90d1d4e61b"],
  ["c23fa571c2d5a628e90c13daf0f1a146de45471a1276679621f5d677b7b594d1","92a48cfead69a11475120b5e74ea56689cfd47480a8e9bf5cb4b0310942dc13c"],
  ["cacbcdf8ef9825bd3d83d55d40e3fe666b817c0de37be0839c3779e2a2dde4d9","26f6293fbf6ace6d814added69e6e73cdd5fe3c819f2add13fa54ae694a01d86"],
  ["6612791ed326537abdcc06cd7655e9a319e07ed4c2ded77b9e6d03c343d22d6e","da6338826d53086cc93378c18820c2fd9966a29061a381f4004ef842b1ca1cc8"],
  ["3e8947f1e36b630b9be32df67e42e6b16cc4c856e06bceed063cdd580eccedb3","934fed93df9b8c43fe94e9f9fea787debd4330f3e9b8f0f8214888a92e5ec97b"],
  ["19c2ad70fa77b73e0599af79c15060bc19fa6190e8b1fefea60f7952c6c83263","5824fc72a3b83e7be760b0f72bbde1dd0dd72916d16e45231ca16bfd0004839e"],
  ["637bc266e702db9c532bf6932535177807b24407c8d4517ca6adc72aa628a683","bacaeace3f59d8567e13dbfb94f07dff694fdb8666a8ffafda3f54db3c41885d"],
  ["00b485636917fcb985adeb619bec130cd3fc6cb271816fd7c72c2134b62a1090","c4be91894162f28902517addcb4796f076f54c02d9213297d2fc23f6f6c90965"],
  ["5773d0edc99f9e73e4a927987f37672f090824a7ebc6fead400c1fc815466469","86e09cd00204ecd253f8bea3f12ba9b411c57e8314ccc9182fb37fba52127d2d"],
  ["fdeb33e09c8023a4af6c2bf680e15687f7cb54e78ab61818b43c3eb3c30c42f0","0dc96696621acc0b9970f4bf5326be3c31d898d2cf1eabd3f32c342b8f755cdf"],
  ["70afebb08718f3c408c22ba6b0803d1afaae022a6b5964ca9d98c975f03129e3","6d9d539271954a04d757a2dd9682818a31657eb8f75f37209652d62baa1c126d"],
  ["292fbdb441bd1a29158da439cf12afa48ccc6542ccccc3b9466cc57b542775d9","8f3e743418fa086dea07b30295c59bf976a3df7ae516c865adfe27d69872d135"],
  ["786e1fc67fd67bb26a556393876ec385365f7e02cbd3c6ee4b60538437454667","57c07e681e83b4ffb1696294e9ce726c82f866ffc80f3eadb3a784487fa283f2"],
  ["7bc6c9ec6d86f7f86d78f12d4bfbb00474f804e1ab2abf5b6b376e98dd1c61bd","24c401a3ce158eecfa552194278b877a7a83d16e5d2ecc9ff3926ee546661273"],
  ["534b4bf5033ac8b26f68ff7a7c4bc6ef80175cf2f275ef7dc2baab0eaa1ec8e0","4a26056beb68575844e5bc076451649e3160625f0d7e65da7dbad32cbda9577b"],
  ["4a7bc28709a7643eb7907ea4fc57b4cda6d665e92c7e8a058baecccdc0e931f9","b535a6624366434838145ff7c0e7772ee19fa147f0a6ebdc699ba68994e5ebc0"],
  ["9b125e43488ea818755d0bba79fa056449f5bec7c22d0e5bc1347a58173548d6","d0dffa938bc9bccb889a8fdd0e4d8f0a826f7dc078ce2d445f42cd9fe51d72a3"],
  ["5f66c33528da9850ed7e8c553cd50cf8161a0bdd5735b8a18ba0c3245a6d3eac","dfdcfed0a532ed819db5d116d7e0ba2827c10c094e7677c24ad06932beb68906"],
  ["838adf873279c7cafb216df146cc36368c089a2d3df9b6c952248ea9494e95b4","25ef59eab820d9792dc0821673404f1f96f15d8214562eb1e212a7a6090d318c"],
  ["0bc02b3003c483d1fec9be5f094c212ad211c2fa5c36ccea3f990132dc13a398","a0a8ea628e3f65e8f35e554200742fe9fc766c55a85b3f72eb65dfe490c0f2db"],
  ["79905b063e79df21160b7dc6cf49aaed99e551b125a98f9769734ca1f064dacf","455deb05aa48f4c95381eba400b1d69dfa657dfc05b7d3c52ed5acec3b20ec4b"],
  ["4252bbb6468eed8dbac8ba6782d49647e9903326b3d1e914083173128de7fb64","2b53fad781df6d001f1877a82c75bdde45d977f8e732db190a687ceb621fb2e8"],
  ["4d4c7c5afbd871cafac06f71b3faca9afb843818745a779494506859abf2fc87","20fbc0ab55ef511e1e1023f65176f1540e3e06b450b2224dc275fc0e4b450368"],
  ["ddc02b106ed5f3667241599c29429b989e0aaed76f8e33f9e3ae94946769fcd7","8720c46aebff61516490f29b7bbe2f0d801cca31233350488fe65b667a26a52b"],
  ["999f4f350bc2c1984ed4c62be0ada1732229be5986e9dbce6695bd011e7a0adc","1e0dda82223f4e1cff4268b197259af47409da2e0050d95f383a3237de6d8126"],
  ["98bd055284f8b4cafd465dcdf78c31577e3b92d02e08de10c96eec041cc638c4","ce84f1518e565658fe7bbde86524211bb27a34cf7315ad5e5b2420aa8a444d87"],
]);
import { createInventoryMemo, createTemplateReads, createInspectionDelay } from './classroom-cta-cadence.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Node also maps read-only code pages. Inspect the cgroup charge as well
// as RSS before adding one concurrent copy in the small scanner.
// Only recognize product markers. Unknown text from templates must never reach logs.
export function unregisteredK67Codes(doc,markers){
  const known=new Set([...markers.values()].flatMap(row=>row.codes??[]));
  if(known.has('hw-writing-67-practice-skills'))known.add('hw-writing-67-practice-q51');
  if(known.has('hw-writing-67-practice-q51'))known.add('hw-writing-67-practice-skills');
  const unknown=new Set();
  function visit(items){
    for(const item of items??[]){
      const line=item.paragraph?.elements?.map(e=>e.textRun?.content??'').join('').trim();
      if(/^(?:67-(?:reading|listening|speaking|practice)[-_]|hw-writing-67-)[a-z0-9_-]{1,120}$/i.test(line)&&!known.has(line))
        unknown.add(createHash('sha256').update(line).digest('hex'));
      for(const row of item.table?.tableRows??[])for(const cell of row.tableCells??[])visit(cell.content);
    }
  }
  function tabs(items){for(const t of items??[]){visit(t.documentTab?.body?.content);tabs(t.childTabs);}}
  if(doc.tabs?.length)tabs(doc.tabs);else visit(doc.body?.content);
  return [...unknown].sort().slice(0,32);
}

export function copyWidth({rss=process.memoryUsage().rss,read=readFileSync}={}) {
  const mib=1048576;
  if(rss>=136*mib)return 1;
  try {
    const used=Number(read('/sys/fs/cgroup/memory.current','ascii'));
    const max=Number(read('/sys/fs/cgroup/memory.max','ascii'));
    if(used>0&&Number.isSafeInteger(max)&&used<max)
      return used<=Math.min(82*mib,max-44*mib)?2:1;
  }catch{}
  return rss<95*mib?2:1;
}
import { classroomSourceKey, createClassroomCtaDiscovery, createClassroomCtaInventory } from './classroom-cta-discovery.js';

import { googleRetryAfterAt } from './classroom-cta-google.js';
import { automaticCtaFailureDetail, ctaErrorDetail } from './classroom-cta-diagnostics.js';

const id = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
function automaticCtaErrorCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)) return error.code;
  if (error?.name === 'TimeoutError') return 'CTA_AUTOMATIC_DEPENDENCY_TIMEOUT';
  return 'CTA_AUTOMATIC_UNKNOWN';
}
const scopedQuota = error => error?.scopedGoogleQuota === true;
const throttled = error => scopedQuota(error) || error?.status === 429 || /(?:RATE_LIMITED|_429)$/.test(automaticCtaErrorCode(error));
const draftTemplateCacheMs = 60_000;
const publishedTemplateCacheMs = 15 * 60_000;
const maxDraftCourseReadsPerRun = 240;
const draftConcurrentCourses = 8;
const draftPassBudgetMs = 22_000;
const templateAccessError = code => /^(?:CTA_TEMPLATE|DOC)_HTTP_(403|404)$/.test(code);

async function readTemplate(docs, id) {
  const document = await docs.read(id);
  if (document === null) return null;
  if (document?.documentId !== id)
    throw Object.assign(Error('CTA_DOC_IDENTITY_MISMATCH'), {code:'CTA_DOC_IDENTITY_MISMATCH'});
  if (!(Array.isArray(document.tabs) && document.tabs.length) && !Array.isArray(document.body?.content))
    throw Object.assign(Error('CTA_TEMPLATE_CONTENT_UNAVAILABLE'), {code:'CTA_TEMPLATE_CONTENT_UNAVAILABLE'});
  return document;
}

function productScope(adapter) {
  const {name, findCode, findCodes, registerAssignment, registerCopy, inspectCopy, readOnly = true, writeNotBefore, scopes = [], excludedCourseIds = []} = adapter;
  const invalid = adapter.invalidScope || 'CTA_AUTOMATIC_SCOPE_INVALID';
  const writeNotBeforeMs = typeof writeNotBefore === 'string' ? Date.parse(writeNotBefore) : NaN;
  if (writeNotBefore !== undefined &&
      (!Number.isFinite(writeNotBeforeMs) || new Date(writeNotBeforeMs).toISOString() !== writeNotBefore))
    throw Error(invalid);
  if (!name || typeof registerAssignment !== 'function' ||
      (findCodes === undefined ? typeof findCode !== 'function' : typeof findCodes !== 'function') ||
      (!readOnly && typeof registerCopy !== 'function') || (inspectCopy !== undefined && typeof inspectCopy !== 'function') ||
      (adapter.inspectIssuedCopy !== undefined && typeof adapter.inspectIssuedCopy !== 'function') ||
      typeof readOnly !== 'boolean' || !Array.isArray(scopes) || !Array.isArray(excludedCourseIds) ||
      !excludedCourseIds.every(id) || new Set(excludedCourseIds).size !== excludedCourseIds.length ||
      !scopes.every(scope => id(scope?.courseId) && id(scope.courseWorkId) && !excludedCourseIds.includes(scope.courseId)))
    throw Error(invalid);
  const excluded = new Set(excludedCourseIds), wanted = new Map();
  for (const scope of scopes) {
    if (!wanted.has(scope.courseId)) wanted.set(scope.courseId, new Set());
    wanted.get(scope.courseId).add(scope.courseWorkId);
  }
  return {...adapter, readOnly, writeNotBeforeMs,
    includes(audience,courseId,workId) {
      if (!audience.allows(name,courseId)||excluded.has(courseId)) return false;
      return !wanted.size || (wanted.has(courseId) && (!workId || wanted.get(courseId).has(workId)));
    },
  };
}

export function writingIsolationMode(mode='0'){
  if(mode==='0')return false;
  if(mode==='1')return true;
  if(!/^pilot:[1-9][0-9]{0,19}(,[1-9][0-9]{0,19}){0,19}$/.test(mode))
    throw Error('CTA_WRITING_ISOLATION_INVALID');
  const ids=new Set(mode.slice(6).split(','));
  return id=>ids.has(id);
}

export function createAutomaticClassroomCtaScan({ get, fallbackGet, docs, fallbackDocs, adapters,
  maxCourses = 12, maxAssignments = 12, maxCopies = 4, maxScheduleCourses = 0,
  log = () => {}, clock = Date.now, classroomSchedules, deliveryJournal, quotaRetry, isolateWriting=true, reduceReads=false, activation, cadence, readScope, readPaused,
  withReason=(_details,action)=>action() }) {
  if ((fallbackGet !== undefined && typeof fallbackGet !== 'function') ||
      (fallbackDocs !== undefined && (typeof fallbackGet !== 'function' || typeof fallbackDocs?.read !== 'function')) ||
      ![maxCourses, maxAssignments, maxCopies].every(limit => Number.isSafeInteger(limit) && limit > 0) ||
      !Number.isSafeInteger(maxScheduleCourses) || maxScheduleCourses < 0 || maxScheduleCourses > maxDraftCourseReadsPerRun ||
      (maxScheduleCourses > 0 && !classroomSchedules) ||
      !Array.isArray(adapters) || !adapters.length || new Set(adapters.map(adapter => adapter.name)).size !== adapters.length)
    throw Error('CTA_AUTOMATIC_SCOPE_INVALID');
  // Scope and cursor keys belong to each policy, even when one shared
  // handler owns several codes. Reject an accidentally re-enabled old lane.
  const policies=adapters.flatMap(adapter=>adapter.policies??[adapter]);
  if(!policies.length||new Set(policies.map(p=>p.name)).size!==policies.length)
    throw Error('CTA_AUTOMATIC_SCOPE_INVALID');
  const products=policies.map(productScope);
  if(typeof readScope!=='function')throw Error('CTA_AUTOMATIC_SCOPE_REQUIRED');
  const scopedCourses = new Set(products.flatMap(product => [
    ...(product.scopes ?? []).map(scope => scope.courseId),
    ...(product.priorityCourseIds ?? []),
  ]));
  const readOnly = products.every(product => product.readOnly);
  const scheduleObservers = products.filter(product => product.observesSchedules || deliveryJournal?.accepts(product.name));
  const createReaders=()=>[get,fallbackGet].filter(Boolean).map((accountGet,accountIndex)=>{
    const read=cadence?createInventoryMemo(accountGet).get:accountGet;
    return {accountIndex,readClassroom:accountGet,docs:accountIndex===1&&fallbackDocs?fallbackDocs:docs,
      inventory:createClassroomCtaInventory({get:read}),discover:createClassroomCtaDiscovery({get:read})};
  });
  const sharedTemplates=createTemplateReads(), inspectionDelay=createInspectionDelay(clock);
  const offset = new Map(), latestCoursework = new Map(), templates = new Map(), copyOffsets = new Map();
  let lastCourseId, lastScheduleCourseId, lastPriorityScheduleCourseId;
  let knownCourses;
  let lastVisitWasRetry = false;
  const newCourses = new Set(), interruptedCourses = new Map();
  const emit = (stage, runId, details) => log({ stage, runId, ...details });

  async function readWithTeacher(reader,id) {
    try {
      return {document:await readTemplate(reader.docs,id),accountIndex:reader.accountIndex};
    } catch(error) {
      if(!fallbackDocs||!templateAccessError(automaticCtaErrorCode(error)))throw error;
      const accountIndex=reader.accountIndex===0?1:0;
      return {document:await readTemplate(accountIndex===1?fallbackDocs:docs,id),accountIndex};
    }
  }

  async function templateMatches(audience,ids, product, context, reader, maxAge = publishedTemplateCacheMs) {
    const matches = [];
    for (const id of ids) {
      const cacheKey = reader.accountIndex + ':' + id;
      let memo = templates.get(cacheKey);
      const version=reduceReads && context.sourceVersion ? JSON.stringify([context.courseId,
        context.courseworkId??context.courseWorkId,context.sourceVersion]) : null;
      if (!memo || clock() - memo.readAt >= maxAge || (reduceReads && (!version || memo.version!==version))) {
        const fetchTemplate=()=>readWithTeacher(reader,id);
        const {document:doc,accountIndex:templateAccountIndex}=await (version?
          sharedTemplates(JSON.stringify([cacheKey,version]),fetchTemplate):fetchTemplate());
        if (doc === null) {
          memo = { markers: new Map(), readAt: clock() };
        } else {
          const markers = new Map();
          for (const adapter of products) {
            try {
              const codes = adapter.findCodes ? adapter.findCodes(doc) : [adapter.findCode(doc)].filter(Boolean);
              if (!Array.isArray(codes) || codes.some(code => typeof code !== 'string' || !code))
                throw Object.assign(Error('CTA_TEMPLATE_CODES_INVALID'), {code:'CTA_TEMPLATE_CODES_INVALID'});
              markers.set(adapter.name, {codes:[...new Set(codes)]});
            }
            catch (error) { markers.set(adapter.name, {errorCode:automaticCtaErrorCode(error)}); }
          }
          memo = { markers, templateAccountIndex, unknown:unregisteredK67Codes(doc,markers), readAt: clock() };
        }
        if (templates.size >= 512) templates.delete(templates.keys().next().value);
        memo.version=version;
        if(!reduceReads || (doc && ![...memo.markers.values()].some(m=>m.errorCode)))templates.set(cacheKey, memo);
        else templates.delete(cacheKey);
      }
      const marker = memo.markers.get(product.name);
      if (marker?.errorCode) throw Object.assign(Error(marker.errorCode), {code:marker.errorCode});
      for (const code of marker?.codes ?? []) {
        // A cached template can appear in courses belonging to different cohorts.
        if(!audience.allows(product.name,context.courseId,code))continue;
        if (!product.accepts || product.accepts(code, context, marker.codes))
          matches.push({code,id,templateAccountIndex:memo.templateAccountIndex});
      }
    }
    if (!product.findCodes && matches.length > 1)
      throw Object.assign(Error('CTA_TEMPLATE_AMBIGUOUS'), {code:'CTA_TEMPLATE_AMBIGUOUS'});
    const first = new Map();
    for (const match of matches) {
      if (first.has(match.code)) first.get(match.code).errorCode = 'CTA_TEMPLATE_AMBIGUOUS';
      else first.set(match.code, match);
    }
    return [...first.values()];
  }

  function reportScheduleError(course, reader, runId, result, error, courseWorkId) {
    result.status = 'partial';
    emit('automatic_classroom_release_observation', runId, {
      courseId:course.courseId, accountIndex:reader.accountIndex, errorCode:automaticCtaErrorCode(error),
      ...(courseWorkId ? {courseWorkId} : {}),
    });
  }

  async function observeDrafts(audience,course,reader,runId,result) {
    let complete=true;
    const permitted = scheduleObservers.filter(product => product.includes(audience,course.courseId));
    if (!permitted.length) return;
    for await (const observed of reader.inventory.draftSchedules(course.courseId,{includeUnattached:!!deliveryJournal})) {
      const candidates = permitted.filter(product => product.includes(audience,course.courseId, observed.courseWorkId));
      if (!candidates.length) continue;
      try {
        // A draft that lost its copy must supersede its old schedule in the
        // delivery report, without changing existing classroom release rules.
        const legacy = observed.templateIds?.length!==0 ? candidates.filter(product => product.observesSchedules) : [];
        const matches = new Map();
        let supported = false;
        if (observed.scheduledAt !== null) {
          for (const product of legacy) {
            const found = await templateMatches(audience,observed.templateIds,product,observed,reader,draftTemplateCacheMs);
            matches.set(product,found);
            if (found.some(match=>!match.errorCode)) {
              supported = true;
              break;
            }
          }
        }
        await audience.revalidate(course.courseId);
        if (supported) await classroomSchedules.capture(observed);
        else if (legacy.length) await classroomSchedules.clearIfObserved(observed);

        // Do not change the existing release policy when observing Homework.
        for (const product of candidates) {
          if (!deliveryJournal?.accepts(product.name)) continue;
          if (observed.scheduledAt === null) {
            await deliveryJournal.observe(observed,product.name,null,'schedule_removed');
            continue;
          }
          const found = matches.get(product) ??
            await templateMatches(audience,observed.templateIds,product,observed,reader,draftTemplateCacheMs);
          await audience.revalidate(course.courseId);
          if (!found.length) await deliveryJournal.observe(observed,product.name,null,'schedule_removed');
          for (const match of found) await deliveryJournal.observe(observed,product.name,match,'scheduled');
        }
      } catch (error) {
        if (throttled(error)) throw error;
        complete=false;
        reportScheduleError(course, reader, runId, result, error, observed.courseWorkId);
      }
    }
    return complete;
  }

  async function observeCourseSchedules(audience,course, runId, result,timing) {
    for (const [index, reader] of course.readers.entries()) {
      try {
        const observed=await observeDrafts(audience,course,reader,runId,result);
        if(observed)timing?.sawDraft(course.courseId);
        return null;
      } catch (error) {
        if (['CTA_CLASSROOM_GET_403', 'CTA_CLASSROOM_GET_404'].includes(automaticCtaErrorCode(error)) &&
            index + 1 < course.readers.length) continue;
        reportScheduleError(course, reader, runId, result, error);
        return throttled(error) ? error : null;
      }
    }
    return null;
  }

  async function sweepDrafts(audience,courses, runId, result, recordRateLimit, lane) {
    const eligible = courses.filter(course => !lane?.blocked.has(course.courseId)&&
      scheduleObservers.some(product => product.includes(audience,course.courseId)));
    const anchor = eligible.findIndex(course => course.courseId === lastScheduleCourseId) + 1;
    const rotation=eligible.slice(anchor).concat(eligible.slice(0,anchor));
    const selected=lane?.timing?lane.timing.drafts(rotation,maxScheduleCourses,lane.tracked):rotation.slice(0,maxScheduleCourses);
    const began = clock();
    let visited = 0;
    for (let start = 0; start < selected.length && clock() - began < draftPassBudgetMs; start += draftConcurrentCourses) {
      const batch = selected.slice(start, start + draftConcurrentCourses);
      const outcomes=await Promise.all(batch.map(course=>withReason({requestReason:'draft',priority:false},
        ()=>observeCourseSchedules(audience,course,runId,result,lane?.timing))));
      visited += batch.length;
      // Let the next slot visit the rest of the inventory even if one course is repeatedly limited.
      lastScheduleCourseId = batch.at(-1).courseId;
      const limited = outcomes.filter(Boolean);
      const stop = limited.map(recordRateLimit).some(Boolean)||!!(lane?.timing&&limited.length);
      if (stop) break;
    }
    emit('automatic_classroom_schedule_pass', runId, {
      scheduledCourseReads:visited, eligibleCourses:eligible.length, elapsedMs:clock() - began,
      rateLimited:result.rateLimited === true,
    });
  }

  return async ({ runId }) => {
    const started = clock();
    // Per call, never share mutable inventory across two clocks or two users.
    const readers=createReaders();
    const result = { status: 'done', courses: 0, assignments: 0, created: 0, verified: 0, pending: 0, deferred: 0, readOnly };
    const failures = [];
    // Decide the routing per invocation, before any Classroom reads, retries
    // or checkpoint changes. Never fall back to a stale or teacher-wide list.
    let audience;
    try {
      audience=await readScope(products.map(p=>p.name));
    } catch(error) {
      emit('automatic_classroom_scope',runId,{status:'unavailable',errorCode:automaticCtaErrorCode(error)});
      throw error;
    }
    for(const failure of audience.unavailable)
      emit('automatic_classroom_scope',runId,{...failure,status:'unavailable'});
    const lane=audience.snapshot67===null?null:await activation?.begin({runId});
    if(lane) {
      const s=lane.state;
      lastCourseId=s.lastCourseId; lastScheduleCourseId=s.lastScheduleCourseId;
      lastPriorityScheduleCourseId=s.lastPriorityScheduleCourseId;
      for(const [map,entries] of [[offset,s.offset],[copyOffsets,s.copies],[latestCoursework,s.latest]]){
        map.clear();
        for(const [key,value] of entries??[])map.set(key,value);
      }
    }
    const recordFailure = (stage, step, scope, error) => {
      const errorCode = automaticCtaErrorCode(error);
      const diagnostic = ctaErrorDetail(error?.ctaDiagnostic);
      const details = {...scope, step, errorCode, ...(Object.keys(diagnostic).length ? {failureDetail:diagnostic} : {})};
      emit(stage, runId, details);
      const receipt = automaticCtaFailureDetail({stage, ...details});
      if (receipt) failures.push(receipt);
    };
    const managed = new Map(),catalog=new Set(),duplicates=new Set(),conflicts=new Set();
    // Only the Writing backend's own budget is shared across these adapters.
    // Provider limits and unclassified errors keep their original scope.
    const writing = product => product.family === 'writing_homework' ||
      ['writing_homework','writing_fast_food'].includes(product.name);
    const isolateCourse=id=>typeof isolateWriting==='function'?isolateWriting(id):isolateWriting;
    let writingUntil = isolateWriting && quotaRetry?.writingUntil && products.some(writing)
      ? await quotaRetry.writingUntil() : 0;
    let writesUntil = isolateWriting && quotaRetry?.writingUntil && products.some(writing)
      ? await quotaRetry.writingUntil('docs_write') : 0;
    const recordRateLimit = error => {
      if (scopedQuota(error)) {
        result.quotaDeferred = (result.quotaDeferred ?? 0) + 1;
        return false;
      }
      result.rateLimited = true;
      const retryAt = googleRetryAfterAt(error.retryAfter, clock());
      if (retryAt !== undefined) result.googleRetryAt = retryAt;
      return true;
    };
    const stored = new Map(), postponed = new Map();
    if (quotaRetry) {
      const retryIds=audience.courseIds?.filter(id=>products.some(p=>p.includes(audience,id)));
      for (const item of await quotaRetry.due(retryIds)) {
        if(!products.some(p=>p.includes(audience,item.courseId,item.courseWorkId)))continue;
        if (!stored.has(item.courseId)) stored.set(item.courseId, item);
      }
    }
    const postpone = async (error, courseId, courseWorkId = null, product) => {
      if (isolateCourse(courseId) && product && writing(product) && quotaRetry?.pauseWriting &&
          error?.code === 'GOOGLE_RATE_LIMITED' && error.status === 503) {
        const now = clock();
        const retry = googleRetryAfterAt(error.retryAfter, now);
        const scope=error.budgetScope ?? 'background';
        const until=Math.max(retry ?? 0,Number.isSafeInteger(error.retryAtMs)?error.retryAtMs:0);
        let retryAt=Number.isSafeInteger(until)&&until>now?until:now+60_000;
        if(scope!=='docs_write'){
          writingUntil=Math.max(writingUntil,retryAt);
          await quotaRetry.pauseWriting(writingUntil);
          retryAt=writingUntil;
        }
        if(scope!=='background'){
          writesUntil=Math.max(writesUntil,retryAt);
          await quotaRetry.pauseWriting(writesUntil,'docs_write');
          retryAt=writesUntil;
        }
        error = { scopedGoogleQuota: true, retryAt };
        emit('writing_budget_wait', runId, { product: product.name, scope, retryAt });
      }
      if (scopedQuota(error) && quotaRetry) {
        const nextAt = error.retryAt;
        if (!Number.isFinite(nextAt)) throw Error('CTA_GOOGLE_RETRY_TIME_INVALID');
        await quotaRetry.postpone(courseId, courseWorkId, nextAt);
        if (!postponed.has(courseId)) postponed.set(courseId, new Set());
        postponed.get(courseId).add(courseWorkId);
      } else {
        interruptedCourses.set(courseId, courseWorkId);
      }
      return recordRateLimit(error);
    };
    const settle = async (courseId, courseWorkId) => {
      if (stored.get(courseId)?.courseWorkId === courseWorkId && !postponed.get(courseId)?.has(courseWorkId)) {
        await quotaRetry.settle(courseId, courseWorkId);
      }
    };
    for (const reader of readers) {
      try {
        const observed = [];
        for await (const course of reader.inventory.managedCourses()) {
          observed.push(course);
        }
        // Commit an account's inventory only after completing all of its pages.
        for (const course of observed) {
          const id=course.courseId;
          catalog.add(id);
          const classification=audience.classify(course);
          if(classification==='unapproved_duplicate')duplicates.add(id);
          if(classification==='conflict')conflicts.add(id);
          if(classification!=='approved'||!products.some(p=>p.includes(audience,id)))continue;
          const entry = managed.get(course.courseId);
          if (entry) entry.readers.push(reader);
          else managed.set(course.courseId, { ...course, readers: [reader] });
        }
      } catch (error) {
        const errorId = automaticCtaErrorCode(error);
        result.status = 'partial';
        emit('automatic_classroom_inventory', runId, { accountIndex: reader.accountIndex, errorCode: errorId });
        if (throttled(error) && recordRateLimit(error)) break;
      }
    }
    // An ID reported with different names by the two teachers is not safe.
    for(const id of conflicts)managed.delete(id);
    const missing=audience.courseIds?.filter(id=>!managed.has(id)&&products.some(p=>p.includes(audience,id)))??[];
    const inventoryComplete=result.status==='done'&&!conflicts.size&&!missing.length;
    if(!inventoryComplete||audience.unavailable.length)result.status='partial';
    emit('automatic_classroom_scope',runId,{status:result.status,
      catalogCourses:catalog.size,eligibleCourses:managed.size,cohort67:audience.count67,cohort56:audience.count56,
      missingCourses:missing.length,conflictingCourses:conflicts.size,unapprovedDuplicates:duplicates.size});
    if (result.status === 'done') {
      if (knownCourses) {
        for (const courseId of managed.keys()) {
          if (!knownCourses.has(courseId)) newCourses.add(courseId);
        }
        for (const courseId of newCourses) {
          if (!managed.has(courseId)) newCourses.delete(courseId);
        }
      }
      for (const courseId of interruptedCourses.keys()) {
        if (!managed.has(courseId)) interruptedCourses.delete(courseId);
      }
      for (const courseId of latestCoursework.keys()) {
        if (!managed.has(courseId)) latestCoursework.delete(courseId);
      }
      knownCourses = new Set(managed.keys());
      // A missing course is not evidence that an old retry was completed.
    }
    const courses = [...(result.rateLimited ? [] : managed.values())].sort((a, b) => a.courseId.localeCompare(b.courseId));
    if(lane&&!result.rateLimited)await withReason({requestReason:'discovery',priority:true},
      ()=>lane.prepare(managed,inventoryComplete,recordRateLimit,audience.snapshot67));
    // A due assignment can use the existing draft observation window. Always join both
    // operations before releasing the scheduler lock, even after a dependency failure.
    const sweep=maxScheduleCourses&&courses.length&&scheduleObservers.length&&!result.rateLimited?
      sweepDrafts(audience,courses,runId,result,recordRateLimit,lane).catch(error=>{
        result.status='partial';
        emit('automatic_classroom_schedule_pass',runId,{errorCode:automaticCtaErrorCode(error)});
        if(throttled(error))recordRateLimit(error);
      }):null;
    if(!lane?.priority.length)await sweep;
    try {
    const anchor = courses.findIndex(course => course.courseId === lastCourseId) + 1;
    const rotation = courses.slice(anchor).concat(courses.slice(0, anchor)).filter(course=>{
      const id=course.courseId;
      if(!lane?.timing?.includes(id)||!lane.tracked.has(id))return true;
      // A tracked class is only processed from a completely enumerated head.
      // Due assignments also appear in lane.priority, independent of rotation.
      return lane.cache.has(id);
    });
    // Give scoped pilots a bounded share and keep capacity for ordinary discovery.
    const priorityLimit = Math.floor(maxCourses / 2);
    const scoped = rotation.filter(course => scopedCourses.has(course.courseId))
      .slice(0, Math.min(priorityLimit, Math.max(1, Math.floor(maxCourses / 4))));
    const recentlyAdded = [...newCourses].flatMap(courseId => managed.has(courseId) ? [managed.get(courseId)] : []);
    let dueCourse;
    if (priorityLimit && maxScheduleCourses && scheduleObservers.length && !result.rateLimited &&
        typeof classroomSchedules.recentlyReleasedCourses === 'function') {
      try {
        const due = (await classroomSchedules.recentlyReleasedCourses(clock()))
          .filter(courseId => managed.has(courseId) && scheduleObservers.some(product => product.includes(audience,courseId)));
        const previous = due.indexOf(lastPriorityScheduleCourseId);
        const next = due[(previous + 1) % due.length];
        dueCourse = managed.get(next);
      } catch (error) {
        result.status = 'partial';
        emit('automatic_classroom_schedule_priority', runId, {errorCode:automaticCtaErrorCode(error)});
      }
    }
    const priority = [...new Set([...scoped, dueCourse, ...recentlyAdded].filter(Boolean))].slice(0, priorityLimit);
    const retry = courses.length
      ? managed.get([...stored.keys(), ...interruptedCourses.keys()].find(courseId => managed.has(courseId)))
      : undefined;
    // Reserve one ordinary course before resuming a limited course so a repeated
    // rate limit on one assignment cannot stop the rest of the rotation.
    const ordinary = retry && (maxCourses > 1 || lastVisitWasRetry)
      ? rotation.find(course => course !== retry)
      : undefined;
    const resume = retry ? (ordinary ? [ordinary, retry] : [retry]) : [];
    const urgent=lane?.priority.filter(c=>c&&managed.get(c.courseId)===c).slice(0,Math.max(1,priorityLimit))??[];
    const selectedCourses = [...new Set([...resume, ...urgent, ...priority, ...rotation])].slice(0, maxCourses);
    // Preserve the regular cursor and visit a regular course even after a burst.
    if(urgent.length&&maxCourses>1){
      const normal=selectedCourses.find(c=>!urgent.includes(c)&&!priority.includes(c)&&c!==retry);
      if(normal)selectedCourses.unshift(...selectedCourses.splice(selectedCourses.indexOf(normal),1));
    }
    scan: for (const course of result.rateLimited ? [] : selectedCourses) {
      if(managed.get(course.courseId)!==course)continue;
      if(lane?.timing?.includes(course.courseId)&&lane.tracked.has(course.courseId)&&!lane.cache.has(course.courseId))continue;
      if(lane?.blocked.has(course.courseId)){
        result.status='partial';
        emit('activation_scope',runId,{courseId:course.courseId,status:'review',reason:'CTA_SCOPE_CONFLICT'});
        continue;
      }
      if(lane&&clock()-started>51_000){result.partialReason='time_budget';break;}
      if (course === dueCourse) lastPriorityScheduleCourseId = course.courseId;
      lastVisitWasRetry = course === retry;
      const storedAssignment = stored.get(course.courseId)?.courseWorkId;
      const interruptedAssignment = storedAssignment ?? interruptedCourses.get(course.courseId);
      interruptedCourses.delete(course.courseId);
      newCourses.delete(course.courseId);
      if (course !== retry && (course === ordinary || !priority.includes(course)&&!urgent.includes(course))) lastCourseId = course.courseId;
      result.courses++;
      let selectedReader,work,assignmentCursor,promoted;
      for (const [index, reader] of course.readers.entries()) {
        try {
          const all = [];
          const cached=lane?.cache.get(course.courseId);
          if(cached&&lane?.timing?.includes(course.courseId)&&cached.reader!==reader)continue;
          const inventory=cached?.reader===reader?cached.items:reader.inventory.copyAssignments(course.courseId);
          for await (const item of inventory) {
            if (products.some(product => product.includes(audience,course.courseId,item.courseworkId))) all.push(item);
          }
          const resumeIndex = all.findIndex(item => item.courseworkId === interruptedAssignment);
          if (storedAssignment === null || (storedAssignment && resumeIndex < 0)) {
            await settle(course.courseId, storedAssignment);
          }
          assignmentCursor = resumeIndex < 0
            ? (offset.get(course.courseId) ?? 0) % Math.max(1, all.length)
            : resumeIndex;
          work = all.slice(assignmentCursor).concat(all.slice(0, assignmentCursor)).slice(0, maxAssignments);
          const [head] = all;
          const latest = head ? JSON.stringify([head.courseworkId, head.sourceVersion]) : null;
          const previous = latestCoursework.get(course.courseId);
          latestCoursework.set(course.courseId, latest);
          // Publish or update a new head without making it wait for the historical cursor.
          if (resumeIndex < 0 && head && previous !== undefined && latest !== previous && !work.includes(head)) {
            promoted = head;
            work = [head, ...work.slice(0, maxAssignments - 1)];
          }
          const accelerated=resumeIndex<0&&lane?.select(course.courseId,all);
          if(accelerated) {
            promoted=accelerated;
            work=[accelerated,...work.filter(w=>w!==accelerated).slice(0,maxAssignments-1)];
          }
          if(lane?.timing?.includes(course.courseId)&&lane.tracked.has(course.courseId)&&resumeIndex<0){
            // Only new/changed, due or unvisited work can trigger deep reads.
            // A quiet assignment uses its own lightweight copy and hourly checks.
            work=work.filter(item=>{
              const key=course.courseId+'/'+item.courseworkId;
              const memo=lane.work.get(key),at=lane.pending.get(key);
              return item===accelerated||at<=clock()||(!at&&(!memo?.visitedAt||clock()-memo.visitedAt>=60*60_000));
            });
          }
          selectedReader = reader;
          if (!maxScheduleCourses && classroomSchedules) {
            try {
              await observeDrafts(audience,course,reader,runId,result);
            } catch (error) {
              reportScheduleError(course, reader, runId, result, error);
              if (throttled(error) && await postpone(error, course.courseId, interruptedAssignment)) break scan;
            }
          }
          break;
        } catch (error) {
          const errorId = automaticCtaErrorCode(error);
          emit('automatic_classroom_course', runId, {
            courseId: course.courseId, accountIndex: reader.accountIndex, errorCode: errorId,
          });
          if (['CTA_CLASSROOM_GET_403', 'CTA_CLASSROOM_GET_404'].includes(errorId) && index + 1 < course.readers.length) continue;
          result.status = 'partial';
          if (throttled(error) && await postpone(error, course.courseId, interruptedAssignment)) break scan;
          break;
        }
      }
      if (!work) continue;
      if(!work.length&&Number.isSafeInteger(assignmentCursor))offset.set(course.courseId,assignmentCursor+1);
      const { discover, readClassroom, accountIndex } = selectedReader;
      for (const item of work) {
        const { courseId, courseworkId, sourceVersion, templateIds } = item;
        const scope = { courseId, courseWorkId: courseworkId };
        let native,unavailable,pausedLearners;
        const visit=lane?.visit(item);
        const included=products.filter(adapter=>adapter.includes(audience,courseId,courseworkId));
        const order=visit?.expedited?visit.order(included):included;
        for (const product of order) {
          if(visit?.expedited&&clock()-started>47_000){visit.wake(0,'CTA_SCAN_BUDGET');break;}
          if(result.rateLimited)break scan;
          const productScope = {...scope,product:product.name,accountIndex,
            ...(product.family?{productFamily:product.family}:{})};
          const beforeRollout = Number.isFinite(product.writeNotBeforeMs) &&
            !(Date.parse(sourceVersion) >= product.writeNotBeforeMs);
          const readOnly = product.readOnly || beforeRollout;
          let matches;
          try {
            if(unavailable)break;
            matches = await templateMatches(audience,templateIds,product,item,selectedReader);
            if(!readOnly&&templateIds.length&&matches.every(m=>!m.errorCode))
              await visit?.templateRead?.(product.name);
          } catch (error) {
            result.status = 'partial';
            const step = /^CTA_TEMPLATE_HTTP_[45]\d\d$/.test(automaticCtaErrorCode(error)) ? 'read_template' : 'match_source';
            if(visit&&step==='read_template')unavailable=error;
            if(visit&&!readOnly)await visit.error(product.name,null,error);
            recordFailure('automatic_classroom_assignment', step, {...productScope,readOnly}, error);
            if (throttled(error) && await postpone(error, courseId, courseworkId)) break scan;
            continue;
          }
          let countedInventory = false;
          for (const match of matches) {
            const logScope = {...productScope,assignmentCode:match.code,templateAccountIndex:match.templateAccountIndex};
            const blockedUntil=Math.max(writingUntil,readOnly?0:writesUntil);
            if (isolateCourse(courseId) && writing(product) && blockedUntil > clock()) {
              await postpone({scopedGoogleQuota:true,retryAt:blockedUntil}, courseId, courseworkId);
              result.status = 'partial';
              continue;
            }
            let assignmentStep = 'register_assignment';
            try {
              if (!readOnly) await deliveryJournal?.observe(item,product.name,match,'published');
              if (!product.readOnly && beforeRollout) logScope.writeDeferred = 'before_rollout';
              if (match.errorCode) throw Object.assign(Error(match.errorCode), {code:match.errorCode});
              result.assignments++;
              const target=visit?.enabled&&!readOnly?visit.row(product.name,match.code):null;
              const checkScope=()=>audience.revalidate(courseId);
              const register=async()=>{
                await checkScope();
                return product.registerAssignment({...scope,sourceVersion,readOnly,
                  assignmentCode:match.code,templateDocumentId:match.id,course,readClassroom,accountIndex});
              };
              const receipt = target?await activation.register(target,register):await register();
              if (receipt?.ok !== true || !['registered', 'eligible'].includes(receipt.status)
                || typeof receipt.className !== 'string' || !receipt.className || (readOnly && receipt.created)) {
                throw Object.assign(Error('CTA_ASSIGNMENT_REGISTRATION_UNVERIFIED'), {code:'CTA_ASSIGNMENT_REGISTRATION_UNVERIFIED'});
              }
              if (!readOnly && receipt.status==='registered')
                await deliveryJournal?.observe(item,product.name,match,'registered',receipt);
              if (receipt.created) result.created++;
              assignmentStep = 'discover_copies';
              if(!native)await checkScope();
              const age=clock()-Date.parse(sourceVersion);
              const urgentCopy=visit?.expedited&&(!lane.work.get(courseId+'/'+courseworkId)?.attempted||
                !!lane.work.get(courseId+'/'+courseworkId)?.changedAt||age<60*60_000);
              const info={requestReason:urgentCopy?'new_or_changed':'recheck',priority:!!urgentCopy,
                ageGroup:age<60*60_000?'hour':age<24*60*60_000?'day':'old'};
              native ||= await withReason(info,()=>discover({ ...scope, shared: true, trackCopies:visit?.enabled===true,
                trackState:lane?.timing?.includes(courseId),classroomName:course.classroomName,classCode:course.classroomName,templateIds }));
              const { submissions, waitingForDocs, attachedTemplateOnly } = native.copyInventory;
              if (!countedInventory) {
                result.waitingForDocs = (result.waitingForDocs ?? 0) + waitingForDocs;
                result.attachedTemplateOnly = (result.attachedTemplateOnly ?? 0) + attachedTemplateOnly;
                countedInventory = true;
              }
              // Keep the complete inventory for activation.sync. Only rotate through eligible work.
              const paused = pausedLearners ??= readPaused && native.sources.length ? await readPaused(courseId) : new Set();
              const teacherCopies=paused.teachers?.size?native.sources.filter(row=>paused.teachers.has(row.classroom.studentId)).length:0;
              const copies = native.sources.filter(row => !paused.has(row.classroom.studentId)).sort((left, right) => classroomSourceKey(left).localeCompare(classroomSourceKey(right)));
              const key = JSON.stringify([courseId, courseworkId, product.name, match.code]);
              const cursor = (copyOffsets.get(key) ?? 0) % Math.max(1, copies.length);
              const inspectIssued=beforeRollout&&product.inspectIssuedCopy;
              const copyAction = inspectIssued || (readOnly ? product.inspectCopy : product.registerCopy);
              const ordered=copies.slice(cursor).concat(copies.slice(0,cursor));
              const batch=!copyAction?[]:target?await visit.choose(target,receipt,native,ordered,maxCopies):ordered.slice(0,maxCopies);
              if (copyAction) result.deferred += copies.length - batch.length;
              let attemptedCopies=0;
              const processCopy=async(index,source)=>{

                const { documentId, classroom } = source;
                const sourceTag = createHash('sha256').update(classroomSourceKey(source)).digest('hex').slice(0, 24);
                // Advance per copy so a limited or conflicted document cannot starve the rest of the class.
                copyOffsets.delete(key);
                if (copyOffsets.size >= 2048) copyOffsets.delete(copyOffsets.keys().next().value);
                copyOffsets.set(key, cursor + index + 1);
                const delayKey=reduceReads&&readOnly&&!target?JSON.stringify([key,accountIndex,sourceTag]):null;
                const version=classroom.sourceVersion&&JSON.stringify([sourceVersion,classroom.sourceVersion,source.submissionState,match.id]);
                if(delayKey&&inspectionDelay.waiting(delayKey,version)){
                  result.deferred++;result.status='partial';
                  emit('automatic_classroom_copy',runId,{...logScope,sourceTag,status:'deferred',reason:'stable_inspection'});
                  return;
                }
                attemptedCopies++;
                try {
                  const event={doc_id:documentId,classroom_course_id:courseId,coursework_id:courseworkId,
                    submission_id:classroom.submissionId,student_id:classroom.studentId,class_name:receipt.className};
                  const details={readClassroom,accountIndex,templateDocumentId:match.id,beforeRollout,sourceVersion};
                  // Personal copies are never served from the shared template cache.
                  if(inspectIssued){
                    details.readDocument=async()=>(await readWithTeacher(selectedReader,documentId)).document;
                    details.readFile=()=>selectedReader.docs.file(documentId);
                    details.learnerCanRead=email=>selectedReader.docs.learnerCanRead(documentId,email);
                  }
                  const task=async()=>{
                    if(!target)await checkScope();
                    return copyAction.call(product,event,match.code,receipt,details);
                  };
                  const observation=target&&visit?.observed?.(target,source);
                  const proof=await withReason({...info,requestReason:'proof',priority:!inspectIssued},()=>
                    target?activation.execute({row:target,source,product,receipt,event,details,task,checkScope}):task());
                  if(beforeRollout&&proof?.status==='historical'&&proof.documentId===documentId&&proof.assignmentCode===match.code){
                    const homework=inspectIssued&&['reading_homework','listening_homework'].includes(product.name);
                    const practice=!inspectIssued&&['reading_practice','listening_practice'].includes(product.name);
                    if(homework||practice){
                      const key=homework?'historicalHomework':'historicalPractice';
                      const reason=homework?'CTA_HOMEWORK_HISTORICAL_LAYOUT':'CTA_PRACTICE_HISTORICAL_LAYOUT';
                      result[key]=(result[key]??0)+1;
                      if(delayKey)inspectionDelay.record(delayKey,version,reason);
                      emit('automatic_classroom_copy',runId,{...logScope,sourceTag,status:'historical',reason});
                      return;
                    }
                  }
                  const permitted = readOnly ? ['eligible', 'review'] : ['pending', 'verified'];
                  if (proof?.documentId !== documentId || !permitted.includes(proof.status)) {
                    throw Object.assign(Error('CTA_DOC_RECEIPT_UNVERIFIED'), { code: 'CTA_DOC_RECEIPT_UNVERIFIED' });
                  }
                  if(delayKey)inspectionDelay.record(delayKey,version,null);
                  if(observation&&proof.status==='verified')delete observation.check;
                  result[proof.status] = (result[proof.status] ?? 0) + 1;
                  if (proof.status === 'review') result.status = 'partial';
                  const linkStatus = readOnly && proof.linkStatus;
                  if (['current','missing','conflict'].includes(linkStatus)) {
                    result.writingLinks ??= {current:0,missing:0,conflict:0};
                    result.writingLinks[linkStatus]++;
                    if (linkStatus === 'conflict') result.status = 'partial';
                  }
                  emit('automatic_classroom_copy', runId, { ...logScope, sourceTag, status: proof.status,
                    ...(inspectIssued&&proof.issuedLinkVerified===true?{issuedLinkVerified:true}:{}),
                    ...(inspectIssued&&['ready','awaiting_student'].includes(proof.confirmationState)
                      ?{confirmationState:proof.confirmationState}:{}),
                    ...(linkStatus ? {linkStatus} : {}) });
                } catch (error) {
                  const errorId = automaticCtaErrorCode(error);
                  // A pinned old copy only explains an inventory error. Preserve every other failure.
                  if(beforeRollout&&readOnly&&!target){
                    const historical=await inspectSnapshot({beforeRollout,readOnly,target,course:courseId,
                      work:courseworkId,version:sourceVersion,template:match.id,id:classroom.submissionId,
                      user:classroom.studentId,document:documentId,product:product.name,code:match.code,error:errorId},
                      {classroom:readClassroom,file:id=>selectedReader.docs.file(id),
                        canRead:(id,email)=>selectedReader.docs.learnerCanRead(id,email),
                        document:id=>readTemplate(selectedReader.docs,id)},issuedSnapshots).catch(()=>false);
                    if(historical){
                      const reason='CTA_HISTORICAL_COPY_CONFIRMED';
                      result.historicalCopies=(result.historicalCopies??0)+1;
                      if(delayKey)inspectionDelay.record(delayKey,version,reason);
                      emit('automatic_classroom_copy',runId,{...logScope,sourceTag,status:'historical',reason});
                      return;
                    }
                  }
                  if(delayKey)inspectionDelay.record(delayKey,version,errorId);
                  if (errorId === 'CTA_PENDING') result.pending++;
                  else {
                    result.status = 'partial';
                    recordFailure('automatic_classroom_copy', readOnly ? 'inspect_copy' : 'register_copy', {...logScope,sourceTag}, error);
                    if (throttled(error))return await postpone(error,courseId,courseworkId,product)?'stop':'defer';
                  }
                }
              };
              for(let index=0;index<batch.length;){
                if(lane&&clock()-started>48_000){visit.wake(0,'CTA_SCAN_BUDGET');break;}
                const width=target&&visit.expedited?copyWidth():1;
                const slice=batch.slice(index,index+width);
                const outcomes=await Promise.allSettled(slice.map((source,i)=>processCopy(index+i,source)));
                const failed=outcomes.find(entry=>entry.status==='rejected');
                if(failed)throw failed.reason;
                if(outcomes.some(entry=>entry.value==='stop'))break scan;
                if(outcomes.some(entry=>entry.value==='defer'))break;
                index+=slice.length;
              }
              if(visit?.expedited&&attemptedCopies)visit.advance(product.name);
              emit('automatic_classroom_assignment', runId, { ...logScope, status: receipt.status, created: receipt.created,
                submissions, waitingForDocs, attachedTemplateOnly, copyCount: native.sources.length, pausedCopies: native.sources.length - copies.length - teacherCopies, ...(teacherCopies?{teacherCopies}:{}), attemptedCopies, readOnly });
            } catch (error) {
              const errorId = automaticCtaErrorCode(error);
              if(assignmentStep==='register_assignment'&&['reading_practice','listening_practice'].includes(product.name)&&
                  errorId==='CLASSROOM_PRACTICE_EXISTING_SOURCE'){
                if(visit&&!readOnly)await visit.error(product.name,match.code,error);
                emit('automatic_classroom_assignment',runId,{...logScope,status:'existing',reason:errorId,readOnly});
                continue;
              }
              if(product.name==='speaking_homework' &&
                  ['CLASSROOM_SPEAKING_USE_NAME_PICKER','CLASSROOM_SPEAKING_EXISTING_SOURCE'].includes(errorId)) {
                emit('automatic_classroom_assignment',runId,{...logScope,status:'name_picker',reason:errorId,readOnly});
                continue;
              }
              result.status = 'partial';
              if(visit&&!readOnly)await visit.error(product.name,match.code,error);
              recordFailure('automatic_classroom_assignment', match.errorCode ? 'match_source' : assignmentStep, {...logScope,readOnly}, error);
              if (throttled(error) && await postpone(error, courseId, courseworkId, product)) break scan;
            }
          }
        }
        if(visit?.enabled&&!unavailable){
          const memos=templateIds.map(id=>templates.get(accountIndex+':'+id));
          if(memos.length&&memos.every(Boolean)){
            const unsupported=memos.flatMap(m=>m.unknown??[]);
            visit.markers?.(unsupported);
          }
        }
        await visit?.end();
        await settle(courseId, courseworkId);
        if (item !== promoted) offset.set(courseId, ++assignmentCursor);
      }
    }
    } finally {
      if(sweep)await sweep;
    }
    if(lane) {
      if(lane.timing){
        const queued=[...lane.pending].filter(([key,at])=>lane.tracked.has(key.split('/')[0])&&at<=clock());
        result.cadence=lane.timing.mode;
        result.backlog=queued.length;
        result.dueOldestMs=queued.length?Math.max(...queued.map(([,at])=>clock()-at)):0;
        // The persisted failure detail stores a sanitized code, not the raw error field.
        const copyReason=result.writingLinks?.conflict?'link_conflict':result.review?'copy_review':undefined;
        result.partialReason??=result.quotaDeferred?'quota':
          failures[0]?.code??copyReason??(result.status==='partial'?'inventory':'');
      }
      Object.assign(lane.state,{lastCourseId,lastScheduleCourseId,lastPriorityScheduleCourseId,
        offset:[...offset].slice(-1024),latest:[...latestCoursework].slice(-1024),copies:[...copyOffsets].slice(-2048)});
      await lane.persist();
    }
    emit('automatic_classroom_scan', runId, { ...result,
      ...(lane?{activation:lane.mode,rssMiB:Math.ceil(process.memoryUsage().rss/1048576)}:{}),elapsedMs: clock() - started });
    return failures.length ? {...result,failureDetails:failures} : result;
  };
}
