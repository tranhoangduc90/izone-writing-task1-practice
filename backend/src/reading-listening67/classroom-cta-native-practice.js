import crypto from 'node:crypto';
import {isConfirmationUrl} from './classroom-cta-confirmation.js';
import { locateReading67Homework,planReading67HomeworkWrite } from './web-homework-docs.js';
import { practiceBoundaryDigest,practiceSourceHash } from './classroom-practice-boundary.js';

const contracts={
  reading_practice:{
    code:/^67-practice-reading_[a-z0-9_-]+$/,
    cta:'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP READING',
    status:['TÌNH TRẠNG NỘP BÀI READING','TÌNH TRẠNG NỘP BÀI THỰC CHIẾN'],
  },
  listening_practice:{
    code:/^67-practice-listening_[a-z0-9_-]+$/,
    cta:'NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING',
    status:['TÌNH TRẠNG NỘP BÀI THỰC CHIẾN'],
  },
};
const scopeId=/^[1-9][0-9]{0,19}$/;
const fileId=/^[A-Za-z0-9_-]{20,200}$/;
const timestamp=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/;
const docsAccessError=/^(?:CTA_TEMPLATE|DOC)_HTTP_(403|404)$/;
const documentMime='application/vnd.google-apps.document';
const fail=code=>{throw Object.assign(new Error(code),{code});};

function *markers(tabs,pattern,links) {
  function *paragraphs(elements) {
    for(const node of elements||[]) {
      if(node.paragraph) {
        const text=(node.paragraph.elements||[]).map(run=>run.textRun?.content||'').join('').trim();
        if(links)for(const run of node.paragraph.elements||[]){
          const url=run.textRun?.textStyle?.link?.url;
          if(url)links.add(url);
        }
        if(pattern.test(text))yield text;
      }
      for(const row of node.table?.tableRows||[])
        for(const cell of row.tableCells||[])yield* paragraphs(cell.content);
    }
  }
  for(const tab of tabs||[]) {
    for(const code of paragraphs(tab.documentTab?.body?.content))yield {code,tabId:tab.tabProperties?.tabId};
    yield* markers(tab.childTabs,pattern,links);
  }
}

// Only these nine original submissions were checked against the two older layouts.
// Pin the entire source tuple without publishing learner, work or document IDs.
const archivedListening=new Set(`05b04941e64b583244a19e57561ce679f282938d06818e3232cea2d34e7ec20c
18943ef3452b316794820f558615294d2f400546bb0dd92c0d0685030354b139
3121bacc1e139a1744ab88bd924052e80ab89bd92a8ccb3a3fcc90624ec1c626
fd3e8ec49039e1e135cee16e7204f2f37cacc6f9cfef9fdc97a7702cbd16af18
4eda0315715dbc74c51705a44e16cbae810f74b294e5e5e0fa796b49343468e3
b99267acdbe6f95a330dd57d04456b10a283825c9c17c12eae78ac24bf94ff72
f3dd6409a125b1426bd50faa248c3c57a7b74e458f4378cff36a0ecb7a337859
57b09f8735fb21fba8ab645c2dcc18fb6c47efe706c785ff8968cf079ea59443
1796272a5badb39ab56a444ae53bc7c7b344da097b04c11df05212f740717b97`.split('\n'));

function archivedCopy(code,event,work,templateId,submission){
  return submission.assignmentSubmission.attachments.length===1 && archivedListening.has(crypto.hash('sha256',JSON.stringify([
    code,event.classroom_course_id,event.coursework_id,work.updateTime,templateId,
    event.submission_id,event.student_id,event.doc_id,submission.updateTime
  ])));
}

// Classroom copies are snapshots. A later edit to the shared template does
// not retroactively assign a native practice exercise to an older copy.
function inspectSubmittedHistory({historicalInspection, event, submission, work, verifiedTemplateDocumentId, code, courseId, submittedEnabled, attachments, readback, submittedEntry, forWrite}) {
  return historicalInspection &&
    (code === '67-practice-listening_c20_t3_p4_inclusive_design' || archivedCopy(code,event,work,verifiedTemplateDocumentId,submission)) &&
    submittedEnabled(courseId) && attachments.length === 1 && !readback && !submittedEntry && !forWrite;
}

function historicalPracticeLayout(document,code,submitted=false){
  const links=new Set();
  const lines=new Set([...markers(document.tabs,/.*/,links)].map(row=>row.code));
  for(const line of lines)
    if(/67-practice-|NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP (READING|LISTENING)|TÌNH TRẠNG NỘP BÀI (READING|THỰC CHIẾN)/iu.test(line))return false;
  for(const url of links)if(/67-practice-|\/(reading|listening)-practice\//i.test(url))return false;
  if(submitted&&code==='67-practice-listening_c21_t1_full_test'){
    const url='https://youpass.vn/practice/listening/7434?passage=37';
    return lines.has('Listening')&&lines.has(url)&&links.has(url);
  }
  if(submitted&&code==='67-practice-listening_c21_t2_full_test')
    return lines.has('LISTENING - DICTATION')&&lines.has('LISTENING SKILL-BUILDING EXERCISE');
  if(code==='67-practice-listening_c20_t3_p4_inclusive_design')
    return lines.has('LISTENING SKILL-BUILDING EXERCISE')&&lines.has('LISTENING');
  return (code==='67-practice-reading_c21_t1_full_test'||code==='67-practice-listening_c19_t4_p4_tree_planting')&&
    lines.has('READING')&&['7297','7311'].every(id=>links.has('https://youpass.vn/practice/reading/'+id));
}

function locate(document,contract,expected) {
  const matches=[...markers(document?.tabs,contract.code)]
    .filter(marker=>expected===undefined || marker.code===expected);
  if(!matches.length)return null;
  if(matches.length!==1 || !matches[0].tabId || !document.documentId)
    fail('CTA_PRACTICE_CODE_AMBIGUOUS');
  const {code,tabId}=matches[0];
  const binding={document_id:document.documentId,tab_id:tabId,code};
  for(const status of contract.status) {
    try {
      locateReading67Homework(document,binding,{cta:contract.cta,status});
      return {...matches[0],status};
    }catch(error){
      if(error.code!=='DOC_STATUS_AMBIGUOUS')throw error;
    }
  }
  fail('CTA_PRACTICE_STATUS_UNVERIFIED');
}

function readRelease(work) {
  const scheduled=work.scheduledTime;
  if(scheduled==null)return null;
  if(typeof scheduled!=='string'||!timestamp.test(scheduled)||!Number.isFinite(Date.parse(scheduled)))
    fail('CTA_PRACTICE_CLASSROOM_RELEASE_INVALID');
  return new Date(scheduled).toISOString();
}

function ownedRead(get,courseId,courseWorkId) {
  if(!scopeId.test(courseId)||!scopeId.test(courseWorkId)||typeof get!=='function')
    fail('CTA_PRACTICE_SOURCE_INVALID');
  return 'courses/'+courseId+'/courseWork/'+courseWorkId;
}

async function coursework(get,courseId,courseWorkId) {
  const path=ownedRead(get,courseId,courseWorkId);
  const work=await get(path,{
    fields:'id,courseId,state,workType,updateTime,scheduledTime,assigneeMode,individualStudentsOptions,materials(driveFile(shareMode,driveFile(id)))',
  });
  if(work?.id!==courseWorkId||work.courseId!==courseId||work.state!=='PUBLISHED'||
    work.workType!=='ASSIGNMENT'||!timestamp.test(work.updateTime||''))
    fail('CTA_PRACTICE_SOURCE_CHANGED');
  const templates=(work.materials||[]).filter(item=>item.driveFile?.shareMode==='STUDENT_COPY')
    .map(item=>item.driveFile.driveFile?.id);
  if(!templates.length||templates.length>20||new Set(templates).size!==templates.length||
    templates.some(id=>typeof id!=='string'||!fileId.test(id)))fail('CTA_PRACTICE_TEMPLATE_INVALID');
  return {work,path,templates};
}

export function createPracticeCtaInventoryAdapter({name,request,docs,fallbackDocs,readOnly=true,scopes=[],excludedCourseIds=[],releaseObservations,
  writeAllScopes=false,writeNotBefore,lockDocument,authorizeSource,pageBase,sharedWriter,
  inspectConfirmation,allowSubmittedReopen=false,submittedReopenCourseIds=[],submittedOwnerEmails=[]}) {
  const contract=contracts[name];
  if(!contract||typeof request!=='function'||!docs?.read||!docs?.file||
    (fallbackDocs&&(!fallbackDocs.read||!fallbackDocs.file)))
    fail('CTA_PRACTICE_PREVIEW_CONFIG_INVALID');
  if(typeof allowSubmittedReopen!=='boolean'||!Array.isArray(submittedReopenCourseIds)||
    submittedReopenCourseIds.some(id=>typeof id!=='string'||!scopeId.test(id)))
    fail('CTA_PRACTICE_SUBMITTED_CONFIG_INVALID');
  let page;
  if(!readOnly){
    if((!scopes.length&&!writeAllScopes)||typeof lockDocument!=='function'||typeof authorizeSource!=='function'||(!sharedWriter&&typeof docs.write!=='function'))
      fail('CTA_PRACTICE_WRITE_CONFIG_INVALID');
    try{page=new URL(pageBase);}catch{fail('CTA_PRACTICE_WRITE_CONFIG_INVALID');}
    if(page.protocol!=='https:'||page.username||page.password||page.search||page.hash||
      !page.pathname.endsWith('/'+name.replace('_','-')+'/'))fail('CTA_PRACTICE_WRITE_CONFIG_INVALID');
  }

  async function readWithFallback(operation,accountIndex){
    const readers=accountIndex===1&&fallbackDocs?[fallbackDocs,docs]:[docs,fallbackDocs];
    try{return await operation(readers[0]);}
    catch(error){
      if(!readers[1]||!docsAccessError.test(error.code||''))throw error;
      return operation(readers[1]);
    }
  }

  async function locateTemplate(ids,code,accountIndex) {
    const found=[];
    for(const id of ids){
      const doc=await readWithFallback(reader=>reader.read(id),accountIndex);
      if(doc===null)continue;
      if(doc?.documentId!==id)fail('CTA_PRACTICE_SOURCE_CHANGED');
      if(locate(doc,contract,code))found.push(id);
    }
    if(found.length!==1)fail('CTA_PRACTICE_TEMPLATE_INVALID');
    return found[0];
  }
  async function releaseOf(work,templates){
    return readRelease(work)??(releaseObservations
      ?await releaseObservations.lookup({courseId:work.courseId,courseWorkId:work.id,sourceVersion:work.updateTime,templateIds:templates})
      :null);
  }
  const submittedEnabled=courseId=>allowSubmittedReopen&&
    (!submittedReopenCourseIds.length||submittedReopenCourseIds.includes(courseId));

  async function readSubmittedOwner(readClassroom,courseId){
    const [course,teacher]=await Promise.all([
      readClassroom('courses/'+courseId,{fields:'id,courseState,ownerId'}),
      readClassroom('courses/'+courseId+'/teachers/me',{fields:'courseId,userId'}),
    ]);
    if(course?.id!==courseId||course.courseState!=='ACTIVE'||teacher?.courseId!==courseId||
      !/^[1-9][0-9]{0,39}$/.test(teacher.userId||'')||!/^[1-9][0-9]{0,39}$/.test(course.ownerId||''))
      fail('CTA_PRACTICE_SUBMITTED_OWNER_UNVERIFIED');
    return course.ownerId;
  }

  async function attest(event,code,assignment,readClassroom,{account,accountIndex,forWrite=false,submittedEntry,readback=false,historicalInspection=false}={}){
    const {doc_id:documentId,classroom_course_id:courseId,coursework_id:courseWorkId,
      submission_id:submissionId,student_id:googleUserId}=event;
    if(!contract.code.test(code)||!fileId.test(documentId)||!/^[A-Za-z0-9_-]{1,200}$/.test(submissionId)||
        !/^[1-9][0-9]{0,39}$/.test(googleUserId))fail('CTA_PRACTICE_COPY_INVALID');
    const {work,path,templates}=await coursework(readClassroom,courseId,courseWorkId);
    const verifiedTemplateDocumentId=await locateTemplate(templates,code,accountIndex);
    if(assignment.observedSourceVersion!=null&&(work.updateTime!==assignment.observedSourceVersion||
      (await releaseOf(work,templates))!==assignment.classroomReleaseAt)||
      (assignment.templateDocumentId!=null&&verifiedTemplateDocumentId!==assignment.templateDocumentId)||
      templates.includes(documentId)||
      (work.assigneeMode==='INDIVIDUAL_STUDENTS'&&!work.individualStudentsOptions?.studentIds?.includes(googleUserId)))
      fail('CTA_PRACTICE_SOURCE_CHANGED');
    const [submission,student]=await Promise.all([
      readClassroom(path+'/studentSubmissions/'+submissionId),
      readClassroom('courses/'+courseId+'/students/'+googleUserId,{fields:'courseId,userId,profile(id,name(fullName),emailAddress)'}),
    ]);
    const attachments=(submission.assignmentSubmission?.attachments||[]).map(row=>row.driveFile?.id).filter(Boolean);
    const email=student.profile?.emailAddress?.toLowerCase();
    if(submission.id!==submissionId||submission.courseId!==courseId||submission.courseWorkId!==courseWorkId||
      submission.userId!==googleUserId||!attachments.includes(documentId)||attachments.length>20||
      new Set(attachments).size!==attachments.length||attachments.some(id=>!fileId.test(id))||
      student.courseId!==courseId||student.userId!==googleUserId||student.profile?.id!==googleUserId||!email||
      (account&&(account.sub!==googleUserId||account.email?.toLowerCase()!==email)))
      fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
    const preflightCopy=async reader=>{
      const file=await reader.file(documentId);
      const owner=file?.owners?.length===1?file.owners[0].emailAddress?.toLowerCase():null;
      if(file?.id!==documentId||file.trashed===true||file.mimeType!==documentMime||!owner)
        fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
      const transferred=owner!==email;
      // A historical inspection grants neither a personal link nor write access.
      const historicalTransfer=transferred && inspectSubmittedHistory({
        historicalInspection, event, submission, work, verifiedTemplateDocumentId, code, courseId, submittedEnabled, attachments, readback, submittedEntry, forWrite
      });
      if(transferred){
        // A transferred file is never writable here. An inventory read must prove
        // the same teacher, student access and already-issued link as a learner reopen.
        if(forWrite||submission.state!=='TURNED_IN'||!submittedOwnerEmails.includes(owner)||
           (!historicalTransfer&&!submittedEntry&&!(readback&&submittedEnabled(courseId))))
          fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
        const ownerId=submittedEntry?.ownerId??await readSubmittedOwner(readClassroom,courseId);
        const teacher=await readClassroom('courses/'+courseId+'/teachers/'+ownerId,
          {fields:'courseId,userId,profile(id,emailAddress)'});
        if(teacher?.courseId!==courseId||teacher.userId!==ownerId||teacher.profile?.id!==ownerId||
          teacher.profile.emailAddress?.toLowerCase()!==owner)fail('CTA_PRACTICE_SUBMITTED_OWNER_UNVERIFIED');
        if(await reader.learnerCanRead?.(documentId,email)!==true)
          fail('CTA_PRACTICE_SUBMITTED_LEARNER_ACCESS_MISSING');
      }
      const siblings=[];
      let restricted=false;
      for(const id of attachments){
        if(id===documentId||templates.includes(id))continue;
        const meta=await reader.file(id);
        if(meta?.id!==id||meta.trashed===true||!meta.mimeType)fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
        if(meta.mimeType!==documentMime)continue;
        if(meta.owners?.length!==1||meta.owners[0]?.emailAddress?.toLowerCase()!==email){
          const input=submittedEntry?.input;
          if(!transferred||!account||!input?.entryUrl||input.templateDocumentId!==verifiedTemplateDocumentId||
             meta.owners?.length>1)fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
          restricted=true;
          continue;
        }
        siblings.push(id);
      }
      return {transferred,historicalTransfer,siblings,restricted};
    };
    const checkCopy=async reader=>{
      const {transferred,historicalTransfer,siblings,restricted}=await preflightCopy(reader);
      let mapped;
      if(restricted){
        mapped=await authorizeSource({courseId,googleUserId,email});
        if(mapped?.state!=='mapped'||!mapped.studentRef||!mapped.classId||!mapped.classCode)
          fail('CTA_PRACTICE_ERP_REVIEW_REQUIRED');
      }
      const document=await reader.read(documentId);
      const target=locate(document,contract,code);
      if(historicalTransfer){
        if(target||document?.documentId!==documentId||!historicalPracticeLayout(document,code,true))
          fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
        return {document,target:null,historicalTransfer:true};
      }
      if(!target&&historicalInspection&&!transferred&&attachments.length===1&&
        document?.documentId===documentId&&historicalPracticeLayout(document,code))return {document,target:null};
      if(document?.documentId!==documentId||target?.code!==code)fail('CTA_PRACTICE_CODE_MISMATCH');
      // For readback, readVerifiedCopy verifies the observed link after resolving
      // the current owner below. Interactive reopen always supplies its pinned input.
      if(transferred&&submittedEntry)await verifySubmittedLink(submittedEntry.input,document,target,undefined,undefined,restricted);
      for(const otherId of siblings) {
        const other=await reader.read(otherId);
        if((restricted&&other===null)||other!==null&&(other?.documentId!==otherId||locate(other,contract,code)))
          fail('CTA_PRACTICE_COPY_AMBIGUOUS');
      }
      return {document,target,mapped};
    };
    const {document,target,historicalTransfer,mapped}=forWrite?await checkCopy(docs):await readWithFallback(checkCopy,accountIndex);
    let authority;
    if(authorizeSource){
      authority=mapped??await authorizeSource({courseId,googleUserId,email});
      if(!['mapped','unmapped'].includes(authority?.state))fail('CTA_PRACTICE_ERP_REVIEW_REQUIRED');
    }
    if(historicalTransfer&&authority?.state!=='mapped')fail('CTA_PRACTICE_ERP_REVIEW_REQUIRED');
    if(!target&&historicalInspection)return {historical:true};
    return {document,tabId:target.tabId,heading:target.status,name:student.profile.name?.fullName,authority};
  }

  async function verifyExistingReceipt(receipt,authority,input,observedUrl){
    if(!['homework','shared'].includes(receipt?.entryMode))return false;
    if(!observedUrl||receipt.ok!==true||receipt.status!=='verified'||receipt.created!==false||
      receipt.entryUrl!==observedUrl||!/^[0-9a-f-]{36}$/i.test(receipt.bindingId||'')||
      ['courseId','courseWorkId','submissionId','documentId','tabId','code','version'].some(k=>receipt[k]!==input[k]))
      fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');
    // Only the product can attest its legacy job. Recheck the independently resolved,
    // current owner and version through the actual learner entrance. No login or write.
    if(authority?.state!=='mapped'||!authority.studentRef||!authority.classId||!authority.classCode)
      fail('CTA_PRACTICE_ERP_REVIEW_REQUIRED');
    const {documentId,code}=input;
    const entry=await request('/api/entry-context',undefined,{documentId,code},{sendCredential:false});
    if(entry?.entryMode!==receipt.entryMode||entry.bindingId!==receipt.bindingId||
       entry.documentId!==documentId||entry.assignmentCode!==code||entry.version!==input.version||
       entry.classId!==authority.classId||entry.classCode!==authority.classCode||
       entry.selectedStudentRef!==authority.studentRef||!Array.isArray(entry.students)||
       entry.students.length!==1||entry.students[0]?.id!==authority.studentRef)
      fail('CTA_PRACTICE_OWNER_MISMATCH');
    return true;
  }

  async function verifySubmittedLink(input,document,target,authority,inspection,restricted=false){
    if(target.tabId!==input.tabId||typeof input.version!=='string'||!input.version)
      fail('CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED');
    const {documentId,tabId,code,courseId,courseWorkId,version,templateDocumentId,googleUserId,submissionId}=input;
    const {cta}=locateReading67Homework(document,{document_id:documentId,tab_id:tabId,code},
      {cta:contract.cta,status:target.status});
    const links=cta.fragments.flatMap(fragment=>fragment.chars.map(character=>character.style.link?.url));
    const [observedUrl]=links;
    if(typeof observedUrl!=='string'||!observedUrl.startsWith('https://')||links.some(url=>url!==observedUrl)||
      (input.entryUrl!==undefined&&input.entryUrl!==observedUrl))fail('CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED');
    if(inspection&&isConfirmationUrl(observedUrl)){
      if(!inspectConfirmation)fail('CTA_CONFIRMATION_UNAVAILABLE');
      return inspectConfirmation(inspection.event,code,inspection.assignment,observedUrl);
    }
    const receipt=await request('/api/admin/classroom-practice/copy',{
      documentId,tabId,code,courseId,courseWorkId,version,templateDocumentId,googleUserId,submissionId,
      observedUrl,checkOnly:true,
    });
    if(receipt?.ok!==true||receipt.status!=='verified'||receipt.created!==false||receipt.entryUrl!==observedUrl||
      receipt.documentId!==documentId||receipt.tabId!==tabId||receipt.code!==code||receipt.courseId!==courseId||
      receipt.courseWorkId!==courseWorkId||receipt.submissionId!==submissionId||receipt.version!==version)
      fail('CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED');
    if(restricted){
      const url=new URL(observedUrl);
      if(Object.hasOwn(receipt,'entryMode')||typeof receipt.bindingId!=='string'||
         !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(receipt.bindingId)||
         url.hash!=='#classroom='+receipt.bindingId||url.searchParams.getAll('lesson').length!==1||
         url.searchParams.get('lesson')!==code||typeof receipt.boundary!=='string'||!receipt.boundary.trim()||
         typeof receipt.revision!=='string'||!receipt.revision.trim())
        fail('CTA_PRACTICE_SUBMITTED_LINK_UNVERIFIED');
      return;
    }
    await verifyExistingReceipt(receipt,authority,input,observedUrl);
  }

  async function writeCopy(event,code,assignment,readClassroom,accountIndex){
    const previous=await sharedWriter?.current(event.doc_id);
    if(previous&&previous.product!==name)return {documentId:event.doc_id,status:'pending'};
    const {document,tabId,heading,authority}=await attest(event,code,assignment,readClassroom,{accountIndex,forWrite:!sharedWriter});
    const {documentId,revisionId}=document;
    if(!sharedWriter&&(typeof revisionId!=='string'||!revisionId.trim()))fail('DOC_WRITE_UNAVAILABLE');
    const input={documentId,tabId,code,courseId:event.classroom_course_id,courseWorkId:event.coursework_id,
      version:assignment.version,templateDocumentId:assignment.templateDocumentId,
      googleUserId:event.student_id,submissionId:event.submission_id};
    const route='/api/admin/classroom-practice/copy';
    const fields=['documentId','tabId','code','courseId','courseWorkId','version','submissionId'];
    function entryUrl(bindingId){
      const url=new URL(page);
      url.searchParams.set('lesson',code);
      url.hash='classroom='+bindingId;
      return url.href;
    }
    if(previous&&previous.attempt?.sourceHash!==practiceSourceHash(name,previous.binding_id,input,entryUrl(previous.binding_id))){
      if(previous.attempt?.assignmentCode===code)fail('CTA_PRACTICE_WRITE_ATTEMPT_TARGET_CHANGED');
      return {documentId,status:'pending'};
    }
    function checked(receipt){
      if(receipt?.ok!==true||fields.some(field=>receipt[field]!==input[field])||
        !['reserved','verified'].includes(receipt.status)||!/^[0-9a-f-]{36}$/i.test(receipt.bindingId||''))
        fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');
      if(receipt.entryUrl!==entryUrl(receipt.bindingId))fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');
      return receipt;
    }
    const binding={document_id:documentId,tab_id:tabId,code,sourceMode:'classroom_homework'};
    const layout={cta:contract.cta,status:heading};
    function currentLinks(cta){
      return cta.fragments.flatMap(fragment=>fragment.chars.map(character=>character.style.link?.url)).filter(Boolean);
    }
    const {cta}=locateReading67Homework(document,binding,layout);
    const existingLinks=[...new Set(currentLinks(cta))];
    if(existingLinks.length>1)fail('CTA_PRACTICE_EXISTING_LINK_REVIEW');
    const [observedUrl]=existingLinks;
    // An occupied CTA may only reuse a binding. Do not reserve a second entry.
    if(isConfirmationUrl(observedUrl)){
      if(previous||cta.fragments.some(f=>f.chars.some(c=>c.style.link?.url!==observedUrl)))
        fail('CTA_PRACTICE_EXISTING_LINK_REVIEW');
      if(!inspectConfirmation)fail('CTA_CONFIRMATION_UNAVAILABLE');
      return inspectConfirmation(event,code,assignment,observedUrl);
    }
    const response=await request(route,observedUrl?{...input,observedUrl,checkOnly:true}:input);
    if(await verifyExistingReceipt(response,authority,input,observedUrl)){
      if(previous||cta.fragments.some(fragment=>fragment.chars.some(ch=>ch.style.link?.url!==observedUrl)))
        fail('CTA_PRACTICE_EXISTING_LINK_REVIEW');
      return response;
    }
    const receipt=checked(response);
    const expectedUrl=receipt.entryUrl;
    if(observedUrl&&(receipt.created!==false||observedUrl!==expectedUrl))fail('CTA_PRACTICE_EXISTING_LINK_REVIEW');
    const job={kind:'cta',payload:{url:expectedUrl}};
    function inspect(current,terminators){
      const {cta}=locateReading67Homework(current,binding,layout);
      if(currentLinks(cta).some(url=>url!==expectedUrl))fail('CTA_PRACTICE_EXISTING_LINK_REVIEW');
      const plan=planReading67HomeworkWrite(current,{...binding,ctaTerminators:terminators},job,layout);
      return {...plan,boundary:practiceBoundaryDigest(current,tabId,cta.fragments)};
    }
    async function reserve(boundary,revision){
      const armed=checked(await request(route,{...input,boundary,revision}));
      if(armed.status!=='reserved'||armed.boundary!==boundary||armed.revision!==revision)
        fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');
      return armed;
    }
    async function complete(boundary,revision){
      const verified=checked(await request(route,{...input,boundary,revision,observedUrl:expectedUrl}));
      if(verified.status!=='verified'||verified.boundary!==boundary||verified.revision!==revision)
        fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');
      return verified;
    }
    if(sharedWriter){
      const revalidate=async()=>{
        const fresh=await attest(event,code,assignment,readClassroom,{accountIndex});
        if(fresh.tabId!==tabId||fresh.heading!==heading)fail('CTA_PRACTICE_SOURCE_CHANGED');
      };
      return sharedWriter.write({product:name,input,receipt,previous,inspect,reserve,complete,revalidate});
    }
    const plan=inspect(document);
    if(receipt.status==='verified'){
      if(!plan.verified)fail('CTA_PRACTICE_CONFIRMED_LINK_CHANGED');
      return receipt;
    }
    const {boundary}=plan;
    await reserve(boundary,revisionId);
    let current=document;
    if(!plan.verified){
      let writeError;
      try{await docs.write(documentId,plan);}catch(error){writeError=error;}
      current=await docs.read(documentId);
      const readback=inspect(current,plan.terminators);
      if(!readback.verified){
        if(writeError)throw writeError;
        fail('CTA_PRACTICE_READBACK_MISMATCH');
      }
    }
    if(inspect(current,plan.terminators).boundary!==boundary)fail('CTA_PRACTICE_BOUNDARY_CHANGED');
    return complete(boundary,current.revisionId);
  }
  return {
    name,readOnly,writeNotBefore,scopes,excludedCourseIds,observesSchedules:true,
    findCode:document=>locate(document,contract)?.code??null,
    findCodes:document=>[...new Set([...markers(document?.tabs,contract.code)].map(marker=>marker.code))],
    accepts:code=>contract.code.test(code),
    async registerAssignment({courseId,courseWorkId,assignmentCode,templateDocumentId,sourceVersion,course,readClassroom,accountIndex,readOnly:checkOnly=readOnly}) {
      const {work,templates}=await coursework(readClassroom,courseId,courseWorkId);
      if(work.updateTime!==sourceVersion||await locateTemplate(templates,assignmentCode,accountIndex)!==templateDocumentId)
        fail('CTA_PRACTICE_SOURCE_CHANGED');
      const release=await releaseOf(work,templates);
      const input={courseId,courseWorkId,code:assignmentCode,templateDocumentId,sourceVersion,
        className:course.classroomName,classroomReleaseAt:release,checkOnly};
      const result=await request('/api/admin/classroom-practice/assignment',input);
      if(result?.ok!==true||!['registered','eligible'].includes(result.status)||
        typeof result.created!=='boolean'||(checkOnly&&result.created)||(!checkOnly&&result.status!=='registered')||
        result.courseId!==courseId||result.courseWorkId!==courseWorkId||result.code!==assignmentCode||
        result.templateDocumentId!==templateDocumentId||result.classroomReleaseAt!==release||
        typeof result.version!=='string'||!result.version||!/^[a-f0-9]{64}$/.test(result.digest || '')||
        (result.status==='eligible'&&result.sourceVersion!==sourceVersion))
        fail('CTA_PRACTICE_ASSIGNMENT_RECEIPT_INVALID');
      return {...result,observedSourceVersion:sourceVersion};
    },
    async readVerifiedCopy(event,code,assignment,{readClassroom,accountIndex}) {
      const proof=await attest(event,code,assignment,readClassroom,{accountIndex,readback:true});
      const confirmation=await verifySubmittedLink({documentId:event.doc_id,tabId:proof.tabId,code,
        courseId:event.classroom_course_id,courseWorkId:event.coursework_id,version:assignment.version,
        templateDocumentId:assignment.templateDocumentId,googleUserId:event.student_id,submissionId:event.submission_id},
      proof.document,{tabId:proof.tabId,status:proof.heading},proof.authority,{event,assignment});
      if(confirmation)return confirmation;
      return {documentId:event.doc_id,status:'verified',assignmentCode:code,version:assignment.version};
    },
    async inspectCopy(event,code,assignment,{readClassroom,accountIndex,beforeRollout=false}) {
      const historicalInspection=beforeRollout===true&&Date.parse(assignment.observedSourceVersion)<Date.parse(writeNotBefore);
      const proof=await attest(event,code,assignment,readClassroom,{accountIndex,historicalInspection});
      if(proof.historical)return {documentId:event.doc_id,status:'historical',assignmentCode:code};
      return {documentId:event.doc_id,status:'eligible',tabId:proof.tabId,revisionId:proof.document.revisionId??null,
        assignmentCode:code,version:assignment.version,classroomReleaseAt:assignment.classroomReleaseAt};
    },
    async verifyCopy(input,readClassroom,account,{accountIndex}={}){
      if(!authorizeSource)fail('CTA_PRACTICE_MAPPING_UNAVAILABLE');
      const {courseId,courseWorkId,submissionId,googleUserId,documentId,code,tabId,templateDocumentId}=input;
      ownedRead(readClassroom,courseId,courseWorkId);
      const inSubmittedScope=input.verifiedEntry===true&&submittedEnabled(courseId);
      const [course,teacher]=await Promise.all([
        readClassroom('courses/'+courseId,{fields:inSubmittedScope?'id,courseState,ownerId':'id,courseState'}),
        readClassroom('courses/'+courseId+'/teachers/me',{fields:'courseId,userId'}),
      ]);
      if(course?.id!==courseId||course.courseState!=='ACTIVE'||teacher?.courseId!==courseId||
        !/^[1-9][0-9]{0,39}$/.test(teacher.userId||''))fail('CTA_PRACTICE_SOURCE_CHANGED');
      const submittedEntry=inSubmittedScope&&/^[1-9][0-9]{0,39}$/.test(course.ownerId||'')
        ?{input,ownerId:course.ownerId}:undefined;
      const proof=await attest({doc_id:documentId,classroom_course_id:courseId,coursework_id:courseWorkId,
        submission_id:submissionId,student_id:googleUserId},code,account?{}:{templateDocumentId},readClassroom,
        {account,accountIndex,submittedEntry});
      if(proof.tabId!==tabId||typeof proof.name!=='string'||!proof.name.trim())fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
      if(account){
        const binding={document_id:documentId,tab_id:tabId,code};
        const layout={cta:contract.cta,status:proof.heading};
        const current=locateReading67Homework(proof.document,binding,layout).cta;
        if(typeof input.entryUrl!=='string'||!input.entryUrl.startsWith('https://')||
          !current.fragments.every(fragment=>fragment.chars.every(character=>character.style.link?.url===input.entryUrl)))
          fail('CTA_PRACTICE_COPY_LINK_CHANGED');
      }
      return {name:proof.name};
    },
    ...(!readOnly?{registerCopy(event,code,assignment,{readClassroom,accountIndex}){
      return lockDocument(event.doc_id,()=>writeCopy(event,code,assignment,readClassroom,accountIndex));
    }}:{}),
  };
}
