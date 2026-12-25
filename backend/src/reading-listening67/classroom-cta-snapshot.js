import {createHash} from 'node:crypto';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Inventory only. Include every visible body run and link, even inside nested tables.
function snapshot(tabs){
  const rows=[];
  function visit(nodes){
    for(const item of nodes??[]){
      for(const part of item.paragraph?.elements??[]){
        if(part.textRun)rows.push([part.textRun.content,part.textRun.textStyle?.link?.url]);
      }
      for(const row of item.table?.tableRows??[])for(const cell of row.tableCells)visit(cell.content);
    }
  }
  for(const tab of tabs){
    rows.push(tab.tabProperties.tabId);
    visit(tab.documentTab.body.content);
    rows.push(snapshot(tab.childTabs??[]));
  }
  return rows;
}

// A match never returns eligibility, ownership or a delivery receipt.
export async function inspectSnapshot(context,read,known){
  const {beforeRollout,readOnly,target,course,work,version,template,id,user,document,product,code,error}=context;
  if(beforeRollout!==true||readOnly!==true||target)return false;
  const expected=known.get(digest([course,work,version,template,id,user,document,product,code,error]));
  if(!expected)return false;
  const base='courses/'+course;
  const copy=await read.classroom(base+'/courseWork/'+work+'/studentSubmissions/'+id);
  const files=copy.assignmentSubmission.attachments;
  if(copy.courseId!==course||copy.courseWorkId!==work||copy.id!==id||copy.userId!==user||
    files.length!==1||files[0].driveFile?.id!==document)return false;
  const student=await read.classroom(base+'/students/'+user,{fields:'userId,profile(id,emailAddress)'});
  if(student.userId!==user||student.profile.id!==user)return false;
  const email=student.profile.emailAddress.toLowerCase();
  const file=await read.file(document);
  if(file.id!==document||file.trashed!==false||file.mimeType!=='application/vnd.google-apps.document'||file.owners.length!==1)return false;
  const owner=file.owners[0].emailAddress.toLowerCase();
  if(copy.state==='TURNED_IN'){
    if(owner===email||await read.canRead(document,email)!==true)return false;
  }else if(owner!==email)return false;
  const doc=await read.document(document);
  return doc.documentId===document&&!!doc.revisionId&&
    digest([copy.updateTime,copy.state,email,owner,snapshot(doc.tabs)])===expected;
}
