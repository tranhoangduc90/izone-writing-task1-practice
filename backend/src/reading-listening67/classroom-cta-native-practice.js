import { locateReading67Homework } from './web-homework-docs.js';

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
const documentMime='application/vnd.google-apps.document';
const fail=code=>{throw Object.assign(new Error(code),{code});};

function *markers(tabs,pattern) {
  function *paragraphs(elements) {
    for(const node of elements||[]) {
      if(node.paragraph) {
        const text=(node.paragraph.elements||[]).map(run=>run.textRun?.content||'').join('').trim();
        if(pattern.test(text))yield text;
      }
      for(const row of node.table?.tableRows||[])
        for(const cell of row.tableCells||[])yield* paragraphs(cell.content);
    }
  }
  for(const tab of tabs||[]) {
    for(const code of paragraphs(tab.documentTab?.body?.content))yield {code,tabId:tab.tabProperties?.tabId};
    yield* markers(tab.childTabs,pattern);
  }
}

function locate(document,contract) {
  const matches=[...markers(document?.tabs,contract.code)];
  if(!matches.length)return null;
  if(matches.length!==1 || !matches[0].tabId || !document.documentId || !document.revisionId)
    fail('CTA_PRACTICE_CODE_AMBIGUOUS');
  const {code,tabId}=matches[0];
  const binding={document_id:document.documentId,tab_id:tabId,code};
  for(const status of contract.status) {
    try {
      locateReading67Homework(document,binding,{cta:contract.cta,status});
      return matches[0];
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

export function createPracticeCtaInventoryAdapter({name,request,docs,readOnly=true,scopes=[],excludedCourseIds=[],releaseObservations}) {
  const contract=contracts[name];
  if(!contract||!readOnly||typeof request!=='function'||!docs?.read||!docs?.file)
    fail('CTA_PRACTICE_PREVIEW_CONFIG_INVALID');
  async function locateTemplate(ids,code) {
    const found=[];
    for(const id of ids){
      const doc=await docs.read(id);
      if(doc===null)continue;
      if(doc?.documentId!==id)fail('CTA_PRACTICE_SOURCE_CHANGED');
      if(locate(doc,contract)?.code===code)found.push(id);
    }
    if(found.length!==1)fail('CTA_PRACTICE_TEMPLATE_INVALID');
    return found[0];
  }
  async function releaseOf(work,templates){
    return readRelease(work)??(releaseObservations
      ?await releaseObservations.lookup({courseId:work.courseId,courseWorkId:work.id,sourceVersion:work.updateTime,templateIds:templates})
      :null);
  }
  return {
    name,readOnly,scopes,excludedCourseIds,observesSchedules:true,
    findCode:document=>locate(document,contract)?.code??null,
    accepts:code=>contract.code.test(code),
    async registerAssignment({courseId,courseWorkId,assignmentCode,templateDocumentId,sourceVersion,course,readClassroom}) {
      const {work,templates}=await coursework(readClassroom,courseId,courseWorkId);
      if(work.updateTime!==sourceVersion||await locateTemplate(templates,assignmentCode)!==templateDocumentId)
        fail('CTA_PRACTICE_SOURCE_CHANGED');
      const release=await releaseOf(work,templates);
      const input={courseId,courseWorkId,code:assignmentCode,templateDocumentId,sourceVersion,
        className:course.classroomName,classroomReleaseAt:release,checkOnly:true};
      const result=await request('/api/admin/classroom-practice/assignment',input);
      if(result?.ok!==true||!['registered','eligible'].includes(result.status)||result.created!==false||
        result.courseId!==courseId||result.courseWorkId!==courseWorkId||result.code!==assignmentCode||
        result.templateDocumentId!==templateDocumentId||result.classroomReleaseAt!==release||
        typeof result.version!=='string'||!result.version||!/^[a-f0-9]{64}$/.test(result.digest || '')||
        (result.status==='eligible'&&result.sourceVersion!==sourceVersion))
        fail('CTA_PRACTICE_ASSIGNMENT_RECEIPT_INVALID');
      return {...result,observedSourceVersion:sourceVersion};
    },
    async inspectCopy(event,code,assignment,{readClassroom}) {
      const {doc_id:documentId,classroom_course_id:courseId,coursework_id:courseWorkId,
        submission_id:submissionId,student_id:googleUserId}=event;
      if(!fileId.test(documentId)||!/^[A-Za-z0-9_-]{1,200}$/.test(submissionId)||
          !/^[1-9][0-9]{0,39}$/.test(googleUserId))fail('CTA_PRACTICE_COPY_INVALID');
      const {work,path,templates}=await coursework(readClassroom,courseId,courseWorkId);
      if(work.updateTime!==assignment.observedSourceVersion||(await releaseOf(work,templates))!==assignment.classroomReleaseAt||
        templates.includes(documentId)||!templates.includes(assignment.templateDocumentId)||
        (work.assigneeMode==='INDIVIDUAL_STUDENTS'&&!work.individualStudentsOptions?.studentIds?.includes(googleUserId)))
        fail('CTA_PRACTICE_SOURCE_CHANGED');
      const [submission,student,file]=await Promise.all([
        readClassroom(path+'/studentSubmissions/'+submissionId),
        readClassroom('courses/'+courseId+'/students/'+googleUserId,{fields:'courseId,userId,profile(id,emailAddress)'}),
        docs.file(documentId),
      ]);
      const attachments=(submission.assignmentSubmission?.attachments||[]).map(row=>row.driveFile?.id).filter(Boolean);
      const email=student.profile?.emailAddress?.toLowerCase();
      if(submission.id!==submissionId||submission.courseId!==courseId||submission.courseWorkId!==courseWorkId||
        submission.userId!==googleUserId||!attachments.includes(documentId)||attachments.length>20||
        new Set(attachments).size!==attachments.length||attachments.some(id=>!fileId.test(id))||
        student.courseId!==courseId||student.userId!==googleUserId||student.profile?.id!==googleUserId||!email||
        file?.id!==documentId||file.trashed===true||file.mimeType!==documentMime||
        file.owners?.length!==1||file.owners[0].emailAddress?.toLowerCase()!==email)
        fail('CTA_PRACTICE_COPY_OWNER_CHANGED');
      const document=await docs.read(documentId);
      const target=locate(document,contract);
      if(document?.documentId!==documentId||target?.code!==code)fail('CTA_PRACTICE_CODE_MISMATCH');
      for(const otherId of attachments.filter(id=>id!==documentId&&!templates.includes(id))) {
        const other=await docs.read(otherId);
        if(other!==null&&(other?.documentId!==otherId||locate(other,contract)?.code===code))
          fail('CTA_PRACTICE_COPY_AMBIGUOUS');
      }
      return {documentId,status:'eligible',tabId:target.tabId,revisionId:document.revisionId,
        assignmentCode:code,version:assignment.version,classroomReleaseAt:assignment.classroomReleaseAt};
    },
  };
}
