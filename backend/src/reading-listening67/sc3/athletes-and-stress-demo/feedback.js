'use strict';
// Chỉ nạp ở máy chủ và HTML ngoại tuyến.
function sentenceRules(lesson){
 const answers={19:['injury','B','possible risk ↔ potential dangers'],20:['serves','D','fewer good ↔ more unsuccessful'],21:['excitement','F','positive feeling ↔ excitement, rather than nerves'],22:['visualisation','F','psychological technique ↔ psychological skills']};
 const questionFor=k=>lesson.questions.find(q=>String(q.number)===k);
 const polarity=k=>['20','21'].includes(k)?'l6.sc.q'+k+'.polarity.diagnostic':null;
 const norm=x=>String(x??'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d').replace(/[^a-z0-9]+/g,' ').trim();
 const match=(v,list)=>list.split('|').some(word=>(' '+norm(v)+' ').includes(' '+norm(word)+' '));
 const rules={
  19:{
   lead:['demands|demand','demands','Tìm danh từ trong mệnh đề chính, trước phần nêu ví dụ.'],
   support:['risk|possible risk','possible risk','Chi tiết sau “for example” nói đến khả năng gặp điều bất lợi nào?'],
   main:['demands','demands','Có nhiều đoạn nói đến áp lực. Đối chiếu thêm chi tiết nêu ví dụ.'],
   other:['dangers','potential dangers such as injury','Tìm cụm chỉ nguy cơ đứng trước ví dụ cụ thể.'],
   hint:'Sau “risk of” cần danh từ chỉ một rủi ro cụ thể.',
   why:'“Risk of” tương ứng với “dangers such as”. Từ sau “such as” là ví dụ về rủi ro.'
  },
  20:{
   lead:['cortisol|tennis','Cortisol + tennis','Dùng cả thuật ngữ và môn thể thao để khoanh vùng câu.', 'tennis'],
   support:['fewer good|fewer','fewer good','Xét cả số lượng và chất lượng trong cụm đứng trước chỗ trống.'],
   tone:'Tiêu cực',toneHint:'Hãy xét cả cụm có từ chỉ số lượng, đừng chỉ nhìn vào “good”.',
   main:['cortisol|tennis','tennis players, cortisol','Tìm câu có cả tên môn thể thao và hormone.', 'tennis'],
   other:['more unsuccessful|unsuccessful','more unsuccessful serves','Đối chiếu số lần thành công và số lần thất bại.'],
   hint:'Tìm danh từ số nhiều chỉ hành động của tay vợt, ngay sau cụm mô tả kết quả.',
   why:'Số lần giao bóng không thành công tăng tương ứng với ít cú giao bóng tốt hơn. “Fewer” cần danh từ đếm được số nhiều.'
  },
  21:{
   lead:['psychologists|psychologist','Psychologists','Tìm người có chuyên môn giúp vận động viên thay đổi nhận thức.'],
   support:['view|positive|positive feeling','view','Xét cách nhìn nhận hoặc sắc thái cảm xúc trong câu.'],
   tone:'Tích cực',toneHint:'Cảm xúc cần tìm mang sắc thái nào trong câu hỏi?',
   main:['psychologists','Psychologists','Đối chiếu đúng tên nghề, tránh nhầm hai tính từ gần giống nhau.'],
   other:['see|as excitement|excitement','see a higher heart rate as excitement, rather than nerves','Tìm động từ diễn tả cách nhìn nhận và cấu trúc đối lập.'],
   hint:'Chọn từ chỉ cảm xúc phù hợp với câu hỏi ở một phía của cụm đối lập.',
   why:'“View” được diễn đạt bằng “see”. Cụm “rather than” phân biệt hứng khởi với lo lắng.'
  },
  22:{
   lead:['technique|psychological technique','psychological technique','Tìm danh từ chỉ loại phương pháp mà chỗ trống là một ví dụ.'],
   support:['reduce|reduce stress','reduce','Chú ý động từ cho biết tác động của phương pháp.'],
   main:['skills|psychological skills','psychological skills','Trong bài, tác giả dùng danh từ số nhiều để chỉ nhóm kỹ năng.'],
   other:['decrease','decrease physiological responses','Tìm động từ mô tả tác động lên phản ứng cơ thể.'],
   hint:'Tìm tên của một kỹ thuật cụ thể được dùng làm ví dụ, không điền tên cả nhóm.',
   why:'“Technique” tương ứng với “skills”, “reduce” tương ứng với “decrease”. Sau “such as” là tên kỹ thuật cần điền.'
  }
 };
 const notes={
  A:[
   [['van dong vien|the thao|athlete','ap luc|cang thang|stress|pressure','emma|raducanu|wimbledon|quan vot'],'Vận động viên chịu áp lực thể chất và tâm lý. Emma phải rút lui khi khó kiểm soát nhịp thở và nhịp tim.','Nêu khó khăn của vận động viên rồi liên hệ trường hợp cụ thể trong đoạn.'],
   [['ap luc|kho khan|nhan dinh|van de|pressure','vi du|minh hoa|emma|dan chung|example'],'Áp lực thi đấu → ví dụ minh họa.','Tách nhận định chung khỏi ví dụ minh họa.']
  ],
  B:[
   [['yeu cau|doi hoi|demand|ap luc','nguon luc|kha nang|resource|nang luc','cang thang|stress|ap luc'],'Căng thẳng xuất hiện khi yêu cầu thi đấu vượt quá nguồn lực mà vận động viên cho rằng mình có.','So sánh điều cuộc thi đòi hỏi với khả năng ứng phó của vận động viên.'],
   [['yeu cau|doi hoi|demand|hai yeu to','nguon luc|kha nang|resource|giai thich|phan tich'],'Căng thẳng → so sánh yêu cầu với nguồn lực.','Rút gọn thành quan hệ giữa hai yếu tố chi phối căng thẳng.']
  ]
 };
 // Check chỉ nhận hai từ khóa, không đọc các ô dự đoán hoặc đáp án.
 function keywords(k,main,extra){
  const rule=rules[k];
  return [rule.lead,rule.support].map(([words,sample,hint],i)=>{
   const input=norm(i?extra:main);
   const pair=k==='20'&&!i;
   const ok=pair?['cortisol tennis','cortisol tennis players','tennis cortisol','tennis players cortisol'].includes(input.replace(/\b(and|va)\b/g,' ').replace(/\s+/g,' ').trim()):words.split('|').includes(input);
   return {ok,sample,hint,partial:!ok&&pair&&match(input,words)}
  })
 }

 // Nội dung theo tab t.330f01t0jjb3. Không tiết lộ từ cần điền trong bước Check.
 const samples={
  '19':'Risk — Dạng gốc\nRisky — Đổi dạng từ\nDanger — Từ đồng nghĩa',
  '20':'Fewer good\nLess good\nMore bad / Unsuccessful — Đổi góc nhìn từ ít lần thành công sang nhiều lần thất bại.',
  '21':'Ví dụ cho View trong tài liệu\nView\nViewer / Viewing\nSee / Look at\nPositive cũng là từ khóa phụ hợp lệ.',
  '22':'Reduce → Decrease → Lower'
 };
 const yellow=[
  ['“Demands” nằm trong mệnh đề chính, trước phần ví dụ. Em hãy tìm ý chính rồi đối chiếu chi tiết về rủi ro.',
   'Chi tiết nào nói đến nguy cơ mà vận động viên có thể gặp phải? Hãy dùng “Risk” để kiểm tra ví dụ sau mệnh đề chính.'],
  ['Cortisol là thuật ngữ khoa học và Tennis là môn thể thao cụ thể. Hãy tìm cả hai để khoanh vùng câu.',
   'Chú ý cả số lượng và chất lượng. “Fewer” cho biết số lượng giảm, còn “good” mô tả chất lượng.'],
  ['“Psychologists” chỉ một nghề cụ thể, giúp em xác định người đang hỗ trợ vận động viên.',
   'Em có thể bám vào cách nhìn nhận qua “View” hoặc sắc thái cảm xúc qua “Positive”.'],
  ['Từ cần điền là tên một kỹ thuật. Hãy dùng “Technique” để xác định nhóm thông tin trước khi tìm ví dụ cụ thể.',
   'Để kiểm tra đúng tác dụng của kỹ thuật, hãy để ý động từ “Reduce” và đối tượng chịu tác động.']
 ];
 const summaries={
  "risk": "“Risk” dễ được diễn đạt lại và nằm trong một ví dụ. Em hãy tìm “Demands” ở mệnh đề chính trước rồi dùng “Risk” để đối chiếu.",
  "cope": "“Cope with” dễ bị biến đổi trong bài đọc. Em hãy ưu tiên “Demands” để tìm ý chính trước khi kiểm tra ví dụ.",
  "stress": "“Performance stress” giúp em tìm được chủ đề của đoạn, nhưng thông tin cần điền nằm ở phần liệt kê các yêu cầu. Hãy tìm “Demands” để đến gần thông tin cần tìm hơn.",
  "physiology": "“Physiological responses” dễ bị nhầm với “Psychological responses” và xuất hiện trong nhiều ngữ cảnh. “Psychologists” là tên nghề nghiệp, giúp em xác định đúng vị trí nhanh hơn."
};
 const red={
  "risk": "Một từ gần chỗ trống chưa chắc là dấu hiệu dễ tìm. Hãy thử nghĩ xem tác giả có nhiều cách diễn đạt lại từ đó không. Ở câu này, “for example” mở đầu phần minh họa. “Demands” ở trước phần đó giúp em tìm đúng ý chính, rồi mới đối chiếu rủi ro trong ví dụ.",
  "cope": "Cụm động từ trong ví dụ dễ được viết lại. Hãy xác định danh từ ở mệnh đề chính để khoanh vùng trước. Khi đã thấy phần liệt kê, em mới kiểm tra xem ví dụ nào khớp với câu hỏi.",
  "stress": "Một số bạn chọn “Performance stress” - có vẻ đây là thuật ngữ chuyên ngành, và nó có điểm tốt là: câu đề bài có ý định “định nghĩa” xem Performance stress là gì - nó là chủ ngữ và có động từ involves. Đoạn văn cũng sẽ đi theo mạch ý này - và nhờ vậy mà mới đọc đầu đoạn B ta đã bắt gặp Performance stress rồi. Chỉ có 1 vấn đề là: \nMở đầu: \"...some level of performance stress is almost unavoidable.\" => Nếu bạn dừng ở đây, bạn chưa thấy manh mối nào về \"risk\" hay \"______\".\nPhần giữa: \"...exchange between two factors: demands and resources.\" => Bắt đầu vào vùng chứa nhiều keyword phụ.\nPhần cuối: \"These demands include...\" => Đây chính là lúc tác giả liệt kê chi tiết. Đáp án ______ nằm ngay trong danh sách liệt kê này.\nVậy là khi đã phát hiện “Performance stress”, sẽ còn lâu chúng ta mới tìm được các keyword phụ. Lúc này trí nhớ ngắn hạn của thí sinh sẽ rất quan trọng: phải treo sẵn “Performance stress” trong đầu khi đọc cả đoạn B.",
  "physiology": "Khi đọc lướt, em rất dễ nhầm “physiological” (thuộc về sinh lý) với “psychological” (thuộc về tâm lý) vì cả hai đều đi kèm “responses”. Ngoài ra, phản ứng sinh lý được nhắc đến trong cả phần nói về cảm xúc lẫn phần nói về kỹ thuật. Hãy tìm “Psychologists” trước rồi kiểm tra xem người đó đang giúp vận động viên thay đổi cách nhìn nhận điều gì."
};
 function checkPair(k,main,extra){
  const chosen=norm(main);
  const caseId=k==='19'?({
   'risk':'risk','possible risk':'risk','risk of':'risk','possible risk of':'risk',
   'cope with':'cope','coping with':'cope','performance stress':'stress'
  })[chosen]:k==='21'&&['physiological response','physiological responses','their physiological responses'].includes(chosen)?'physiology':null;
  return keywords(k,main,extra).map((r,i)=>{
   const special=!i&&typeof red[caseId]==='string'?red[caseId]:null;
   const sample=[['Demands','Risk'],['Cortisol và Tennis','Fewer good'],['Psychologists','View hoặc Positive'],['Technique','Reduce']][Number(k)-19][i];
   const source=special?'red':'yellow';
   const explanation=special||yellow[Number(k)-19][i];
   return {...r,sample,summary:special?summaries[caseId]:null,caseId:special?caseId:null,partial:!!special||r.partial,source,explanation}
  })
 }
 function assess(k,f){
  const rows=[];
  function add(id,name,ok,sample,hint,partial=false){
   const value=String(f[id]??'').trim();
   rows.push({id,name,value,sample,hint,guide:/\.(leader|supporter|diagnostic)$/.test(id),kind:!value?'blank':ok?'correct':partial?'partial':'incorrect'})
  }
  if(notes[k]){
   const t=lesson.paragraphs.find(p=>p.id===k).targets;
   notes[k].forEach(([groups,sample,hint],i)=>{
    const id=t['level'+(i+1)],v=f[id],n=groups.filter(g=>match(v,g)).length;
    add(id,'Nén cấp '+(i+1),n===groups.length||norm(v)===norm(sample),sample,hint,n>0)
   });
   return rows
  }
  const t=questionFor(k).targets,r=rules[k],[word,place]=answers[k];
  function phrase(id,name,[words,sample,hint,both]){
   const v=f[id],has=match(v,words);
   add(id,name,has&&(!both||match(v,'cortisol')&&match(v,both)),sample,hint,has)
  }
  checkPair(k,f[t.leader],f[t.supporter]).forEach((result,i)=>{
   add(i?t.supporter:t.leader,i?'Từ khóa phụ':'Từ khóa chính',result.ok,result.sample,result.ok?result.hint:"Đã được hướng dẫn · "+result.sample,result.partial)
  });
  const prediction=t.supporter.replace(/supporter$/,'paraphrase');
  rows.push({id:prediction,name:'Dự đoán paraphrase',value:f[prediction]??'',kind:'reference',guide:true,sample:samples[k]});
  if(r.tone)add(polarity(k),'Thái độ · Tự kiểm',f[polarity(k)]===r.tone,r.tone,r.toneHint);
  add(t.location,'Vị trí đoạn',f[t.location]===place,'Đoạn '+place,'Tìm đoạn có cả từ khóa chính và ý tương ứng với từ khóa phụ.');
  phrase(t.leader_evidence,'Đối chiếu từ khóa chính',r.main);
  phrase(t.supporter_evidence,'Đối chiếu từ khóa phụ',r.other);
  add(t.answer,'Đáp án',String(f[t.answer]||'').trim().toLowerCase()===word,word,r.hint);
  return rows
 }
 function card(k,history,index){
  const rows=assess(k,history[index].fields);
  const prior=history.slice(0,index).reverse();
  for(const row of rows){
   if(row.guide)continue;
   if(row.kind==='correct'||row.kind==='blank')continue;
   for(const at of prior){
    if(!String(at.fields[row.id]??'').trim())continue;
    const previous=assess(k,at.fields).find(x=>x.id===row.id);
    if(previous.kind==='correct')break;
    if(norm(previous.value)===norm(row.value))continue;
    row.reveal=true;
    break
   }
  }
  const answer=rows.find(x=>x.id.endsWith('.answer'));
  if(answer){
   if(answer.reveal)answer.explanation=rules[k].why;
   else if(answer.kind!=='correct'){
    const mask=new RegExp('\\b'+answers[k][0]+'\\b','gi');
    for(const row of rows)row.sample=row.sample.replace(mask,'______')
   }
  }
  return {k,rows,answer,errors:rows.filter(r=>!r.guide&&r.kind!=='correct')}
 }
 return {card,assess,keywords,checkPair,answers,norm,samples}
}
if(typeof module==='object')module.exports=sentenceRules;
else window.SentenceReview=sentenceRules(window.lesson);