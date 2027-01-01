import {createHash as receiptDigest} from 'node:crypto';
import {materialsReceiptDb} from './support-homework.js';
export function materialsReceiptKey(person, draft, active, pre) {
  if (!person?.ownerId || !person.courseId || !Number.isSafeInteger(draft?.runNo) || draft.runNo < 1 ||
      active?.content?.code !== '67-reading-materials-beyond-concrete-matching-information-nen-cap-1' ||
      active.content.version !== 'materials-mi-nen-l1-20261209-v2' ||
      pre !== 'izone-materials-canteen-20261209-v6' ||
      !active.grader?.pins?.sha256 || draft.graderHash !== active.grader.pins.sha256) return null;
  return receiptDigest('sha256').update(JSON.stringify(['materials-browser-v1',person.courseId,person.ownerId,
    draft.runNo,active.content.code,active.content.version,draft.graderHash,pre])).digest('hex');
}
import {deliveryEvidence} from './delivery67.mjs';
import {reviewerSubject} from './web-review-store.mjs';
import {addSupport,teacherReport67,entryMode67} from './support-homework.js';
import {SupportError,lib as lib67} from './support67.js';
/**
 * Nhận identity từ middleware máy chủ, không nhận owner từ JSON học viên.
 * Trả nháp/kết quả đúng phạm vi; lỗi CAS, thiếu bài và lỗi chấm có mã riêng.
 * Bộ route không tự mở đăng nhập giả; fixture chỉ có ở entrypoint thử localhost.
 */
import { releasedDetails } from './green-roofs-details.mjs';
import express from 'express';
import {z} from 'zod';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {WebGradingError} from './web-grader.js';
import {READING_ENTRY_HEADER} from './web-owner-entry.js';
import {openWebObservationStream} from './web-observation-stream.js';
import {assertMaterialsSupportScope} from './materials-support.js';
import {isClassroomHomeworkScope} from './web-classroom-homework-source.js';
const ANNOTATION_LIMIT=300;
const makeSaveInput=(flagCount=4)=>z.object({baseRevision:z.number().int().nonnegative(),mutationId:z.uuid(),body:z.object({answers:z.record(z.string(),z.string().max(12000)),annotations:z.array(z.record(z.string(),z.unknown())).max(ANNOTATION_LIMIT),notes:z.string().max(16000),flags:z.array(z.number().int().min(1).max(flagCount)).max(flagCount)}).strict()}).strict();
const submitInput=z.object({revision:z.number().int().positive(),requestId:z.uuid()}).strict();
const id=z.uuid();
const documentIdInput=z.string().regex(/^[A-Za-z0-9_-]{20,200}$/);
const adminAuth=(q,key)=>{
  const expected=Buffer.from(key||''),actual=Buffer.from(String(q.headers.authorization||'').replace(/^Bearer /,''));
  if(expected.length<32||expected.length!==actual.length||!timingSafeEqual(actual,expected))
    throw new WebGradingError('WEB_UNAUTHORIZED',401);
};

export async function authenticateReading67Homework(q,{authenticate,ownerEntry,classroomHomework,materialsSupport}){
  const docId=q.headers[READING_ENTRY_HEADER];
  const review=!!lib67&&['/support67','/draft','/submit','/audio','/api/listening-homework67/audio','/lesson','/sc3/state','/sc3/draft','/sc3/check','/sc3/submit','/mi2','/mn2/state','/mn2/check','/mn2/submit','/mn2/draft','/mn2/mark','/mn2/unmark','/mn2/reset','/learner-v2/submit'].includes(q.path);
  const native=await classroomHomework?.authenticate(q,docId,{
    describe:q.path==='/lesson'||review,
    ...(materialsSupport&&['/lesson','/materials-receipt'].includes(q.path)||review?{includeMaterialsAuthority:true}:{}),
  });
  if(native)return native;
  const legacy=await authenticate(q);
  if(!legacy)throw new WebGradingError('WEB_UNAUTHORIZED',401);
  if(docId&&classroomHomework&&await classroomHomework.entry(docId))throw new WebGradingError('WEB_UNAUTHORIZED',401);
  if(docId&&ownerEntry)await ownerEntry.assert(docId,legacy);
  if(review&&ownerEntry?.delivery&&process.env.K67_DELIVERY_RULES){
    const person={...legacy};
    Object.defineProperty(person,deliveryEvidence,{value:()=>ownerEntry.delivery(legacy,docId)});
    return person;
  }
  return legacy;
}
export function createReading67WebRouter({sc3,store,content,grader,authenticate,identity,config={},homework,registerCta,adminKey,practice,ownerEntry,classroomHomework,registerClassroomCopy,journal,materialsSupport,materialsRevisions,butterflies,support67Stores}){
  assertMaterialsSupportScope(materialsRevisions?.candidate.content??content,materialsSupport);
  if(journal)store=journal.observe(store);
  const baseSaveInput=makeSaveInput(config.flagCount||4);
  const saveInput=materialsRevisions?baseSaveInput.extend({contentVersion:z.string().min(1).max(100).optional()}):baseSaveInput;
  const questionNumbers=content.questions?.map(q=>q.number)||[1,2,3,4];
  const lessonSaveInput=['tfng','green-roofs','matching_people','sentence_completion'].includes(content.type)?saveInput.extend({body:saveInput.shape.body.extend({flags:z.array(z.number().int().refine(n=>questionNumbers.includes(n))).max(questionNumbers.length)})}):saveInput;
  const router=express.Router();router.use(express.json({limit:'250kb',strict:true}));
  const route=fn=>(q,r,next)=>Promise.resolve(fn(q,r)).catch(next);
  const parse=(schema,value)=>{const result=schema.safeParse(value);if(!result.success)throw new WebGradingError('WEB_INVALID_INPUT',400);return result.data;};
  const ref=z.object({classId:z.string().regex(/^-?[1-9]\d{0,18}$/),studentRef:z.uuid()}).strict();
  const teacherRef=ref.extend({
    classId:z.string().max(61).refine(value=>/^-?[1-9]\d{0,18}$/.test(value)||isClassroomHomeworkScope(value)),
  });
  const makeScope=person=>({ownerId:person.ownerId,courseId:person.courseId,code:content.code,version:content.version});
  const scope=q=>({...makeScope(q.webIdentity),...(q.butterfliesAccess?{butterflies:q.butterfliesAccess}:{})});
  const versionContent=version=>materialsRevisions?.contentForVersion(version)??content;
  const revisionContext=current=>materialsRevisions?{
    storageVersion:materialsRevisions.storageVersion,
    alternateContent:materialsRevisions.alternateContent(current.version),
  }:{};
  const viewAttempt=async(s,attemptId,includeContent,student=false)=>{
    const raw=await store.attempt(s,attemptId);
    const attempt=student?releasedDetails(s,attemptId,raw):raw;
    return materialsRevisions&&includeContent?{...attempt,content:versionContent(attempt.contentVersion)}:attempt;
  };
  function draftReceipt(q,r,value){
    const readingJournal=journal?.context(scope(q),value.runNo);
    if(readingJournal){r.set('Cache-Control','no-store');return {ok:true,...value,[config.journalField==='listeningJournal'?'listeningJournal':'readingJournal']:readingJournal};}
    return {ok:true,...value};
  }

  // Client mới chỉ cần biên nhận; receipt bền và GET nháp vẫn giữ nguyên toàn bộ bài.
  const saveResponse=(q,value)=>{if(q.query.ack!=='compact-v1')return {ok:true,...value};const {body:_body,...receipt}=value;return {ok:true,...receipt,responseFormat:'draft-ack-v1'};};
  const requireOpen=()=>{if(config.studentsOpen===false)throw new WebGradingError('CLASS_NOT_OPEN',423);};
  const observing=!!(store?.observations&&identity?.observeStudent&&identity?.observeTeacher);
  const observedScope=(s,q)=>({...s,...(practice?{practice:true}:{}),...(q.query.attemptId?{attemptId:parse(id,q.query.attemptId)}:{})});
  async function observedStatus(s,q,r){const value=await store.observations.readOnce(observedScope(s,q));if(value.attemptMissing)throw new WebGradingError('ATTEMPT_NOT_FOUND',404);r.json({ok:true,...value});}
  async function observedStream(s,q,r,guard,document){const selected=observedScope(s,q);if(selected.attemptId)await store.attempt(s,selected.attemptId);openWebObservationStream({request:q,response:r,hub:store.observations,scope:selected,guard,document});}
  if(registerCta){
    const text=z.string().trim().min(1).max(200);
    const ctaEvent=z.object({doc_id:z.string().regex(/^[A-Za-z0-9_-]{20,200}$/),classroom_course_id:text,coursework_id:text,submission_id:text,student_id:text,class_name:text,check_only:z.literal(true).optional()});
    router.post('/admin/register-cta',route(async(q,r)=>{
      adminAuth(q,adminKey);
      r.json({ok:true,...await registerCta(parse(ctaEvent,q.body),{allowPending:config.studentsOpen!==false})});
    }));
  }
  if(classroomHomework){
    const classroomId=z.string().regex(/^[1-9][0-9]{0,19}$/);
    const source=z.object({classroom_course_id:classroomId,coursework_id:classroomId,
      check_only:z.literal(true).optional()}).strict();
    const assignment=source.extend({source_version:z.string().datetime({offset:true})});
    const copy=source.extend({doc_id:documentIdInput,submission_id:z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
      student_id:z.string().regex(/^[1-9][0-9]{0,39}$/)});
    router.post('/admin/classroom-assignment',route(async(q,r)=>{
      adminAuth(q,adminKey);requireOpen();
      r.json({ok:true,...await classroomHomework.registerAssignment(parse(assignment,q.body))});
    }));
    router.post('/admin/classroom-copy',route(async(q,r)=>{
      adminAuth(q,adminKey);requireOpen();
      r.json({ok:true,...await registerClassroomCopy(parse(copy,q.body))});
    }));
    router.post('/student/classroom/name-picker',route(async(q,r)=>{
      requireOpen();
      const {documentId,choice}=parse(z.object({documentId:documentIdInput,
        choice:z.object({classId:classroomId,studentRef:z.uuid()}).strict().optional()}).strict(),q.body);
      r.set('Cache-Control','no-store').json(await classroomHomework.namePicker(documentId,choice));
    }));
    router.post('/student/classroom/challenge',route(async(q,r)=>{
      requireOpen();
      const {documentId}=parse(z.object({documentId:documentIdInput}).strict(),q.body);
      r.set('Cache-Control','no-store').json({ok:true,...await classroomHomework.challenge(documentId)});
    }));
    router.post('/student/classroom/login',route(async(q,r)=>{
      requireOpen();
      const {documentId,credential}=parse(z.object({documentId:documentIdInput,credential:z.string().min(10).max(10000)}).strict(),q.body);
      r.set('Cache-Control','no-store').json(await classroomHomework.login(documentId,credential));
    }));
  }
  if(identity){
    router.get('/config',route(async(_q,r)=>{await ownerEntry?.refresh?.();r.json({ok:true,version:4,autoRole:true,title:content.title,code:content.code,lesson:content.lesson||10,type:content.type||'materials',...config,accountRequired:!!identity.enrollment,capabilities:{compactDraftAck:true,stateStream:observing,practiceState:observing&&!!practice},...(ownerEntry?{ownerEntry:ownerEntry.publicPolicy}:{})});}));
    if(ownerEntry||classroomHomework)router.get('/entry',route(async(q,r)=>{
      requireOpen();
      const documentId=parse(documentIdInput,q.query.documentId);
      const entry=(await classroomHomework?.entry(documentId))||(await ownerEntry?.resolve(documentId));
      if(!entry)throw new WebGradingError('HOMEWORK_ENTRY_NOT_FOUND',404);
      r.set('Cache-Control','no-store').json({ok:true,entry});
    }));
    router.get('/classes',route(async(_q,r)=>r.json({ok:true,classes:await (identity.enrollment??identity).classes()})));
    router.get('/classes/:classId/students',route(async(q,r)=>r.json({ok:true,students:await (identity.enrollment??identity).roster(q.params.classId)})));
    const identityInput=z.object({studentRef:z.uuid().optional(),identity:z.object({authority:z.literal('erp-contact'),id:z.string().regex(/^[1-9]\d{0,18}$/)}).strict().optional(),classCode:z.string().regex(/^[A-Z0-9._-]{2,32}$/).optional()}).strict().refine(v=>!!v.studentRef!==!!v.identity);
    router.post('/identity/resolve',route(async(q,r)=>r.json(await (identity.enrollment??identity).resolve(parse(identityInput,q.body)))));
    router.post('/student/login',route(async(q,r)=>{requireOpen();const selected=parse(ref,q.body);if(ownerEntry&&q.headers[READING_ENTRY_HEADER])await ownerEntry.assert(q.headers[READING_ENTRY_HEADER],{ownerId:selected.studentRef,courseId:selected.classId});r.json(await identity.loginStudent(selected,{code:content.code,ticket:/^Bearer ([\w-]{43})$/.exec(q.headers.authorization||'')?.[1]}));}));
    router.post('/student/logout',route(async(q,r)=>{await classroomHomework?.logout(q);await identity.logoutStudent(q);r.json({ok:true});}));
    router.post('/teacher/login',route(async(q,r)=>r.json(await identity.loginTeacher(q,r,parse(z.object({credential:z.string().min(10).max(10000),remember:z.boolean().default(true)}).strict(),q.body)))));
    router.post('/teacher/logout',route(async(q,r)=>{if(q.headers['x-izone-csrf']!=='1')throw new WebGradingError('CSRF_REJECTED',403);await identity.logoutTeacher(q,r);r.json({ok:true});}));
    if(['mn2','mi2'].includes(sc3?.flag)){
      router.use('/teacher',(q,r,next)=>{r.set('Cache-Control','private, no-store');next();});
    }
    router.get('/teacher/classes',route(async(q,r)=>{
      const classes=await identity.teacherClasses(q);
      const enabled=process.env.READING67_REVIEW_SUBJECT;
      const reviewer=enabled && await identity.teacherSubject?.(q)===enabled;
      r.set('Cache-Control','private, no-store');
      r.json({ok:true,classes,...(reviewer?{reviewer:true}:{})});
    }));
    router.get('/teacher/students/:classId',route(async(q,r)=>{await identity.authorizeTeacher(q,r,q.params.classId);r.json({ok:true,students:await identity.roster(q.params.classId)});}));
    const teacherScope=async(q,r,params=q.params,checkClass=id=>identity.authorizeTeacher(q,r,id))=>{
      const p=parse(teacherRef,{classId:params.classId,studentRef:params.studentRef});
      const scope=makeScope({ownerId:p.studentRef,courseId:p.classId});
      if(!isClassroomHomeworkScope(p.classId)){
        await checkClass(p.classId);
        return {...p,scope,rosterClassId:p.classId,rosterStudentRef:p.studentRef};
      }
      if(!classroomHomework)throw new WebGradingError('HOMEWORK_ENTRY_NOT_FOUND',404);
      const target=await classroomHomework.teacherTarget(p.classId,p.studentRef);
      await checkClass(target.classId);
      await target.assertCurrent();
      return {...p,scope,rosterClassId:target.classId,rosterStudentRef:target.studentRef,assertCurrent:target.assertCurrent};
    };
    sc3?.bind(router,teacherScope,true);
    if(store?.reviews){
      for(const queue of [store.reviews,sc3?.reviews].filter(Boolean))if(identity.reviewAuthority)queue.bindAuthority(async (course,owner,subject)=>{
        const target=isClassroomHomeworkScope(course)?await classroomHomework?.teacherTarget(course,owner):null;
        if(!target && isClassroomHomeworkScope(course))return false;
        if(!await identity.reviewAuthority(target?.classId??course,subject))return false;
        if(target)await target.assertCurrent();
        else if(!await identity.member(course,owner))return false;
        return true;
      });
      const reviewPath='/teacher/reviews/:classId/:studentRef';
      const reviewAccess=async(q,r,params)=>{
        r.set('Cache-Control','private, no-store');
        const p=await teacherScope(q,r,params);
        const authorize=async()=>{
          const session=await identity.authorizeTeacher(q,r,p.rosterClassId,{fresh:true});
          const subject=reviewerSubject(session);
          if(!p.assertCurrent && !await identity.member(p.rosterClassId,p.rosterStudentRef))
            throw new WebGradingError('REVIEW_DENIED',403);
          await p.assertCurrent?.();
          return subject;
        };
        const active=sc3?.reviews&&await sc3.selected(p.scope);
        return {scope:active?{...p.scope,version:sc3.version}:p.scope,authorize,queue:active?sc3.reviews:store.reviews};
      };
      if(sc3?.compressionReview){
        const endpoint=reviewPath+'/compressions/current';
        const decision=z.object({check:z.uuid(),request:z.uuid(),key:z.string().max(80),
          token:z.string().regex(/^[0-9a-f]{64}$/),kind:z.enum(['correct','partial','incorrect']),
          note:z.string().trim().min(3).max(240)}).strict();
        const resolveCompression=async(q,r,write)=>{
          if(write&&q.headers['x-izone-csrf']!=='1')throw new WebGradingError('CSRF_REJECTED',403);
          const {scope,authorize}=await reviewAccess(q,r);
          const data=await sc3.compressionReview(scope,authorize,write?parse(decision,q.body):null);
          r.json({ok:true,...data});
        };
        router.get(endpoint,route((q,r)=>resolveCompression(q,r,false)));
        router.post(endpoint,route((q,r)=>resolveCompression(q,r,true)));
      }
      router.get('/teacher/reviews',route(async(q,r)=>{
        r.set('Cache-Control','private, no-store');
        const actor=reviewerSubject({google_subject:await identity.teacherSubject?.(q)});
        const candidates=await store.reviews.assigned(content.code,content.version,actor);
        if(sc3?.reviews)candidates.push(...await sc3.reviews.assigned(content.code,sc3.version,actor));
        const includeCompression=q.query.includeCompression==='1'&&typeof sc3?.compressionReview?.candidates==='function';
        if(includeCompression)candidates.push(...await sc3.compressionReview.candidates());
        // Mỗi lớp chỉ gia hạn phiên một lần trong yêu cầu này. Vẫn xét riêng từng học viên.
        const checked=new Map();
        const checkClass=id=>{
          if(!checked.has(id))checked.set(id,identity.authorizeTeacher(q,r,id,{fresh:true}).then(session=>{
            if(reviewerSubject(session)!==actor)throw new WebGradingError('REVIEW_DENIED',403);
          }));
          return checked.get(id);
        };
        const cases=[];
        for(const candidate of candidates){
          try{
            const p=await teacherScope(q,r,candidate,checkClass);
            if(!p.assertCurrent&&!await identity.member(p.rosterClassId,p.rosterStudentRef))continue;
            if(candidate.compression){
              const {items}=await sc3.compressionReview(p.scope,async()=>actor);
              const pending=items.filter(item=>!item.kind).length;
              if(pending)cases.push({...candidate,pending});
            }else cases.push(candidate);
          }catch(e){if(![403,404].includes(e.status))throw e;}
        }
        if(reviewerSubject({google_subject:await identity.teacherSubject?.(q)})!==actor)
          throw new WebGradingError('REVIEW_DENIED',403);
        r.json({ok:true,cases,...(includeCompression?{compressionIncluded:true}:{})});
      }));
      router.get(reviewPath,route(async(q,r)=>{
        const {scope,authorize,queue}=await reviewAccess(q,r);
        r.json({ok:true,cases:await queue.list(scope,await authorize())});
      }));
      const detail=async(q,r,action)=>{
        const {scope,authorize,queue}=await reviewAccess(q,r);
        r.json({ok:true,review:await queue.inspect(scope,parse(id,q.params.id),authorize,action,content)});
      };
      router.get(reviewPath+'/:id',route((q,r)=>detail(q,r)));
      router.post(reviewPath+'/:id',route(async(q,r)=>{
        if(q.headers['x-izone-csrf']!=='1')throw new WebGradingError('CSRF_REJECTED',403);
        const action=parse(z.object({kind:z.enum(['claim','release','draft','missing','submit','final']),id:z.uuid(),
          revision:z.number().int().positive(),draft:z.unknown().optional(),reason:z.string().optional(),
          evidence:z.string().optional(),patches:z.array(z.unknown()).max(100).optional()}).strict(),q.body);
        return detail(q,r,action);
      }));
    }
    router.get('/teacher/work/:classId/:studentRef',route(async(q,r)=>{const p=await teacherScope(q,r);const member=(await identity.roster(p.rosterClassId)).find(s=>s.studentRef===p.rosterStudentRef);const draft=await store.draft(p.scope),current=versionContent(draft.contentVersion);r.json({ok:true,...(member?await teacherReport67(materialsRevisions?.candidate.content??current,p,(['mn2','mi2'].includes(sc3?.flag)&&await sc3.supportDraft?.(p.scope))||draft,identity,support67Stores):{}),content:sc3?{...current,[sc3.flag??'sc3']:await sc3.selected(p.scope)}:current,...revisionContext(current),identity:{ownerId:p.studentRef,courseId:p.classId,name:member?.name||'Học viên không còn trong danh sách đang học',className:p.classId},draft,attempts:await store.history(p.scope),archives:await store.archives(p.scope),firstCompleted:await store.firstCompleted(p.scope),readonly:true});}));
    router.get('/teacher/work/:classId/:studentRef/attempts/:id',route(async(q,r)=>{const p=await teacherScope(q,r);r.json({ok:true,...await viewAttempt(p.scope,parse(id,q.params.id),q.query.includeContent==='1')});}));
    if(observing){
      router.get('/teacher/work/:classId/:studentRef/status',route(async(q,r)=>{const p=await teacherScope(q,r);await observedStatus(p.scope,q,r);}));
      router.get('/teacher/work/:classId/:studentRef/events',route(async(q,r)=>{const p=await teacherScope(q,r);const guard=identity.observeTeacher(q,p.rosterClassId);
        const verify=guard.verify;
        guard.verify=async observation=>{await p.assertCurrent?.();return verify(observation);};
        await observedStream(p.scope,q,r,guard);}));
    }
    if(practice)router.get('/teacher/work/:classId/:studentRef/practice',route(async(q,r)=>{const p=await teacherScope(q,r);r.json(await practice.status(p.scope,q.query.attemptId?parse(id,q.query.attemptId):undefined));}));
  }
  if(journal){
    const collect=route(async(q,r)=>{
      const reply=await journal.collect({method:q.method,headers:q.headers,body:q.body});
      r.set(reply.headers).status(reply.status).json(reply.body);
    });
    router.options('/journal-events',collect);
    router.post('/journal-events',collect);
  }
  router.use(async(q,r,next)=>{try{requireOpen();q.webIdentity=await authenticateReading67Homework(q,{authenticate,ownerEntry,classroomHomework,materialsSupport:materialsSupport||butterflies});next();}catch(error){next(error);}});
  if(journal?.recoverContexts){
    router.post('/journal-context',route(async(q,r)=>{
      r.set('Cache-Control','no-store');
      const input=parse(z.object({bindingIds:z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(16),lane:z.enum(['preferred','cloud','collector']).optional()}).strict(),q.body);
      const contexts=await journal.recoverContexts(scope(q),input.bindingIds,input.lane);
      r.json({ok:true,contexts});
    }));
  }
  // Browser observation only. This never grants access, changes grades or unlocks a lesson.
  if(materialsSupport&&materialsRevisions)router.post('/materials-receipt',route(async(q,r)=>{
    if(q.headers['x-izone-csrf']!=='1')throw new WebGradingError('CSRF_REJECTED',403);
    const input=parse(z.object({key:z.string().regex(/^[a-f0-9]{64}$/),completed:z.tuple([z.literal(true),z.literal(true),z.literal(true),z.literal(true)])}).strict(),q.body);
    const draft=await store.draft(scope(q));
    const active=materialsRevisions.byPin(draft.graderHash);
    const bundle=await materialsSupport.forLearner(q.webIdentity);
    const pre=bundle?.preHomework?.version;
    const key=materialsReceiptKey(q.webIdentity,draft,active,pre);
    if(!key||key!==input.key)throw new WebGradingError('LESSON_VERSION_CHANGED',409);
    const db=materialsReceiptDb(support67Stores);
    await db.query('INSERT INTO reading_listening67.k67_support_progress(scope,state) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [key,{source:'materials_browser_completed',pre,run:draft.runNo,version:active.content.version,grader:draft.graderHash,at:new Date().toISOString()}]);
    r.json({ok:true});
  }));
  const supportOptions={sc3,content:materialsRevisions?.candidate.content??content,identity,store,route,scope,support67Stores};
  if(butterflies)router.get('/lesson',async(q,r,next)=>{
    try{
      r.set('Cache-Control','no-store');
      const lessonFlow=await butterflies.open(scope(q),q.webIdentity,()=>entryMode67(q,supportOptions));
      if(lessonFlow?.stage==='pre')return r.json({ok:true,identity:q.webIdentity,butterflies:lessonFlow});
      q.lessonFlow67=lessonFlow;
      next();
    }catch(error){next(error);}
  });
  addSupport(router,supportOptions);
  sc3?.bind(router,q=>({scope:scope(q)}));
  router.get('/lesson',route(async(q,r)=>{
    const lessonFlow=q.lessonFlow67;
    const learningSupport=await materialsSupport?.forLearner(q.webIdentity,q.mode67);
    if(materialsSupport)r.set('Cache-Control','no-store');
    const draft=materialsRevisions?await store.draft(scope(q)):null;
    const active=materialsRevisions?.byPin(draft.graderHash)??{content,grader};
    const receiptKey=learningSupport&&materialsReceiptKey(q.webIdentity,draft,active,learningSupport.preHomework?.version);
    if(receiptKey)r.set('Cache-Control','no-store');
    return r.json({ok:true,...q.support67,content:sc3?{...active.content,[sc3.flag??'sc3']:await sc3.selected(scope(q))}:active.content,...(!butterflies||lessonFlow?revisionContext(active.content):{}),
      ...(lessonFlow?{butterflies:lessonFlow}:{}),identity:q.webIdentity,grader:{hash:active.grader.pins.sha256,version:active.grader.pins.workflowVersion},mode:'local_test_real_grading',...(learningSupport?{learningSupport:receiptKey?{...learningSupport,receiptKey}:learningSupport}:{})});
  }));
  if(butterflies){
    router.post('/butterflies/progress',route(async(q,r)=>{
      r.set('Cache-Control','no-store');
      r.json({ok:true,...await butterflies.progress(scope(q),q.body)});
    }));
    router.use((q,r,next)=>{
      butterflies.guard(scope(q),q).then(access=>{q.butterfliesAccess=access;next();},next);
    });
  }
  router.get('/draft',route(async(q,r)=>r.json(draftReceipt(q,r,await store.draft(scope(q))))));
  if(observing){
    router.get('/status',route((q,r)=>observedStatus(scope(q),q,r)));
    router.get('/events',route(async(q,r)=>{
      const documentId=q.headers[READING_ENTRY_HEADER];
      const native=q.webIdentity.classroomHomework===true;
      const guard=native?classroomHomework.observe(q,documentId,q.webIdentity):identity.observeStudent(q,q.webIdentity);
      const verify=guard.verify;
      guard.verify=async row=>{requireOpen();return verify(row);};
      const document=!native&&ownerEntry&&documentId?ownerEntry.observation(documentId,q.webIdentity):undefined;
      await observedStream(scope(q),q,r,guard,document);
    }));
  }
  if(practice){
    router.get('/practice',route(async(q,r)=>r.json(await practice.status(scope(q),q.query.attemptId?parse(id,q.query.attemptId):undefined))));
    router.post('/practice',route(async(q,r)=>{
      const links=z.array(z.string().min(1).max(500)).max(3),version=z.number().int().nonnegative();
      if(q.body?.draftAction){
        const request=parse(z.union([z.object({draftAction:z.literal('read')}).strict(),
          z.object({draftAction:z.literal('save'),version,links,saved:z.number().int().min(0).max(2)}).strict(),
          z.object({draftAction:z.literal('resume'),version}).strict()]),q.body);
        return r.set('Cache-Control','no-store').json(await practice.draft(scope(q),request));
      }
      const body=parse(z.union([z.object({url:z.string().min(1).max(500),requestId:z.uuid()}).strict(),z.object({links:links.min(1),version,requestId:z.uuid()}).strict()]),q.body);
      r.status(202).json(await practice.save(scope(q),body));
    }));
  }
  router.get('/homework',route(async(q,r)=>r.json({ok:true,...(homework?await homework.status(scope(q)):{status:'not_applicable'})})));
  router.put('/draft',route(async(q,r)=>{
    const annotations=q.body?.body?.annotations;
    if(Array.isArray(annotations)&&annotations.length>ANNOTATION_LIMIT)
      throw new WebGradingError('ANNOTATION_LIMIT',400,{limit:ANNOTATION_LIMIT});
    r.json(saveResponse(q,await store.save(scope(q),parse(lessonSaveInput,q.body))));
  }));
  router.get('/submit-receipt',route(async(q,r)=>{
    r.set('Cache-Control','private, no-store');
    const positive=z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(z.number().int().max(2147483647));
    const input=parse(z.object({requestId:z.uuid(),revision:positive,runNo:positive}).strict(),q.query);
    const receipt=await store.readSubmitReceipt(scope(q),input);
    r.json({ok:true,receipt});
  }));
  router.post('/submit',route(async(q,r)=>r.status(202).json({ok:true,...await store.submit(scope(q),parse(submitInput,q.body))})));
  router.get('/attempts',route(async(q,r)=>r.json({ok:true,attempts:await store.history(scope(q)),archives:await store.archives(scope(q)),firstCompleted:await store.firstCompleted(scope(q))})));
  router.post('/reset',route(async(q,r)=>r.json(draftReceipt(q,r,await store.reset(scope(q),parse(z.object({baseRevision:z.number().int().nonnegative(),mutationId:z.uuid()}).strict(),q.body))))));
  router.get('/attempts/:id',route(async(q,r)=>r.json({ok:true,...await viewAttempt(scope(q),parse(id,q.params.id),q.query.includeContent==='1',true)})));
  router.use((error,q,r,_next)=>{
    const known=error instanceof WebGradingError||error instanceof SupportError||
      (q.path==='/teacher/reviews'||q.path.startsWith('/teacher/reviews/')) && [403,409].includes(error.status) && /^[A-Z_]{2,60}$/.test(error.code);
    const tooLarge=error.type==='entity.too.large';
    if(q.method==='PUT'&&q.path==='/draft'&&(tooLarge||['ANNOTATION_LIMIT','WEB_INVALID_INPUT','DRAFT_REVISION_CONFLICT','LESSON_VERSION_CHANGED'].includes(error.code))){
      const draft=q.body?.body;
      console.warn(JSON.stringify({event:'reading_homework_draft_rejected',version:1,requestId:randomUUID(),action:'save',
        lessonCode:content.code,classId:q.webIdentity?.courseId,studentRef:q.webIdentity?.ownerId,
        mutationId:z.uuid().safeParse(q.body?.mutationId).data,
        revision:Number.isSafeInteger(q.body?.baseRevision)?q.body.baseRevision:undefined,
        reason:tooLarge?'DRAFT_TOO_LARGE':error.code,
        annotationCount:Array.isArray(draft?.annotations)?draft.annotations.length:undefined,annotationLimit:ANNOTATION_LIMIT,
        requestBytes:tooLarge?error.length:Buffer.byteLength(JSON.stringify(q.body??null))}));
    }
    const status=known?error.status:error.type==='entity.parse.failed'?400:tooLarge?413:503;
    const code=known?error.code:tooLarge?'DRAFT_TOO_LARGE':'WEB_UNAVAILABLE';
    const isCtaRegistration=q.method==='POST'&&['/admin/register-cta','/admin/classroom-assignment','/admin/classroom-copy'].includes(q.path);
    let diagnostic;
    if(isCtaRegistration&&status>=500){
      const requestId=randomUUID();
      const reason=error.name==='TimeoutError'?'CTA_HOMEWORK_DEPENDENCY_TIMEOUT'
        :code==='CTA_PENDING'?'CTA_HOMEWORK_READBACK_PENDING':'CTA_HOMEWORK_REGISTRATION_FAILED';
      diagnostic={requestId,ctaDiagnostic:{reason}};
      console.warn(JSON.stringify({event:'reading_homework_cta_rejected',version:1,requestId,
        lessonCode:content.code,endpoint:q.path,reason,code,status}));
    }
    r.status(status).json({ok:false,error:code,...(known?{details:error.details}:{}),...diagnostic});
  });return router;
}
