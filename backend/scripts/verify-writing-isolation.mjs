// First argument is the paired Writing Homework service directory.
import {writingIsolationMode} from '../src/reading-listening67/classroom-cta-automatic.js';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {createAutomaticClassroomCtaScan,createFastFoodCtaAdapter} from '../test-support/classroom-inventory-fixture.js';
import {createK67InternalClient} from '../src/reading-listening67/classroom-cta-clients.js';
const paired=name=>import(pathToFileURL(resolve(process.argv[2],'src',name)).href);
const {createApp}=await paired('app.mjs');
const {createGoogleRequestBudget,withGoogleTraffic}=await paired('google-request-budget.mjs');
const courseId = '100', courseWorkId = '200';
const template = 'fixture_fast_food_template_long';
const copy = 'fixture_fast_food_personal_copy';
const code = 'hw-writing-67-fast-food';
const className = 'QA outside K67';
const sourceVersion = '2026-12-05T06:00:00Z';
const base = 'courses/' + courseId + '/courseWork';
const work = {
  id: courseWorkId, courseId, state: 'PUBLISHED', workType: 'ASSIGNMENT', updateTime: sourceVersion,
  materials: [{ driveFile: { shareMode: 'STUDENT_COPY', driveFile: { id: template } } }],
};
function fixture() {
  let hasCopy = false;
  const read = async id => {
    assert.equal(id, template);
    return { documentId: id, revisionId: 'template-revision', body: { content: [
      { paragraph: { elements: [{ textRun: { content: code + '\n' } }] } },
    ] } };
  };
  const calls = [];
  const get = async path => {
    if (path === 'courses') return { courses: [{ id: courseId, name: className, courseState: 'ACTIVE' }] };
    if (path === base) return { courseWork: [work] };
    if (path === base + '/' + courseWorkId) return work;
    assert.equal(path, base + '/' + courseWorkId + '/studentSubmissions');
    const documents = [template, ...(hasCopy ? [copy] : [])];
    return { studentSubmissions: [
      { id: 'submission', userId: '300', courseId, courseWorkId, assignmentSubmission: {
        attachments: documents.map(id => ({ driveFile: { id, alternateLink: 'https://docs.google.com/document/d/' + id + '/edit' } })),
      } },
    ] };
  };
  const submit = async event => {
    calls.push(event);
    if (event.operation === 'inspect_writing_copy') {
      assert.deepEqual(event, {operation:'inspect_writing_copy',assignmentId:'assignment',assignmentCode:code,
        contentVersion:1,templateDocumentId:template,event:{doc_id:copy,classroom_course_id:courseId,
          coursework_id:courseWorkId,submission_id:'submission',student_id:'300',class_name:className}});
      return {ok:true,status:'eligible',assignmentId:'assignment',assignmentCode:code,contentVersion:1,
        documentId:copy,linkStatus:'current'};
    }
    if (event.operation) {
      assert.deepEqual(event, { operation: 'register_fast_food', courseId, courseWorkId, sourceVersion, readOnly: event.readOnly });
      return { ok: true, status: 'registered', assignmentId: 'assignment', contentVersion:1, created: calls.length === 1 && !event.readOnly, className };
    }
    assert.equal(event.doc_id, copy);
    assert.equal(event.student_id, '300');
    return { documentId: copy, status: 'verified' };
  };
  return { get, docs: { read }, submit, calls, makeCopy: () => { hasCopy = true; } };
}

let now=1000,until=0,attempts=0;
const clock=()=>now;
const charge=createGoogleRequestBudget(clock,{total:90});
const read={api:'classroom',operation:'read'};
for(let i=0;i<58;i++)charge(read);
const f=fixture();f.makeCopy();
const subjects=['reading_homework','listening_homework','speaking_homework','reading_practice','listening_practice'];
const receipt=new Map(),waits=new Map();
function attach(name,id){
  assert.equal(id,copy);
  if(!receipt.has(name))receipt.set(name,{id,revision:receipt.size+1});
}
const {app}=createApp({},{clock,ctaIntake:async(req,res)=>{
  if(!req.body.operation){
    attempts++;
    charge({api:'docs',operation:'write'});
    attach('writing',req.body.doc_id);
  }
  res.json({ok:true,...await f.submit(req.body)});
}});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
try{
  const client=createK67InternalClient({origin:'http://127.0.0.1:'+server.address().port,token:'q'.repeat(40)});
  const make=()=>createAutomaticClassroomCtaScan({...f,clock,reduceReads:true,isolateWriting:writingIsolationMode('pilot:100'),
    quotaRetry:{
      async writingUntil(scope){return scope==='docs_write'?0:until},
      async pauseWriting(at){until=Math.max(until,at)},
      async due(){return [...waits.values()].filter(v=>v.nextAt<=now)},
      async postpone(courseId,courseWorkId,nextAt){waits.set(courseWorkId,{courseId,courseWorkId,nextAt})},
      async settle(id,key){waits.delete(key)}
    },
    adapters:[createFastFoodCtaAdapter({submit:event=>client('/api/internal/classroom/register-cta',event),readOnly:false}),
      ...subjects.map(name=>({name,readOnly:false,findCode:()=> 'qa-'+name,
        async registerAssignment(){return {ok:true,status:'registered',created:false,className}},
        async registerCopy(event){attach(name,event.doc_id);return {documentId:copy,status:'verified'}}
      }))]});
  const initial=await make()({runId:'first'});
  assert.notEqual(initial.rateLimited,true);
  assert.deepEqual([...receipt.keys()],subjects);
  assert.equal(until,61000);
  withGoogleTraffic('student',()=>charge(read));
  withGoogleTraffic('teacher',()=>charge(read));
  withGoogleTraffic('delivery',()=>charge(read));
  now=60999;
  await make()({runId:'replacement'});
  assert.equal(attempts,1);
  now=61001;
  await make()({runId:'resume'});
  assert.equal(attempts,2);assert.equal(waits.size,0);
  assert.deepEqual([...receipt.keys()],[...subjects,'writing']);
  console.log(JSON.stringify({background:58,until,attempts,subjects:[...receipt.keys()],waiting:waits.size}));
}finally{server.close();}
