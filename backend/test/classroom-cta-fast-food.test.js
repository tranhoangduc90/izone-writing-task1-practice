import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAutomaticClassroomCtaScan } from '../test-support/classroom-inventory-fixture.js';
import { createSpeakingCtaInventoryAdapter } from '../src/reading-listening67/classroom-cta-speaking-inventory.js';
import { createNativeHomeworkCtaAdapter } from '../src/reading-listening67/classroom-cta-native-homework.js';
import { createClassroomFastFoodScan,createFastFoodCtaAdapter } from '../test-support/classroom-inventory-fixture.js';

import { createWritingHomeworkCatalog, writingHomeworkRollout } from '../src/reading-listening67/classroom-cta-writing-homework.js';
import { activationKey } from '../src/reading-listening67/classroom-cta-activation-store.js';
import { writingHomeworkCatalog } from '../src/reading-listening67/classroom-cta-adapters.js';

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

test('registers the exact Classroom assignment before its late personal copy and ignores the shared template', async () => {
  const f = fixture();
  const scan = createClassroomFastFoodScan({ ...f, readOnly: false });
  const first = await scan({ runId: 'fixture-first' });
  assert.equal(first.created, 1);
  assert.equal(first.verified, 0);
  assert.equal(f.calls.length, 1);
  f.makeCopy();
  const second = await scan({ runId: 'fixture-second' });
  assert.equal(second.created, 0);
  assert.equal(second.verified, 1);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls[2], { doc_id: copy, classroom_course_id: courseId, coursework_id: courseWorkId,
    submission_id: 'submission', student_id: '300', class_name: className });
});

test('read-only Fast Food checks the personal hyperlink without invoking the document writer', async () => {
  const f = fixture();
  f.makeCopy();
  const result = await createClassroomFastFoodScan(f)({ runId: 'fixture-readonly' });
  assert.equal(result.created, 0);
  assert.equal(result.assignments, 1);
  assert.equal(result.verified, 0);
  assert.deepEqual(result.writingLinks,{current:1,missing:0,conflict:0});
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].readOnly, true);
});

test('the Fast Food rollout reads older coursework and writes current coursework across all courses', async () => {
  const previous = fixture();
  previous.makeCopy();
  const historical = await createClassroomFastFoodScan({ ...previous, readOnly: false,
    writeNotBefore: '2026-12-05T06:00:00.001Z' })({ runId: 'before-automatic-write' });
  assert.equal(historical.created, 0);
  assert.equal(historical.verified, 0);
  assert.deepEqual(historical.writingLinks, { current: 1, missing: 0, conflict: 0 });
  assert.deepEqual(previous.calls.map(event => event.operation), ['register_fast_food', 'inspect_writing_copy']);
  assert.equal(previous.calls[0].readOnly, true);

  const current = fixture();
  current.makeCopy();
  const opened = await createClassroomFastFoodScan({ ...current, readOnly: false,
    writeNotBefore: '2026-12-05T06:00:00.000Z' })({ runId: 'start-automatic-write' });
  assert.equal(opened.created, 1);
  assert.equal(opened.verified, 1);
  assert.equal(current.calls[0].readOnly, false);
  assert.equal(current.calls[1].doc_id, copy);
});

test('the Fast Food rollout rejects an invalid write date instead of writing without a boundary', () => {
  for (const writeNotBefore of ['2026-12-05', 'yesterday', 0, null]) {
    assert.throws(() => createClassroomFastFoodScan({ ...fixture(), readOnly: false, writeNotBefore }),
      { message: 'CTA_FAST_FOOD_SCOPE_INVALID' });
  }
});

test('finds a course under the second verified account without mixing pages of an interrupted read', async () => {
  const f = fixture(), requests = [];
  f.makeCopy();
  const get = async (path, params) => {
    requests.push(['primary', path, params.pageToken]);
    if (path !== base) return f.get(path);
    if (!params.pageToken) return { courseWork: [], nextPageToken: 'primary-next' };
    throw Object.assign(Error('CTA_CLASSROOM_GET_403'), { code: 'CTA_CLASSROOM_GET_403' });
  };
  const fallbackGet = async (path, params) => {
    requests.push(['fallback', path, params.pageToken]);
    return f.get(path);
  };
  const result = await createClassroomFastFoodScan({ ...f, get, fallbackGet, readOnly: false })({ runId: 'fallback' });
  assert.equal(result.verified, 1);
  assert.equal(result.created, 1);
  assert.deepEqual(requests.filter(([, path]) => path !== 'courses'), [
    ['primary', base, undefined], ['primary', base, 'primary-next'], ['fallback', base, undefined],
    ['fallback', base + '/' + courseWorkId, undefined],
    ['fallback', base + '/' + courseWorkId + '/studentSubmissions', undefined],
  ]);
});

test('reads the alternate-only Classroom template with its corresponding Docs reader', async () => {
  const f = fixture(), reads = [], logs = [];
  const scan = createClassroomFastFoodScan({
    ...f,
    get: async path => {
      assert.equal(path, 'courses');
      return {courses: []};
    },
    docs: {read() { assert.fail('Primary Docs reader cannot read an alternate-only template'); }},
    fallbackGet: f.get,
    fallbackDocs: {async read(documentId) {
      reads.push(documentId);
      const document = await f.docs.read(documentId);
      delete document.revisionId; // Google omits it for viewers of the classroom template.
      return document;
    }},
    log: row => logs.push(row),
  });
  const result = await scan({runId:'alternate-doc-account'});
  assert.equal(result.status,'done');
  assert.equal(result.assignments,1);
  assert.equal(result.created,0);
  assert.equal(result.verified,0);
  assert.equal(reads.length,1);
  assert.ok(logs.some(row=>row.stage==='automatic_classroom_assignment'&&row.accountIndex===1&&row.readOnly===true));
});

test('tries the same template through the other Docs reader after a permission failure', async () => {
  const f = fixture(), denied = [], fallback = [], logs = [];
  const scan = createClassroomFastFoodScan({
    ...f,
    log: row => logs.push(row),
    docs: {read(documentId) {
      denied.push(documentId);
      throw Object.assign(Error('denied'), {code:'CTA_TEMPLATE_HTTP_404'});
    }},
    fallbackGet: async path => {
      assert.equal(path,'courses');
      return {courses: []};
    },
    fallbackDocs: {read(documentId) { fallback.push(documentId); return f.docs.read(documentId); }},
  });
  const result = await scan({runId:'alternate-file-permission'});
  assert.equal(result.status,'done');
  assert.equal(result.assignments,1);
  assert.equal(result.created,0);
  assert.equal(denied.length,1);
  assert.deepEqual(fallback,denied);
  assert.ok(logs.some(row=>row.stage==='automatic_classroom_assignment'&&row.accountIndex===0&&row.templateAccountIndex===1));
});

test('bounded scans resume at another copy after Google rate limiting', async () => {
  const f = fixture(), submitted = [], logs = [];
  const firstCopy = 'fixture_fast_food_first_copy';
  const get = (path, params) => path.endsWith('/studentSubmissions')
    ? { studentSubmissions: [firstCopy, copy].map((id, index) => ({
        id: 'submission-' + index, userId: String(300 + index), courseId, courseWorkId,
        assignmentSubmission: { attachments: [{ driveFile: {
          id, alternateLink: 'https://docs.google.com/document/d/' + id + '/edit',
        } }] },
      })) } : f.get(path, params);
  const submit = event => {
    if (event.operation) return f.submit(event);
    submitted.push(event.doc_id);
    if (event.doc_id === firstCopy) throw Object.assign(Error('GOOGLE_HTTP_429'), { code: 'GOOGLE_HTTP_429' });
    return { documentId: event.doc_id, status: 'verified' };
  };
  const scan = createClassroomFastFoodScan({ ...f, get, submit, maxCopies: 1, readOnly: false, log: row => logs.push(row) });
  const first = await scan({ runId: 'bounded-1' });
  assert.equal(first.status, 'partial');
  assert.equal(first.rateLimited, true);
  const next = await scan({ runId: 'bounded-2' });
  assert.deepEqual(submitted, [firstCopy, copy]);
  assert.equal(next.verified, 1);
  assert.equal(next.deferred, 1);
  assert.ok(logs.some(row => row.runId === 'bounded-2' && row.stage === 'automatic_classroom_copy'
    && !row.documentId && /^[a-f0-9]{24}$/.test(row.sourceTag)));
});

test('newly opened courses get an early scan without stopping the older course rotation', async () => {
  const older = ['101', '102', '103', '104', '105'], extra = '999', inspected = [];
  let active = older;
  const get = path => {
    if (path === 'courses') return { courses: active.map(id => ({ id, name: 'QA ' + id, courseState: 'ACTIVE' })) };
    inspected.push(path.split('/')[1]);
    return { courseWork: [] };
  };
  const scan = createClassroomFastFoodScan({ get, docs: {}, submit: () => assert.fail('no assignments'), maxCourses: 2 });
  await scan({ runId: 'existing' });
  active = [...older, extra];
  await scan({ runId: 'fresh' });
  await scan({ runId: 'rotation' });
  assert.deepEqual(inspected, ['101', '102', '999', '103', '104', '105']);
});

test('excludes sandbox courses before reading any coursework and refuses a conflicting write scope', async () => {
  const f = fixture();
  const scan = createClassroomFastFoodScan({ ...f, excludedCourseIds: [courseId], readOnly: false,
    submit: () => assert.fail('sandbox must never call the registrar') });
  assert.equal((await scan({ runId: 'excluded' })).courses, 0);
  assert.throws(() => createClassroomFastFoodScan({ ...f,
    scopes: [{ courseId, courseWorkId }], excludedCourseIds: [courseId], readOnly: false,
  }), /CTA_FAST_FOOD_SCOPE_INVALID/);
});

test('native Reading read-only scans verify the exact personal copy without invoking product writes', async () => {
  const f=fixture(), calls=[];
  f.makeCopy();
  const code='67-reading-homework-butterflies-britain-tfng', version='fixture-reading-v1';
  const reading=createNativeHomeworkCtaAdapter({name:'reading_homework',
    settings:{lessons:[{code,route:'/lesson12'}]}, async request(path,body) {
      assert.equal(body.check_only,true);
      calls.push({path,body});
      if(path.endsWith('/classroom-assignment'))
        return {ok:true,className,courseId,courseWorkId,code,version,templateDocumentId:template,status:'eligible',created:false};
      return {ok:true,documentId:copy,assignmentCode:code,version,status:'eligible'};
    }
  });
  const docs={async read(id) {
    const doc=await f.docs.read(id);
    doc.body.content[0].paragraph.elements[0].textRun.content=code+'\n';
    return doc;
  }};
  const scan=createAutomaticClassroomCtaScan({...f,docs,adapters:[reading]});
  const result=await scan({runId:'readonly-reading'});
  assert.equal(result.eligible,1);
  assert.equal(result.created,0);
  assert.equal(result.verified,0);
  assert.deepEqual(calls[1],{path:'/api/reading-skills67/lesson12/admin/classroom-copy',body:{
    doc_id:copy,classroom_course_id:courseId,coursework_id:courseWorkId,submission_id:'submission',student_id:'300',check_only:true,
  }});
});

test('automatic scan shares Classroom discovery while keeping product flags and receipts distinct', async () => {
  const f=fixture(), requests=[], events=[];
  f.makeCopy();
  const code='67-reading-homework-butterflies-britain-tfng', version='fixture-reading-v1';
  const request=async(path,body,search)=>{
    requests.push({path,body,search});
    if(path.endsWith('/classroom-assignment')){
      return {ok:true,className,courseId,courseWorkId,code,version,templateDocumentId:template,
        status:'registered',created:false};
    }
    const url=new URL('https://pages.example.test/reading/?classroomHomework=1');
    for(const [key,value] of Object.entries({documentId:copy,assignmentCode:code,contentVersion:version}))
      url.searchParams.set(key,value);
    return {ok:true,status:'verified',entryUrl:url.href,documentId:copy,assignmentCode:code,version};
  };
  const reading=createNativeHomeworkCtaAdapter({name:'reading_homework',request,
    settings:{readOnly:false,scopes:[{courseId,courseWorkId}],lessons:[{code,route:'/lesson12'}]}});
  const docs={async read(id){
    const doc=await f.docs.read(id), content=doc.tabs?.[0]?.documentTab?.body?.content||doc.body.content;
    content.push({paragraph:{elements:[{textRun:{content:code+'\n'}}]}});
    return doc;
  }};
  let classrooms=0, submissions=0;
  const get=async(...args)=>{
    if(args[0]==='courses')classrooms++;
    if(args[0].endsWith('/studentSubmissions'))submissions++;
    return f.get(...args);
  };
  const fastFood=createFastFoodCtaAdapter({submit:f.submit,readOnly:true});
  const scan=createAutomaticClassroomCtaScan({get,docs,adapters:[fastFood,reading],log:row=>events.push(row)});
  const totals=await scan({runId:'combined-homework-fixture'});
  assert.equal(totals.status,'done', JSON.stringify(events));
  assert.equal(totals.assignments,2);
  assert.equal(totals.verified,1);
  assert.equal(classrooms,1);
  assert.equal(submissions,1);
  assert.equal(requests.length,2);
  assert.equal(f.calls.length,2);
  assert.equal(f.calls[0].readOnly,true);
  assert.deepEqual(requests[0],{
    path:'/api/reading-skills67/lesson12/admin/classroom-assignment',search:undefined,
    body:{classroom_course_id:courseId,coursework_id:courseWorkId,source_version:sourceVersion},
  });
  assert.deepEqual(requests[1].body,{doc_id:copy,classroom_course_id:courseId,coursework_id:courseWorkId,
    submission_id:'submission',student_id:'300'});
  assert.ok(events.some(e=>e.product==='reading_homework'&&e.assignmentCode===code&&e.status==='verified'));
  const wrongAdapter=createNativeHomeworkCtaAdapter({name:'reading_homework',
    request:async (...args)=>({...await request(...args),version:'other-release'}),
    settings:{readOnly:false,scopes:[{courseId,courseWorkId}],lessons:[{code,route:'/lesson12'}]}});
  const rejected=await createAutomaticClassroomCtaScan({get,docs,adapters:[wrongAdapter]})({runId:'rejected-release'});
  assert.equal(rejected.status,'partial');
  assert.equal(rejected.verified,0);
});

test('Speaking preview checks the late personal copy without registering or writing', async () => {
  const f=fixture(),calls=[];
  const assignmentCode='67-speaking-ly_do_hanh_vi',version='a'.repeat(64);
  let wrongCopy=false;
  const request=async(path,input)=>{
    calls.push({path,input});
    if(path.endsWith('/assignment')){
      assert.deepEqual(input,{courseId,courseWorkId,assignmentCode,templateDocumentId:template,sourceVersion,checkOnly:true});
      return {ok:true,result:{courseId,courseWorkId,assignmentCode,templateDocumentId:template,
        sourceVersion,version,className,created:false,status:'eligible'}};
    }
    assert.match(path,/\/copy\/check$/);
    assert.deepEqual(input,{courseId,courseWorkId,assignmentCode,documentId:copy,submissionId:'submission',
      googleUserId:'300',checkOnly:true,version,templateDocumentId:template,sourceVersion});
    return {ok:true,result:{documentId:wrongCopy?template:copy,assignmentCode,version,tabId:'t.0',revisionId:'rev-copy',status:'eligible'}};
  };
  const adapter=createSpeakingCtaInventoryAdapter({request});
  const docs={read:async id=>{
    const document=await f.docs.read(id);
    document.body.content[0].paragraph.elements[0].textRun.content=assignmentCode+'\n';
    return document;
  }};
  const scan=createAutomaticClassroomCtaScan({get:f.get,docs,adapters:[adapter]});
  const first=await scan({runId:'speaking-without-copy'});
  assert.equal(first.created,0);
  assert.equal(first.eligible,undefined);
  assert.equal(calls.length,1);
  f.makeCopy();
  const second=await scan({runId:'speaking-copy-appears'});
  assert.equal(second.eligible,1);
  assert.equal(second.created,0);
  assert.equal(second.verified,0);
  wrongCopy=true;
  const third=await scan({runId:'speaking-copy-mismatch'});
  assert.equal(third.status,'partial');
  assert.equal(third.eligible,undefined);
  assert.throws(()=>createSpeakingCtaInventoryAdapter({request,readOnly:false}),{code:'SPEAKING_CLASSROOM_WRITE_SCOPE_REQUIRED'});
});

test('Speaking canary writes only after registration and requires the matching native Pages URL', async () => {
  const version='a'.repeat(64), assignmentCode='67-speaking-ly_do_hanh_vi';
  const scope={courseId:'130',courseWorkId:'301'},templateDocumentId='template-speaking-ca';
  const sourceVersion='2026-12-05T10:00:00.000Z', doc='speaking-canary-copy';
  const calls=[];
  let destination=doc;
  const request=async (path,body)=>{
    calls.push({path,body});
    if(path.endsWith('/assignment'))return {ok:true,result:{...scope,assignmentCode,templateDocumentId,
      sourceVersion,version,status:'registered',created:true}};
    const url=new URL('https://tranhoangduc90.github.io/izone-ai-team-pages/speaking-homework/lesson-6.html');
    url.search=new URLSearchParams({documentId:destination,assignmentCode,contentVersion:version,classroomHomework:'1'});
    return {ok:true,result:{status:'verified',url:url.href,documentId:doc,revisionId:'rev-2',version,assignmentCode,wrote:true}};
  };
  const adapter=createSpeakingCtaInventoryAdapter({request,readOnly:false,scopes:[scope]});
  const registered=await adapter.registerAssignment({...scope,sourceVersion,templateDocumentId,assignmentCode});
  const event={doc_id:doc,classroom_course_id:scope.courseId,coursework_id:scope.courseWorkId,submission_id:'fixture',student_id:'555'};
  assert.equal((await adapter.registerCopy(event,assignmentCode,registered)).wrote,true);
  assert.equal(calls[0].body.checkOnly,false);
  assert.ok(calls[1].path.endsWith('/copy/write'));
  assert.deepEqual(calls[1].body,{...scope,assignmentCode,version,documentId:doc,submissionId:'fixture',googleUserId:'555'});
  destination='wrong-copy';
  await assert.rejects(adapter.registerCopy(event,assignmentCode,registered),{code:'SPEAKING_CLASSROOM_COPY_RECEIPT_INVALID'});
});


test('Speaking and native homework inspect personal Docs of historical Coursework with writes enabled', async () => {
  const cases = [
    ['speaking_homework','67-speaking-ly_do_hanh_vi'],
    ['reading_homework','67-reading-homework-butterflies-britain-tfng'],
    ['listening_homework','67-listening-horton-castle'],
  ];
  for (const [name,assignmentCode] of cases) {
    const f=fixture(), calls=[], events=[];
    const version='a'.repeat(64);
    f.makeCopy();
    const boundary={readOnly:false,writeAllScopes:true,writeNotBefore:'2026-12-05T06:00:00.001Z'};
    const request=async(path,input,query,options)=>{
      calls.push({path,input});
      if(name==='speaking_homework') {
        assert.equal(input.checkOnly,true);
        if(path.endsWith('/assignment'))
          return {ok:true,result:{courseId,courseWorkId,assignmentCode,templateDocumentId:template,
            sourceVersion,version,className,created:false,status:'eligible'}};
        assert.ok(path.endsWith('/copy/check'));
        return {ok:true,result:{documentId:copy,assignmentCode,version,tabId:'t.0',revisionId:'copy-revision',status:'eligible'}};
      }
      if(path.endsWith('/entry')){
        assert.equal(input,undefined);
        assert.equal(query.documentId,copy);
        assert.equal(options.sendCredential,false);
        return {ok:true,entry:{documentId:copy,assignmentCode,version,classroomHomework:true}};
      }
      assert.equal(input.check_only,true);
      if(path.endsWith('/classroom-assignment'))
        return {ok:true,className,courseId,courseWorkId,code:assignmentCode,version,templateDocumentId:template,
          status:'eligible',created:false};
      return {ok:true,status:'eligible',documentId:copy,assignmentCode,version};
    };
    const lesson=name==='reading_homework'?{code:assignmentCode,route:'/lesson12'}:{code:assignmentCode};
    const adapter=name==='speaking_homework'?createSpeakingCtaInventoryAdapter({...boundary,request}):
      createNativeHomeworkCtaAdapter({name,request,settings:{...boundary,lessons:[lesson]}});
    const docs={async read(id) {
      if(id===copy){
        assert.notEqual(name,'speaking_homework');
        const reading=name==='reading_homework';
        const page=reading?'reading-skills67/butterflies-britain-tfng/':'listening-homework/horton-castle.html';
        const url='https://tranhoangduc90.github.io/izone-ai-team-pages/'+page+'?server=1&mode=student&assignmentCode='+
          assignmentCode+'&documentId='+copy+'&contentVersion='+version+'&classroomHomework=1';
        const label='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP '+(reading?'READING':'LISTENING')+'\n';
        const p=(startIndex,content,textStyle)=>({startIndex,paragraph:{elements:[{startIndex,textRun:{content,textStyle}}]}});
        return {documentId:id,revisionId:'copy-revision',tabs:[{tabProperties:{tabId:'t.0'},documentTab:{body:{
          content:[p(1,label,{link:{url}}),p(1+label.length,assignmentCode+'\n',{})]}}}]};
      }
      const doc=await f.docs.read(id);
      doc.body.content[0].paragraph.elements[0].textRun.content=assignmentCode+'\n';
      if(name==='listening_homework')doc.body.content.push({
        paragraph:{elements:[{textRun:{content:'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING\n'}}]},
      });
      return doc;
    }};
    const scan=createAutomaticClassroomCtaScan({...f,docs,adapters:[adapter],log:event=>events.push(event)});
    const result=await scan({runId:'existing-homework'});
    assert.equal(result.status,'done',name+': '+JSON.stringify(calls));
    assert.equal(result.eligible,1,name+" "+JSON.stringify(events));
    assert.equal(result.created,0);
    assert.equal(calls.length,name==='speaking_homework'?2:3);
    if(name!=='speaking_homework'){
      assert.ok(calls[1].path.endsWith('/classroom-copy')&&calls[1].input.check_only);
      assert.ok(events.some(e=>e.stage==='automatic_classroom_copy'&&e.issuedLinkVerified===true));
    }
    assert.ok(events.some(row=>row.product===name&&row.readOnly&&row.writeDeferred==='before_rollout'));
  }
});

test('two Speaking codes have independent receipts, including late copies and a sibling conflict', async () => {
  const f = fixture();
  const speakingCodes = ['67-speaking-ta_vat_gioi_thieu_mieu_ta-clone','67-speaking-ta_vat_mieu_ta_chuc_nang_what_if-clone'];
  const version = 'a'.repeat(64);
  const registered = new Set();
  const linked = new Set();
  const logs = [];
  let conflict = true;
  let listeningCalls = 0;
  const log = entry => logs.push(entry);
  const request = async (path, input) => {
    assert.equal(input.courseId, courseId);
    assert.equal(input.courseWorkId, courseWorkId);
    assert.ok(speakingCodes.includes(input.assignmentCode));
    if (path.endsWith('/assignment')) {
      assert.equal(input.templateDocumentId, template);
      const created = !registered.has(input.assignmentCode);
      registered.add(input.assignmentCode);
      return { ok:true, result:{ ...input, status:'registered', className, version, created } };
    }
    assert.ok(path.endsWith('/copy/write'));
    assert.equal(input.googleUserId, '300');
    assert.equal(input.documentId, copy);
    assert.equal(input.submissionId, 'submission');
    assert.equal(input.version, version);
    if (conflict && input.assignmentCode === speakingCodes[0])
      throw Object.assign(Error('CLASSROOM_CTA_NEEDS_REVIEW'),{code:'CLASSROOM_CTA_NEEDS_REVIEW'});
    const wrote = !linked.has(input.assignmentCode);
    linked.add(input.assignmentCode);
    const url = new URL('https://tranhoangduc90.github.io/izone-ai-team-pages/speaking-homework/lesson-13.html');
    url.search = new URLSearchParams({documentId:copy,assignmentCode:input.assignmentCode,contentVersion:version,classroomHomework:'1'});
    return {ok:true,result:{...input,status:'verified',revisionId:'copy-revision',url:url.href,wrote}};
  };
  const speaking = createSpeakingCtaInventoryAdapter({request,readOnly:false,writeAllScopes:true,multiCardScopes:[{courseId,courseWorkId}]});
  const listening = {
    name:'listening_homework',readOnly:false,findCode:()=> 'listening-fixture',
    registerAssignment:async()=>({ok:true,status:'registered',className,created:false}),
    registerCopy:async event=>{
      listeningCalls++;
      assert.equal(event.doc_id,copy);
      return {documentId:copy,status:'verified'};
    },
  };
  const docs = {read:async id => ({ documentId:id, body:{content:speakingCodes.map(code=>({
    paragraph:{elements:[{textRun:{content:code+'\n'}}]},
  }))}})};
  const scan = createAutomaticClassroomCtaScan({get:f.get,docs,adapters:[speaking,listening],log});
  const waiting = await scan({runId:'late'});
  assert.equal(waiting.created,2);
  assert.equal(waiting.verified,0);
  assert.ok(waiting.attachedTemplateOnly + waiting.waitingForDocs === 2);
  f.makeCopy();
  const partial = await scan({runId:'conflict'});
  assert.equal(partial.status,'partial');
  assert.equal(partial.created,0);
  assert.equal(partial.verified,2);
  assert.equal(listeningCalls,1);
  assert.deepEqual([...linked],[speakingCodes[1]]);
  assert.ok(logs.some(row=>row.runId==='conflict' && row.assignmentCode===speakingCodes[0]
    && row.errorCode==='CLASSROOM_CTA_NEEDS_REVIEW'));
  conflict = false;
  const final = await scan({runId:'replay'});
  assert.equal(final.created,0);
  assert.equal(final.verified,3);
  assert.equal(linked.size,2);
  assert.equal(listeningCalls,2);
});

test('one Homework Docs sends both Reading codes and the Listening code to their own registrars', async () => {
  const f=fixture();
  const first='67-reading-homework-butterflies-britain-tfng';
  const second='67-reading-green-roofs';
  const listening='67-listening-horton-castle';
  const cases=new Map([['/lesson12',first],['/green-roofs',second],['',listening]]);
  const seen=new Set(),linked=new Set(),logs=[];
  let malformed=true;
  const request=async(path,body,query)=>{
    const route=path.split('/admin/')[0].replace(/^\/api\/(?:reading-skills67|listening-homework67)/,'');
    const assignmentCode=cases.get(route);
    assert.ok(assignmentCode);
    assert.equal(body.classroom_course_id,courseId);
    assert.equal(body.coursework_id,courseWorkId);
    if(!route) assert.deepEqual(query,{assignmentCode:listening});
    const version=assignmentCode+'-version';
    if(path.endsWith('/classroom-assignment')) {
      const created=!seen.has(assignmentCode);
      seen.add(assignmentCode);
      return {ok:true,status:'registered',className,courseId,courseWorkId,templateDocumentId:template,
        code:assignmentCode,version,created};
    }
    assert.deepEqual(body,{doc_id:copy,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:'submission',student_id:'300'});
    if(assignmentCode===second && malformed)
      throw Object.assign(Error('DOC_STATUS_AMBIGUOUS'),{code:'DOC_STATUS_AMBIGUOUS'});
    linked.add(assignmentCode);
    const url=new URL('https://example.test/qa');
    url.search=new URLSearchParams({documentId:copy,assignmentCode,contentVersion:version,classroomHomework:'1'});
    return {ok:true,documentId:copy,assignmentCode,version,status:'verified',entryUrl:url.href};
  };
  const readingAdapter=createNativeHomeworkCtaAdapter({name:'reading_homework',request,settings:{
    readOnly:false,writeAllScopes:true,lessons:[{code:first,route:'/lesson12'},{code:second,route:'/green-roofs'}],
  }});
  const listeningAdapter=createNativeHomeworkCtaAdapter({name:'listening_homework',request,settings:{
    readOnly:false,writeAllScopes:true,lessons:[{code:listening}],
  }});
  const docs={read:async id=>({documentId:id,body:{content:[second,first,
    'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING',listening].map(text=>({paragraph:{elements:[{textRun:{content:text+'\n'}}]}}))}})};
  f.makeCopy();
  const scan=createAutomaticClassroomCtaScan({...f,docs,adapters:[readingAdapter,listeningAdapter],log:event=>logs.push(event)});
  const initial=await scan({runId:'reading-one-card-needs-review'});
  assert.equal(initial.created,3);
  assert.equal(initial.verified,2);
  assert.equal(initial.status,'partial');
  assert.deepEqual([...linked],[first,listening]);
  assert.ok(logs.some(row=>row.assignmentCode===second&&row.errorCode==='DOC_STATUS_AMBIGUOUS'));
  malformed=false;
  const replay=await scan({runId:'reading-replay'});
  assert.equal(replay.created,0);
  assert.equal(replay.verified,3);
  assert.deepEqual([...linked],[first,listening,second]);
});

test('registered Homework CTA codes accept a different Classroom template ID', async () => {
  const cases = [
    ['reading_homework', {code:'67-reading-materials-beyond-concrete-matching-information-nen-cap-1',route:'/'}],
    ['listening_homework', {code:'67-listening-horton-castle'}],
  ];
  const sourceVersion='2026-12-10T09:00:00Z';
  const pinnedFixture='formerly_pinned_template_fixture';
  const actualTemplate='current_source_template_fixture';
  for (const [name, lesson] of cases) {
    const adapter=createNativeHomeworkCtaAdapter({
      name, settings:{lessons:[{...lesson,templateDocumentId:pinnedFixture}]},
      async request(path, body) {
        assert.ok(path.endsWith('/classroom-assignment'));
        assert.deepEqual(body,{classroom_course_id:'101',coursework_id:'202',source_version:sourceVersion,check_only:true});
        return {ok:true,courseId:'101',courseWorkId:'202',code:lesson.code,version:'fixture-v1',
          templateDocumentId:actualTemplate,status:'eligible',created:false};
      },
    });
    const result=await adapter.registerAssignment({
      courseId:'101',courseWorkId:'202',assignmentCode:lesson.code,templateDocumentId:actualTemplate,
      sourceVersion,readOnly:true,
    });
    assert.equal(result.code,lesson.code);
  }
});

const ordinary='hw-writing-67-handout-lesson-9';
const writingRules={readOnly:false,scopes:[],writeAllScopes:true,assignmentCodes:[ordinary]};
const fastRules={readOnly:false,scopes:[],writeAllScopes:true};
const catalog=(submit,rollout='all',options={})=>createWritingHomeworkCatalog({
  submit,homework:writingRules,fastFood:fastRules,rollout,...options,
});

test('one Writing catalog, one lock namespace per target, no ambiguity at the rollout boundary',async()=>{
  const f=fixture();
  const v=catalog(f.submit);
  assert.equal(v.name,'writing_homework');
  const old=createFastFoodCtaAdapter({submit:f.submit,readOnly:false});
  const current=v.policies.filter(p=>p.accepts(code));
  assert.equal(current.length,1);
  assert.equal(v.policies.filter(p=>p.accepts(ordinary)).length,1);
  const source={documentId:copy,classroom:{studentId:'300',submissionId:'301'}};
  const lock=product=>activationKey({courseId,courseWorkId,product,assignmentCode:code},source);
  assert.equal(lock(current[0].name),lock(old.name));
  assert.equal(writingHomeworkCatalog[code].namespace,old.name);
  assert.throws(()=>createAutomaticClassroomCtaScan({...f,adapters:[v,old]}),/SCOPE_INVALID/);
  assert.throws(()=>catalog(f.submit,'all',{homework:{...writingRules,assignmentCodes:[code]}}),/CONFIGURATION_INVALID/);
  assert.throws(()=>catalog(f.submit,'all',{fastFood:{readOnly:false,scopes:[]}}),/CONFIGURATION_INVALID/);
  for(const invalid of ['','group:100','pilot:0','off','once'])assert.throws(()=>catalog(f.submit,invalid),/ROLLOUT_INVALID/);
  for(let i=100;i<=600;i++)if(writingHomeworkRollout('group:25')(String(i)))
    assert.ok(writingHomeworkRollout('group:50')(String(i)));
  assert.equal(current[0].findCode({body:{content:[{paragraph:{elements:[{textRun:{content:'Lesson 3'}}]}}]}}),null);
  const ambiguous={body:{content:[{paragraph:{elements:[{textRun:{content:'prefix '+code}}]}}]}};
  assert.throws(()=>current[0].findCode(ambiguous),/AMBIGUOUS/);
  await assert.rejects(current[0].registerAssignment({courseId,courseWorkId,assignmentCode:ordinary}),/CODE_OUT_OF_SCOPE/);
  assert.equal(f.calls.length,0);
});

test('selected Fast Food registers and confirms only through the pinned Writing contract',async()=>{
  const f=fixture(),calls=[],logs=[];
  const submit=async input=>{
    calls.push(input);
    if(input.operation==='register_writing'){
      assert.deepEqual(input,{operation:'register_writing',courseId,courseWorkId,sourceVersion,
        readOnly:false,assignmentCode:code,templateDocumentId:template});
      return {ok:true,assignmentId:'fast',status:'registered',className,contentVersion:4,created:calls.length===1};
    }
    assert.equal(input.operation,'register_writing_copy');
    assert.equal(input.assignmentId,'fast');
    assert.equal(input.assignmentCode,code);
    assert.equal(input.contentVersion,4);
    assert.equal(input.event.doc_id,copy);
    return {ok:true,status:'verified',documentId:copy,registrations:[{assignmentCode:code,status:'verified'}]};
  };
  const grouped=catalog(submit,'pilot:'+courseId,{homework:{...writingRules,excludedCourseIds:[courseId]}});
  const scan=createAutomaticClassroomCtaScan({...f,log:e=>logs.push(e),adapters:[grouped]});
  assert.equal((await scan({runId:'first'})).created,1);
  f.makeCopy();
  assert.equal((await scan({runId:'later'})).verified,1);
  assert.deepEqual(calls.map(x=>x.operation),['register_writing','register_writing','register_writing_copy']);
  assert.equal(logs.filter(e=>e.stage==='automatic_classroom_copy'&&e.productFamily==='writing_homework'&&
    e.assignmentCode===code&&e.status==='verified').length,1);
  const prior=await createAutomaticClassroomCtaScan({...f,adapters:[catalog(f.submit,'pilot:101')]})({runId:'legacy'});
  assert.equal(prior.verified,1);
  assert.equal(f.calls[0].operation,'register_fast_food');
  assert.equal(f.calls[1].operation,undefined);
});

test('no old write after a lost acknowledgement, separate fences and read-only checks on both protocols',async()=>{
  for(const rollout of ['legacy','all']){
    const f=fixture(),calls=[];
    f.makeCopy();
    const submit=async input=>{
      calls.push(input);
      if(input.operation==='register_writing'){
        assert.ok(input.readOnly);
        return {ok:true,assignmentId:'assignment',status:'registered',contentVersion:1,className,created:false};
      }
      return f.submit(input);
    };
    const before=catalog(submit,rollout,{fastFood:{...fastRules,writeNotBefore:'2026-12-06T00:00:00.000Z'}});
    assert.equal((await createAutomaticClassroomCtaScan({...f,adapters:[before]})({runId:'older'})).eligible,1);
    assert.deepEqual(calls.map(x=>x.operation),[rollout==='legacy'?'register_fast_food':'register_writing','inspect_writing_copy']);
    const excluded=catalog(submit,rollout,{fastFood:{...fastRules,excludedCourseIds:[courseId]}});
    await createAutomaticClassroomCtaScan({...f,adapters:[excluded]})({runId:'excluded'});
    assert.equal(calls.length,2);
  }
  const f=fixture(),calls=[];
  f.makeCopy();
  const input=catalog(async request=>{
    calls.push(request.operation);
    if(request.operation==='register_writing')return {ok:true,assignmentId:'assignment',status:'registered',contentVersion:1,className};
    throw Object.assign(Error('transport'),{code:'GOOGLE_NETWORK_UNCERTAIN'});
  });
  const result=await createAutomaticClassroomCtaScan({...f,adapters:[input]})({runId:'interrupted'});
  assert.equal(result.status,'partial');
  assert.deepEqual(calls,['register_writing','register_writing_copy']);
});

test('Fast Food local cap at copy step keeps another subject on the same Docs available', async()=>{
  const f=fixture();f.makeCopy();
  let now=1000,deadline=0,attempts=0;
  const links=new Set(), postponed=[];
  const submit=async event=>{
    if(event.operation)return f.submit(event);
    if(++attempts===1)throw Object.assign(Error('local'),{code:'GOOGLE_RATE_LIMITED',status:503});
    links.add('writing');
    return f.submit(event);
  };
  const make=()=>createAutomaticClassroomCtaScan({...f,clock:()=>now,
    quotaRetry:{async due(){return []},async writingUntil(){return deadline},async pauseWriting(at){deadline=at},
      async postpone(...args){postponed.push(args)}},
    adapters:[createFastFoodCtaAdapter({submit,readOnly:false}),{
      name:'reading_homework',readOnly:false,findCode:()=> 'qa-reading-k67',
      async registerAssignment(){return {ok:true,status:'registered',created:false,className}},
      async registerCopy(event){assert.equal(event.doc_id,copy);links.add('reading');return {documentId:copy,status:'verified'}}
    }]});
  const initial=await make()({runId:'first'});
  assert.notEqual(initial.rateLimited,true);
  assert.deepEqual(postponed,[[courseId,courseWorkId,61000]]);
  assert.deepEqual([...links],['reading']);
  now=61001;
  await make()({runId:'restart'});
  assert.equal(attempts,2);
  assert.deepEqual([...links],['reading','writing']);
});
