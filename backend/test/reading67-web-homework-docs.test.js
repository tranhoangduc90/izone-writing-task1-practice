// Bảo vệ ranh giới ghi Google: không chạm bài khác/chữ tay, không coi request là readback.
import test from 'node:test';
import assert from 'node:assert/strict';
import {HOMEWORK_CTA as CTA,HOMEWORK_STATUS as STATUS,HOMEWORK_PREFIX as PREFIX,planReading67HomeworkWrite as plan,locateReading67Homework as locate} from '../src/reading-listening67/web-homework-docs.js';
const CODE='67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
const OTHER='67-practice-reading_matching_names_sentence_endings_mcq';
const binding={document_id:'fixture_doc',tab_id:'child',code:CODE,last_doc_text:''};
const paragraph=(start,text,style={})=>({paragraph:{elements:[{startIndex:start,endIndex:start+text.length+1,textRun:{content:text+'\n',textStyle:style}}]}});
function table(code,start,status='Chữ tay phải giữ',style={}){
 return {table:{tableRows:[
  {tableCells:[{content:[paragraph(start,CTA,style),paragraph(start+100,code)]}]},
  {tableCells:[{content:[paragraph(start+300,STATUS)]}]},
  {tableCells:[{content:[paragraph(start+400,status,{link:{url:'https://manual.test/link'},bold:true})]}]}
 ]}};
}
function document(status='Chữ tay phải giữ'){
 return {documentId:'fixture_doc',revisionId:'revision_fixture',tabs:[{tabProperties:{tabId:'parent'},childTabs:[{tabProperties:{tabId:'child'},documentTab:{body:{content:[table(OTHER,1000,'Không được đổi bài kia'),table(CODE,2000,status)]}}}]}]};
}
const completed={kind:'status',payload:{text:'Đã hoàn thành ngay từ lần đầu. Giảng viên nhấn vào đây để xem kết quả.',link:'https://page.test/reading-skills67/?teacher=1&attempt=fixture'}};

const formatted=completed.payload.text.replace(' Giảng viên','\nGiảng viên');

test('Hai Reading cùng child tab: đúng cặp CTA–mã và đúng ô trạng thái của bài này',()=>{
 const doc=document(),located=locate(doc,binding);assert.equal(located.cta.start,2000);
 const cta=plan(doc,binding,{kind:'cta',payload:{url:'https://page.test/reading-skills67/'}});
 assert.equal(cta.revisionId,'revision_fixture');assert.equal(cta.requests.length,1);
 assert.deepEqual(cta.requests[0].updateTextStyle.range,{startIndex:2000,endIndex:2000+CTA.length,tabId:'child'});
 const status=plan(doc,binding,completed);
 assert.equal(status.requests[0].insertText.location.index,2400+'Chữ tay phải giữ'.length);
 assert.equal(status.requests[0].insertText.text,'\n'+PREFIX+formatted);
 assert.ok(status.requests.every(r=>!r.deleteContentRange));
 assert.ok(status.requests.filter(r=>r.updateTextStyle).every(r=>r.updateTextStyle.range.startIndex>2400+'Chữ tay phải giữ'.length));
});
test('CTA retry đọc đúng từng ký tự style và giữ mọi thuộc tính ngoài ba trường cho phép',()=>{
 const doc=document(),target=doc.tabs[0].childTabs[0].documentTab.body.content[1].table.tableRows[0].tableCells[0].content[0];
 target.paragraph.elements[0].textRun.textStyle={link:{url:'https://page.test/app'},underline:false,foregroundColor:{color:{rgbColor:{red:1,green:1,blue:1}}},bold:true};
 assert.deepEqual(plan(doc,binding,{kind:'cta',payload:{url:'https://page.test/app'}}).requests,[]);
 const changed=plan(doc,binding,{kind:'cta',payload:{url:'https://page.test/new'}});
 assert.equal(changed.requests[0].updateTextStyle.fields,'link,underline,foregroundColor');
});
test('Trạng thái đã ghi nhưng mất ACK: đọc lại đúng chữ/link không tạo request hoặc dòng thứ hai',()=>{
 const doc=document('Chữ tay phải giữ\n'+PREFIX+formatted),cell=locate(doc,binding).cell;
 const run=cell.content[0].paragraph.elements[0];
 const raw=run.textRun.content,index=raw.indexOf('nhấn vào đây'),start=run.startIndex;
 cell.content[0].paragraph.elements=[
  {startIndex:start,textRun:{content:raw.slice(0,index),textStyle:{link:{url:'https://manual.test/link'},bold:true}}},
  {startIndex:start+index,textRun:{content:'nhấn vào đây',textStyle:{link:{url:completed.payload.link}}}},
  {startIndex:start+index+'nhấn vào đây'.length,textRun:{content:raw.slice(index+'nhấn vào đây'.length),textStyle:{}}}
 ];
 assert.equal(plan(doc,binding,completed).verified,true);
 assert.deepEqual(plan(doc,binding,completed).requests,[]);
});
test('Chỉ thay dòng tự động đã biết, giữ nguyên phần chữ/link nhập tay trước và sau',()=>{
 const old='Đã bắt đầu làm bài lần đầu tiên.',manual='Ghi chú trước\n',suffix='\nGhi chú sau';
 const doc=document(manual+PREFIX+old+suffix),result=plan(doc,{...binding,last_doc_text:old},completed);
 assert.deepEqual(result.requests[0].deleteContentRange.range,{startIndex:2400+manual.length,endIndex:2400+manual.length+PREFIX.length+old.length,tabId:'child'});
 assert.equal(result.requests[1].insertText.text,PREFIX+formatted);
});
test('Dòng tự động sửa tay, bị xóa hoặc trùng thì dừng; không ghi đè hoặc chèn dòng thay thế',()=>{
 for(const value of ['Chữ tay\n'+PREFIX+'GV đã sửa','Chữ tay',PREFIX+'Một\n'+PREFIX+'Hai']){
  assert.throws(()=>plan(document(value),{...binding,last_doc_text:'Đã ghi trước'},completed),e=>['DOC_MANUAL_CONFLICT','DOC_STATUS_AMBIGUOUS'].includes(e.code));
 }
});
test('Sai tài liệu/tab, mã inline/trùng và CTA không kề mã đều bị chặn trước Google',()=>{
 assert.throws(()=>plan(document(),{...binding,document_id:'other'},completed),e=>e.code==='DOC_IDENTITY_MISMATCH');
 assert.throws(()=>plan(document(),{...binding,tab_id:'absent'},completed),e=>e.code==='DOC_TAB_NOT_FOUND');
 for(const change of [
  doc=>doc.tabs[0].childTabs[0].documentTab.body.content.push(table(CODE,3000)),
  doc=>{doc.tabs[0].childTabs[0].documentTab.body.content[1].table.tableRows[0].tableCells[0].content[1]=paragraph(2100,'Mã: '+CODE);},
  doc=>{doc.tabs[0].childTabs[0].documentTab.body.content[1].table.tableRows[0].tableCells[0].content[0]=paragraph(2000,'Nút khác');}
 ]){const doc=document();change(doc);assert.throws(()=>plan(doc,binding,completed));}
});
test('Mã không có ranh giới bảng và nhiều ô trạng thái: không chọn ô đầu theo vị trí',()=>{
 const doc=document();doc.tabs[0].childTabs[0].documentTab.body.content=[paragraph(1,CTA),paragraph(100,CODE),table(OTHER,1000),table('67-other',2000)];
 assert.throws(()=>plan(doc,binding,completed),e=>e.code==='DOC_STATUS_AMBIGUOUS');
});

// Mẫu thật dùng nhãn Reading riêng; kỳ vọng giữ literal độc lập với hằng production.
// Các bảng lồng/ô gộp giống Homework: không cấp sẵn kết quả chọn ô trong fixture.
function homeworkSection(code,start,heading,statusText='',cta=CTA){
 const empty=startIndex=>({content:[paragraph(startIndex,'')]});
 const status={content:[paragraph(start+400,statusText)],tableCellStyle:{columnSpan:2}};
 return {status,element:{table:{tableRows:[
  {tableCells:[{content:[{table:{tableRows:[{tableCells:[{content:[paragraph(start,cta),paragraph(start+100,code)]}]}]}}]},empty(start+150)]},
  {tableCells:[{content:[paragraph(start+300,heading)],tableCellStyle:{columnSpan:2}},empty(start+350)]},
  {tableCells:[status,empty(start+450)]}
 ]}}};
}
function combinedHomework({readingHeading='TÌNH TRẠNG NỘP BÀI READING',wrap=false,other=false}={}){
 const reading=homeworkSection(CODE,2000,readingHeading);
 const listening=homeworkSection('67-practice-listening_fixture',4000,'TÌNH TRẠNG NỘP BÀI THỰC CHIẾN','Listening thực chiến (tự động): Đã bắt đầu làm bài lần đầu tiên.');
 const sections=[reading.element,listening.element];
 if(other)sections.push(homeworkSection(OTHER,6000,'TÌNH TRẠNG NỘP BÀI READING','Giữ bài Reading khác').element);
 const content=wrap?[{table:{tableRows:[{tableCells:[{content:sections}]}]}}]:sections;
 return {reading,listening,doc:{documentId:'fixture_doc',revisionId:'revision_fixture',tabs:[{tabProperties:{tabId:'child'},documentTab:{body:{content}}}]}};
}
test('Homework Reading–Listening: ghi dưới nhãn READING, giữ nguyên ô Listening và ô gộp',()=>{
 const f=combinedHomework(),before=structuredClone(f.listening.element);
 assert.equal(locate(f.doc,binding).cell,f.reading.status);
 const result=plan(f.doc,binding,completed);
 assert.equal(result.requests[0].insertText.location.index,2400);
 assert.equal(result.requests[0].insertText.text,PREFIX+formatted);
 assert.ok(result.requests.every(r=>!r.deleteContentRange));
 assert.deepEqual(f.listening.element,before);
});
test('Thiếu nhãn Reading trong bảng bài: không dùng ô duy nhất ở bài khác, kể cả chung bảng bọc',()=>{
 for(const wrap of [false,true]){
  const f=combinedHomework({readingHeading:'Nhãn trạng thái bị thiếu',wrap,other:true});
  assert.throws(()=>plan(f.doc,binding,completed),e=>e.code==='DOC_STATUS_AMBIGUOUS');
 }
});
test('CTA–mã ngoài bảng bài: không lấy ô trạng thái duy nhất ở bảng bên cạnh',()=>{
 const doc={documentId:'fixture_doc',revisionId:'revision_fixture',tabs:[{tabProperties:{tabId:'child'},documentTab:{body:{content:[paragraph(1,CTA),paragraph(100,CODE),homeworkSection(OTHER,2000,'TÌNH TRẠNG NỘP BÀI READING').element]}}}]};
 assert.throws(()=>plan(doc,binding,completed),e=>e.code==='DOC_STATUS_AMBIGUOUS');
});
test('Reading đúng nhãn nhưng có hai vùng trạng thái trong cùng bảng: dừng vì mơ hồ',()=>{
 const f=combinedHomework(),rows=f.reading.element.table.tableRows;
 rows.push({tableCells:[{content:[paragraph(2600,'TÌNH TRẠNG NỘP BÀI READING')]}]},{tableCells:[{content:[paragraph(2700,'')]}]});
 assert.throws(()=>plan(f.doc,binding,completed),e=>e.code==='DOC_STATUS_AMBIGUOUS');
});
test('Dòng cũ còn ở Listening, Reading trống: báo xung đột thay vì tự nhân dòng hoặc xóa Listening',()=>{
 const f=combinedHomework(),old=completed.payload.text;
 f.listening.status.content.push(paragraph(4500,PREFIX+old));
 const before=structuredClone(f.doc);
 assert.throws(()=>plan(f.doc,{...binding,last_doc_text:old},completed),e=>e.code==='DOC_MANUAL_CONFLICT');
 assert.deepEqual(f.doc,before);
});

test('Khối nhiều dòng bị sửa tay ở đoạn tiếp theo được giữ nguyên',()=>{
 const current=document('Chữ tay phải giữ\n'+PREFIX+formatted.replace('xem kết quả','xem ghi chú'));
 assert.throws(()=>plan(current,{...binding,last_doc_text:completed.payload.text},completed),e=>e.code==='DOC_MANUAL_CONFLICT');
});

test('Classroom CTA restores the exact paragraph terminator and rejects a changed readback',()=>{
 const doc=document(),native={...binding,sourceMode:'classroom_homework'};
 const job={kind:'cta',payload:{url:'https://page.test/native-homework/'}};
 const style={color:{rgbColor:{red:0.3,green:0.2,blue:0.1}}};
 const button=doc.tabs[0].childTabs[0].documentTab.body.content[1].table.tableRows[0].tableCells[0].content[0].paragraph;
 const start=button.elements[0].startIndex,end=start+CTA.length;
 button.elements=[
  {startIndex:start,textRun:{content:CTA,textStyle:{}}},
  {startIndex:end,textRun:{content:'\n',textStyle:{foregroundColor:style,underline:true}}},
 ];
 const initial=plan(doc,native,job);
 assert.equal(initial.requests.length,2);
 assert.deepEqual(initial.requests[1],{updateTextStyle:{
  range:{startIndex:end,endIndex:end+1,tabId:binding.tab_id},
  fields:'foregroundColor,underline',textStyle:{foregroundColor:style,underline:true},
 }});
 button.elements[0].textRun.textStyle=initial.requests[0].updateTextStyle.textStyle;
 const readback={...native,ctaTerminators:initial.terminators};
 assert.equal(plan(doc,readback,job).verified,true);
 button.elements[1].textRun.textStyle=button.elements[0].textRun.textStyle;
 assert.throws(()=>plan(doc,readback,job),{code:'DOC_CTA_BOUNDARY_CHANGED'});
});

test('two Reading Homework cards and one Listening Homework card keep three distinct status targets',()=>{
 const code2='67-reading-green-roofs';
 const listeningCode='67-listening-horton-castle';
 const listeningCta='NHẤN VÀO ĐÂY ĐỂ LUYỆN TẬP LISTENING';
 const listeningStatus='TÌNH TRẠNG NỘP BÀI THỰC CHIẾN';
 const listeningContract={cta:listeningCta,status:listeningStatus,prefix:'Listening thực chiến (tự động): '};
 const r1=homeworkSection(CODE,1000,'TÌNH TRẠNG NỘP BÀI READING');
 const r2=homeworkSection(code2,2000,'TÌNH TRẠNG NỘP BÀI READING');
 const l=homeworkSection(listeningCode,3000,listeningStatus,'',listeningCta);
 const doc={documentId:'fixture_doc',revisionId:'revision_combined',tabs:[{tabProperties:{tabId:'child'},
   documentTab:{body:{content:[r2.element,l.element,r1.element]}}}]};
 const scopes=[[CODE,r1,1400,{}],[code2,r2,2400,{}],[listeningCode,l,3400,listeningContract]];
 for(const [code,card,index,contract] of scopes){
   const target={...binding,code};
   assert.equal(locate(doc,target,contract).cell,card.status);
   const result=plan(doc,target,completed,contract);
   assert.equal(result.requests[0].insertText.location.index,index);
 }
 r2.element.table.tableRows[1].tableCells[0].content=[paragraph(2300,'TÌNH TRẠNG NỘP BÀI REvdvADING')];
 assert.throws(()=>plan(doc,{...binding,code:code2},completed),{code:'DOC_STATUS_AMBIGUOUS'});
 assert.equal(plan(doc,binding,completed).requests[0].insertText.location.index,1400);
 assert.equal(plan(doc,{...binding,code:listeningCode},completed,listeningContract).requests[0].insertText.location.index,3400);
});

test('Mã Materials giữ đúng nút khi đổi chữ trên thẻ một ô',()=>{
 const doc=document(),cards=doc.tabs[0].childTabs[0].documentTab.body.content;
 const other=cards[0].table.tableRows[0].tableCells[0].content;
 const card=cards[1].table.tableRows[0].tableCells[0].content;
 const caption='Mở bài Materials';
 const button=paragraph(2000,caption,{bold:true,foregroundColor:{color:{rgbColor:{red:1,green:1,blue:1}}}});
 button.paragraph.paragraphStyle={alignment:'CENTER'};
 const wrapper={table:{tableRows:[{tableCells:[{content:[button]}]}]}};
 card[0]=wrapper;
 const url='https://page.test/materials';
 const payload={kind:'cta',payload:{url}};
 const changes=plan(doc,binding,payload).requests;
 assert.deepEqual(changes.map(r=>r.updateTextStyle.range),[{tabId:'child',startIndex:2000,endIndex:2000+caption.length}]);
 assert.equal(other[0].paragraph.elements[0].textRun.content,CTA+'\n');
 Object.assign(button.paragraph.elements[0].textRun.textStyle,{link:{url},underline:false});
 assert.deepEqual(plan(doc,binding,payload).requests,[]);
 card.unshift(structuredClone(wrapper));
 assert.throws(()=>plan(doc,binding,payload),{code:'DOC_CTA_PAIR_INVALID'});
 card.splice(0,2,paragraph(2000,'Ghi chú trước mã'));
 assert.throws(()=>plan(doc,binding,payload),{code:'DOC_CTA_PAIR_INVALID'});
});
