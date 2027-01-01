import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {isIP} from 'node:net';
import { PRODUCT, fail } from './service.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const prefix='/api/handout67/v1';
const practice01Integration=prefix+'/integrations/homework/practice01/';
const privateWritingActivities = new Set(['lesson4','lesson6','lesson8','practice01-ideas','practice01-outline','practice02-ideas','practice02-outline']);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function jsonBody(req,maxBytes=32768) {
  let length=0;const chunks=[];
  for await(const chunk of req) {length+=chunk.length;if(length>maxBytes)fail('BODY_TOO_LARGE',413);chunks.push(chunk);}
  try {return JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {fail('JSON_INVALID');}
}

// Nhận HTTP, kiểm origin/token và dữ liệu trước khi gọi nghiệp vụ; chỉ trả mã lỗi an toàn.
// ACK Check sau transaction. Không in bài, credential hoặc token khi SQL/AI lỗi.
export function createApi({service,fastFoodChain=false,subjectService=null,teacher=null,processor=null,origins,internalSecret,trustedProxyAddresses=[],verifySharedTeacher=null,ssoBootstrapKey=null,writingEntryKey=null,lesson5OutlineKey=null,nativeWake=null,legacyWakeSecret=null,onLesson7Transfer=()=>{}}) {
  const normalize=ip=>ip?.startsWith('::ffff:')?ip.slice(7):ip;
  const trusted=new Set(trustedProxyAddresses.map(normalize));
  function networkAddress(req){
    const peer=normalize(req.socket.remoteAddress);
    // Chỉ proxy khai rõ được cung cấp IP. Nginx nối IP thật cuối chuỗi; bỏ tiền tố do client tự gửi.
    const forwarded=req.headers['x-forwarded-for'];
    if(trusted.has(peer)&&typeof forwarded==='string'){
      const last=forwarded.split(',').at(-1).trim();
      if(isIP(last))return normalize(last);
    }
    return peer;
  }
  const limits=new Map();
  const server=createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    try {
      const origin=req.headers.origin;
      const requestUrl=new URL(req.url,'http://localhost');
      const teacherPath=requestUrl.pathname.startsWith(prefix+'/teacher/');
      if(origin && !origins.includes(origin))fail('ORIGIN_NOT_ALLOWED',403);
      if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');if(teacherPath)res.setHeader('Access-Control-Allow-Credentials','true');}
      if(req.method==='OPTIONS') {res.setHeader('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type,Authorization,X-Handout67-CSRF,If-None-Match');res.writeHead(204);res.end();return;}
      const path=requestUrl.pathname;
      const internal=path.startsWith(prefix+'/internal/');
      const nativeWakePath=path===prefix+'/internal/native-dispatch/wake';
      if(nativeWakePath) {
        if(!nativeWake||req.method!=='POST') fail('NOT_FOUND',404);
        if(origin||!legacyWakeSecret||!equal(req.headers.authorization,`Bearer ${legacyWakeSecret}`)) fail('INTERNAL_UNAUTHORIZED',401);
        const body=await jsonBody(req,512);
        if(body?.productId!==PRODUCT) fail('HANDOUT67_NATIVE_WAKE_INVALID',422);
        nativeWake();
        res.writeHead(202);res.end(JSON.stringify({queued:true}));return;
      }
      if(internal && !equal(req.headers.authorization,`Bearer ${internalSecret}`))fail('INTERNAL_UNAUTHORIZED',401);
      const lesson6Roster=path===prefix+'/roster'&&requestUrl.searchParams.get('activity')==='lesson6'&&req.method==='GET';
      const lesson6Progress=path===prefix+'/integrations/homework/lesson6/progress'&&req.method==='POST';
      const lesson6Read=!origin&&writingEntryKey&&(lesson6Roster||lesson6Progress)&&
        equal(req.headers.authorization,'Bearer '+writingEntryKey);
      const lesson3Writing=req.method==='POST'&&[prefix+'/integrations/homework/lesson3/open-writing',
        prefix+'/integrations/homework/lesson3/writing-outline',prefix+'/integrations/homework/lesson3/brainstorm'].includes(path);
      const lesson3Entry=lesson3Writing&&!origin&&writingEntryKey&&equal(req.headers.authorization,'Bearer '+writingEntryKey);
      if(lesson3Writing&&!lesson3Entry)fail('WRITING_ENTRY_REQUIRED',403);
      const lesson7Writing=path===prefix+'/integrations/homework/lesson7/open-writing'||
        path===prefix+'/integrations/homework/lesson7/writing-outline';
      const lesson7Entry=!origin&&writingEntryKey&&lesson7Writing&&req.method==='POST'&&
        equal(req.headers.authorization,'Bearer '+writingEntryKey);
      const practice01Action=req.method==='POST'&&path.startsWith(practice01Integration)
        ? path.slice(practice01Integration.length) : null;
      const practice01Entry=Boolean(practice01Action&&!origin&&writingEntryKey&&equal(req.headers.authorization,'Bearer '+writingEntryKey));
      if(practice01Action&&!practice01Entry)fail('WRITING_ENTRY_REQUIRED',403);
      const verifiedFashion=!origin&&writingEntryKey&&equal(req.headers.authorization,'Bearer '+writingEntryKey)&&
        (path.startsWith(prefix+'/integrations/homework/lesson8/')||path.startsWith(prefix+'/integrations/homework/lesson9/')||
          path===prefix+'/roster'&&['lesson8','lesson9'].includes(requestUrl.searchParams.get('activity')));
      if(!internal && path!==prefix+'/health'){
        const now=Date.now();
        // The authenticated Docs worker reads independently of the public entry budget.
        let key=practice01Entry?'writing-practice01-bridge':verifiedFashion?'writing-fashion-bridge':lesson6Read?'writing-lesson6-read':lesson7Entry?'writing-lesson7-entry':lesson3Entry?'writing-lesson3-entry':'bootstrap:'+networkAddress(req);
        const sessionPath=path.match(/^\/api\/handout67\/v1\/sessions\/([^/]+)(?:\/|$)/);
        if(sessionPath && uuid.test(sessionPath[1])) {
          service.authorizeSession(sessionPath[1],req.headers.authorization?.replace(/^Bearer /,''));
          key='session:'+sessionPath[1];
        }
        for(const [k,v] of limits)if(v.until<=now)limits.delete(k);
        if(limits.size>=10000&&!limits.has(key))fail('RATE_LIMITED',429);
        const bucket=limits.get(key)||{until:now+60000,count:0};bucket.count++;limits.set(key,bucket);
        if(bucket.count>(practice01Entry||lesson6Read||lesson7Entry||lesson3Entry||verifiedFashion?480:120)){res.setHeader('Retry-After','60');fail('RATE_LIMITED',429);}
      }
      let value,status=200;
      if(teacherPath){
        if(!teacher)fail('NOT_FOUND',404);
        const outlinePath=req.method==='GET'&&path.match(/^\/api\/handout67\/v1\/teacher\/(lesson[468])-outline\/([^/]+)$/);
        const cookieName='izone_handout67_teacher';
        const cookie=value=>`${cookieName}=${value}; Path=${prefix}/teacher; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${value?43200:0}`;
        const csrf=()=>{if(!origin||!origins.includes(origin)||req.headers['x-handout67-csrf']!=='1')fail('CSRF_REJECTED',403);};
        const raw=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
        if(path===prefix+'/teacher/config'&&req.method==='GET')value={clientId:teacher.clientId()};
        else if(path===prefix+'/teacher/legacy-session'&&req.method==='GET'){if(!ssoBootstrapKey||!equal(req.headers['x-izone-sso-bootstrap'],ssoBootstrapKey))fail('TEACHER_UNAUTHORIZED',401);value={reviewer:teacher.actor(teacher.authorize(raw))};}
        else if(path===prefix+'/teacher/session'&&req.method==='POST'){
          if(verifySharedTeacher)fail('SSO_LOGIN_REQUIRED',401);
          csrf();const login=await teacher.login((await jsonBody(req)).credential);
          res.setHeader('Set-Cookie',cookie(login.token));value={reviewer:login.reviewer};
        }else if(path===prefix+'/teacher/session'&&req.method==='DELETE'){
          csrf();res.setHeader('Set-Cookie',cookie(''));value={loggedOut:true};
        }else{
          const actor=verifySharedTeacher?teacher.fromVerifiedIdentity(await verifySharedTeacher(req)):teacher.authorize(raw);
          if(path===prefix+'/teacher/session'&&req.method==='GET')value={reviewer:teacher.actor(actor)};
          else if(path===prefix+'/teacher/classes'&&req.method==='GET')value={classes:await teacher.classes(actor,requestUrl.searchParams.get('activity')||'lesson5')};
          else if(path===prefix+'/teacher/students'&&req.method==='GET')value=await teacher.summary(actor,requestUrl.searchParams.get('class'),requestUrl.searchParams.get('activity')||'lesson5');
          else if(outlinePath){
            const [,activity,ref]=outlinePath;
            if(!uuid.test(ref))fail('NOT_FOUND',404);
            value={outline:await teacher.homeworkOutline(actor,ref,activity)};
          }

          else{
            const match=path.match(/^\/api\/handout67\/v1\/teacher\/sessions\/([^/]+)(\/(?:comments|threads|activity))?$/);
            if(!match||!uuid.test(match[1]))fail('NOT_FOUND',404);
            if(req.method==='GET'&&!match[2])value={session:await teacher.detail(actor,match[1])};
            else if(req.method==='GET'&&match[2]==='/activity')value=await teacher.activity(actor,match[1],{limit:Number(requestUrl.searchParams.get('limit')||100),before:requestUrl.searchParams.get('before'),jobRef:requestUrl.searchParams.get('job')});
            else if(req.method==='POST'&&match[2]==='/comments'){csrf();value={session:await teacher.comment(actor,match[1],await jsonBody(req))};}
            else if(req.method==='POST'&&match[2]==='/threads'){csrf();value={session:await teacher.thread(actor,match[1],await jsonBody(req))};}
            else fail('NOT_FOUND',404);
          }
        }
      }else if(path===prefix+'/health'&&req.method==='GET')value={productId:PRODUCT,version:'0.1.0',status:'alive'};
      else if(path.startsWith(prefix+'/lessons/')&&req.method==='GET'){
        const activity=path.slice((prefix+'/lessons/').length);
        if(['practice01-ideas','practice01-outline','practice02-ideas','practice02-outline'].includes(activity)&&
          (origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey)))
          fail('WRITING_ENTRY_REQUIRED',403);
        value={lesson:service.lesson(activity)};
      }
      else if(path===prefix+'/roster'&&req.method==='GET'){
        const activity=requestUrl.searchParams.get('activity')||'lesson5';
        if(privateWritingActivities.has(activity)&&!equal(req.headers.authorization,writingEntryKey&&'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const verified=!origin&&writingEntryKey&&equal(req.headers.authorization,'Bearer '+writingEntryKey);
        value={classes:await (!verified&&service.publicRoster?service.publicRoster(activity):service.roster(activity))};
      }
      else if(path===prefix+'/integrations/homework/course-practice/outline'&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        value=await service.readCourseApproval(await jsonBody(req));
      }
      else if(path===prefix+'/integrations/homework/course-practice/open'&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        value=await service.openCoursePractice(await jsonBody(req));status=201;
      }
      else if(path===prefix+'/sessions'&&req.method==='POST'){
        const input=await jsonBody(req);
        if(privateWritingActivities.has(input?.activity)&&!equal(req.headers.authorization,writingEntryKey&&'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const verifiedClassroomIdeas=!origin&&Boolean(writingEntryKey)&&equal(req.headers.authorization,'Bearer '+writingEntryKey);
        value=await service.open(input,req.headers.authorization?.replace(/^Bearer /,''),{verifiedClassroomIdeas});status=201;
      }
      else if(path===prefix+'/integrations/homework/lesson5/open'&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const {classRef,studentRef,lesson4Entry}=await jsonBody(req);
        value=await service.open({activity:'lesson5',classRef,studentRef},undefined,{verifiedLesson5:true,lesson4Entry});status=201;
      }
      else if(req.method==='POST'&&[prefix+'/integrations/homework/lesson5/handout-offer',
        prefix+'/integrations/homework/lesson5/transfer-handout',prefix+'/integrations/homework/lesson5/open-handout'].includes(path)){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const input=await jsonBody(req);
        if(path.endsWith('/open-handout')){value=await service.openClassroomLesson5(input);status=201;}
        else value=path.endsWith('/handout-offer')?{available:await service.offerClassroomLesson5(input)}:
          {transfer:await service.transferClassroomLesson5(input)};
      }
      else if(practice01Entry){
        const input=await jsonBody(req);
        if(practice01Action==='subject-choices'&&subjectService)value=await subjectService(input);
        else if(practice01Action==='open-ideas'){value=await service.openPractice01Ideas(input);status=201;}
        else if(practice01Action==='open-outline'){value=await service.transferPractice01Ideas(input);status=201;}
        else if(practice01Action==='outline-snapshot'){value={outline:await service.practice01OutlineSnapshot(input)};}
        else fail('NOT_FOUND',404);
      }
      else if(req.method==='POST'&&[prefix+'/integrations/homework/classroom-guided/open',
        prefix+'/integrations/homework/classroom-guided/outline'].includes(path)){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const input=await jsonBody(req);
        if(path.endsWith('/open')){value=await service.openClassroomGuidedWriting(input);status=201;}
        else value={outline:await service.readClassroomGuidedWritingOutline(input)};
      }
      else if(lesson3Entry){
        const input=await jsonBody(req);
        if(path.endsWith('/open-writing')){value=await service.openLesson3Writing(input);status=201;}
        else if(path.endsWith('/brainstorm')){
          if(fastFoodChain!==true)fail('NOT_FOUND',404);
          if(!input?.input || !input.command)fail('BRAINSTORM_INVALID');
          value={view:await service.brainstorm(input.input,input.command)};
        }
        else value={outline:await service.readLesson3WritingOutline(input)};
      }
      else if([prefix+'/integrations/homework/lesson7/open-writing',prefix+'/integrations/homework/lesson7/writing-outline'].includes(path)&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const input=await jsonBody(req);
        if(path.endsWith('/open-writing')){value=await service.openLesson7Writing(input);status=201;}
        else value={outline:await service.readLesson7WritingOutline(input)};
      }
      else if([prefix+'/integrations/homework/lesson7/open',prefix+'/integrations/homework/lesson7/transfer',prefix+'/integrations/homework/lesson7/handout-offer'].includes(path)&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const input=await jsonBody(req);
        if(path.endsWith('/open')){value=await service.openHomeworkLesson7(input);status=201;}
        else if(path.endsWith('/handout-offer'))value={offer:await service.offerClassroomLesson7(input)};
        else {
          const started=Date.now();
          const action={requestId:uuid.test(input?.requestId||'')?input.requestId:null,
            classRef:/^IC[0-9]+$/.test(input?.classRef||'')?input.classRef:null,
            sourceVersion:Number.isSafeInteger(input?.sourceVersion)?input.sourceVersion:null};
          try {
            const transfer=await service.transferHomeworkLesson7(input);
            onLesson7Transfer({...action,...transfer,durationMs:Date.now()-started});
            value={transfer};
          }catch(error){
            onLesson7Transfer({...action,durationMs:Date.now()-started,status:error.status===403?'denied':
              ['LESSON7_SOURCE_CHANGED','LESSON7_SOURCE_INCOMPLETE','LESSON7_TRANSFER_UNAVAILABLE','LESSON7_TRANSFER_INVALID'].includes(error.message)?error.message:'technical_failure'});
            throw error;
          }
        }
      }
      else if(req.method==='POST'&&[prefix+'/integrations/homework/lesson8/progress',
        prefix+'/integrations/homework/lesson9/practice-scope',
        prefix+'/integrations/homework/lesson9/open-practice',
        prefix+'/integrations/homework/lesson9/open-writing',prefix+'/integrations/homework/lesson9/writing-outline',
        prefix+'/integrations/homework/lesson9/transfer',prefix+'/integrations/homework/lesson9/handout-offer',
        prefix+'/integrations/homework/lesson9/open-handout',prefix+'/integrations/homework/lesson9/transfer-handout'].includes(path)){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        const input=await jsonBody(req);
        if(path.endsWith('/progress'))value={progress:await service.readFashionIdeasProgress(input)};
        else if(path.endsWith('/practice-scope'))value={scope:await service.readFashionPracticeScope(input)};
        else if(path.endsWith('/open-practice')){value=await service.openFashionPractice(input);status=201;}
        else if(path.endsWith('/open-writing')){value=await service.openLesson9Writing(input);status=201;}
        else if(path.endsWith('/writing-outline'))value={outline:await service.readLesson9WritingOutline(input)};
        else if(path.endsWith('/handout-offer'))value={available:await service.offerFashionHandout(input)};
        else if(path.endsWith('/open-handout')){value=await service.openFashionHandout(input);status=201;}
        else value={transfer:await service.transferFashionIdeas(input,{inClass:path.endsWith('/transfer-handout')})};
      }
      else if(path===prefix+'/integrations/homework/lesson5/outline'&&req.method==='POST'){
        if(origin||!lesson5OutlineKey||!equal(req.headers.authorization,'Bearer '+lesson5OutlineKey))fail('WRITING_ENTRY_REQUIRED',403);
        value={outline:await service.readHomeworkLesson5Outline(await jsonBody(req))};
      }
      else if(path===prefix+'/integrations/homework/lesson4/progress'&&req.method==='POST'){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        value={progress:await service.readLesson4Progress(await jsonBody(req))};
      }
      else if(lesson6Progress){
        if(origin||!writingEntryKey||!equal(req.headers.authorization,'Bearer '+writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        value={progress:await service.readLesson6Progress(await jsonBody(req))};
      }
      else if(path===prefix+'/internal/jobs/claim'&&req.method==='POST'){await jsonBody(req);value={jobs:nativeWake?[]:await service.claim()};}
      else if(internal){
        const match=path.match(/^\/api\/handout67\/v1\/internal\/jobs\/([^/]+)(\/(?:complete|response|process))?$/);
        if(!match || !uuid.test(match[1]))fail('NOT_FOUND',404);
        if(req.method==='GET'&&!match[2])value=await service.job(match[1]);
        else if(req.method==='POST'&&match[2]){
          const body=await jsonBody(req,match[2]==='/response'?524288:32768);
          if(body.jobRef!==match[1])fail('CALLBACK_IDENTITY_MISMATCH',409);
          if(match[2]==='/process'){if(!processor)fail('NOT_FOUND',404);value=await processor.process(body);}
          else value=await (match[2]==='/response'?service.receive(body):service.complete(body));
        }
        else fail('NOT_FOUND',404);
      } else {
        const match=path.match(/^\/api\/handout67\/v1\/sessions\/([^/]+)(?:\/(practice|responses|checks|attest|edit|threads|idea2|vocabulary\/(?:[012]|all)\/retry))?$/);
        if(!match||!uuid.test(match[1]))fail('NOT_FOUND',404);
        const ref=match[1],token=req.headers.authorization?.replace(/^Bearer /,'');
        if(token?.startsWith('writing-q51-')&&(origin||!writingEntryKey||!equal(req.headers['x-handout67-writing-entry'],writingEntryKey)))
          fail('WRITING_ENTRY_REQUIRED',403);
        if((token?.startsWith('writing4-')||token?.startsWith('writing6-classroom-')||token?.startsWith('writing-guided-')||token?.startsWith('writing7-')||token?.startsWith('writing8-')||token?.startsWith('writing9-'))&&!equal(req.headers['x-handout67-writing-entry'],writingEntryKey))fail('WRITING_ENTRY_REQUIRED',403);
        if(req.method==='GET'&&!match[2]){
          const result=await service.readForPoll(ref,token,req.headers['if-none-match']);
          if(result.etag){
            res.setHeader('ETag',result.etag);
            if(origin)res.setHeader('Access-Control-Expose-Headers','ETag');
          }
          if(result.notModified){res.writeHead(304);res.end();return;}
          value={session:result.session,...(result.lesson5IdeaTicket?{lesson5IdeaTicket:result.lesson5IdeaTicket}:{})};
        }
        else if(req.method==='GET'&&match[2]==='practice')value={practice:await service.practice(ref,token)};
        else if(req.method==='POST'&&match[2]==='practice'){value={practice:await service.savePractice(ref,token,await jsonBody(req))};status=['queued','processing'].includes(value.practice.status)?202:200;}
        else if(req.method==='PUT'&&match[2]==='responses'){
          const input=await jsonBody(req);
          value=Object.hasOwn(input??{},'displayLoss')
            ? await service.reportSaveDisplay(ref,token,input.displayLoss)
            : {session:await service.save(ref,token,input)};
        }
        else if(req.method==='POST'&&match[2]==='checks'){value=await service.check(ref,token,await jsonBody(req));status=202;}
        else if(req.method==='POST'&&match[2]==='attest')value={session:await service.attest(ref,token,await jsonBody(req))};
        else if(req.method==='POST'&&match[2]==='edit')value={session:await service.revise(ref,token,await jsonBody(req))};
        else if(req.method==='POST'&&match[2]==='threads')value={session:await service.replyComment(ref,token,await jsonBody(req))};
        else if(req.method==='POST'&&match[2]==='idea2'){value={session:await service.openIdea2(ref,token,await jsonBody(req))};}
        else if(req.method==='POST'&&match[2]?.startsWith('vocabulary/')){const input=await jsonBody(req),n=match[2].split('/')[1];value={session:await service.retryVocabulary(ref,token,n==='all'?0:Number(n),input)};}
        else fail('NOT_FOUND',404);
      }
      res.writeHead(status);res.end(JSON.stringify({ok:true,...value}));
    } catch(error) {
      const status=Number.isInteger(error.status)?error.status:500;
      if(!res.headersSent){res.writeHead(status);res.end(JSON.stringify({ok:false,error:status===500?'TECHNICAL_FAILURE':error.message}));}
      else res.end();
    }
  });
  server.requestTimeout=10000;server.headersTimeout=10000;server.keepAliveTimeout=5000;
  return server;
}
