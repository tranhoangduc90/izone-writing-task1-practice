import { releasedDetails } from './green-roofs-details.mjs';
const needsRepair = status => status === 'partial' || status === 'incorrect';
// Approved Green roofs explanations. The returned codes always come from the grader.
function choiceNotes(scope, target, model) {
  if (scope.code !== '67-reading-green-roofs' || scope.version !== 'green-roofs-nen-2-cap-20261029-v1') return {};
  const reasons = /^l4\.mcq\.q1[01]\./.test(target) ? {
    C: 'Tòa nhà mới chịu tải tốt hơn, nên có thể giữ nhiều nước trên mái để tưới cây.',
    D: 'Mái chắc chịu được lớp đất sâu hơn, nhờ đó trồng được nhiều loại cây hơn.'
  } : {
    A: 'Mái nâu tạo điều kiện cho nhiều loài sinh sống, giúp tăng đa dạng sinh học.',
    D: 'Biến thể kết hợp mái xanh với pin mặt trời để tận dụng nguồn năng lượng tái tạo.'
  };
  const keys = String(model || '').split('(')[0].match(/\b[A-E]\b/g) || [];
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(reasons,k)).map(k=>[k,reasons[k]]));
}
const hints = {
  MEANING_MISSING: 'Bản nén chưa nêu được ý chính. Tìm đối tượng và điều tác giả nói về đối tượng đó.',
  MEANING_WRONG: 'Kiểm tra lại chủ thể, hành động và các từ phủ định để tránh đảo nghĩa.',
  MEANING_PARTIAL: 'Em đã nêu được một phần. Đối chiếu từng cụm để tìm ý còn thiếu.',
  RELATION_WRONG: 'Kiểm tra chiều liên kết giữa các ý, nhất là nguyên nhân và kết quả.',
  RELATION_MISSING: 'Hãy nối các ý để thể hiện mối quan hệ giữa chúng.',
  ECONOMY: 'Lược bỏ ví dụ và chi tiết lặp lại, giữ ý chính.'
};
// Questions refer to rubric positions, never to raw model output.
const promptsByLevel = {
 'GR-A1':['Tìm cụm chỉ xu hướng ở đầu đoạn','Xác định ai đang tham gia và vì sao','Đối chiếu lợi ích với vấn đề được nêu','Tìm điều cần khảo sát trước khi áp dụng cho từng nơi','Sự tham gia của các bên ảnh hưởng thế nào đến việc triển khai?'],
 'GR-A2':['Tìm xu hướng bao quát cả đoạn','Nhóm các loại lợi ích thay vì chỉ nêu một ví dụ','Xác định vai trò của các bên liên quan','Kiểm tra điều gì cần nghiên cứu trước khi áp dụng','Điều gì thúc đẩy đầu tư hoặc tạo điều kiện mở rộng?'],
 'GR-B1':['Tìm ví dụ cụ thể về sức khỏe','Kiểm tra phần nói về bề mặt thẳng đứng','Tìm giải pháp liên quan đến dòng nước','Xác định ai trong cộng đồng được hưởng lợi','Tác giả dùng ví dụ nào để giải thích tác động đến con người?'],
 'GR-B2':['Tìm phần nói về tường và mối liên hệ với mái','Kiểm tra vai trò của hệ thống thoát nước','Phân biệt tác động tinh thần với tác động khác','Tìm tác động liên quan đến thể chất','Đoạn văn nối khía cạnh kỹ thuật với sức khỏe như thế nào?'],
 'GR-C1':['Kiểm tra phạm vi địa lý của chính sách','So sánh hai loại công trình','Tìm đặc điểm kết cấu giải thích sự khác biệt','Kiểm tra ý về lượng nước có thể giữ lại','Độ sâu của đất ảnh hưởng thế nào đến các loại cây có thể trồng?'],
 'GR-C2':['Xác định phạm vi địa lý','So sánh điều kiện của hai loại công trình','Xem đặc điểm kết cấu nào tạo ra lợi thế','Nối điều kiện ban đầu với khả năng giữ nước','Điều kiện nào ảnh hưởng đến loại cây có thể trồng?'],
 'GR-D1':['Xác định mục tiêu dài hạn','Tìm các bên cần ủng hộ','Kiểm tra kỹ năng cần có để thực hiện','Trở ngại nào có thể xuất hiện khi thi công hoặc bảo trì?','Tác giả dùng lập luận gì để thu hút sự ủng hộ?'],
 'GR-D2':['Xác định mục tiêu chung','Nhóm các rào cản triển khai','Cần những nguồn hỗ trợ hay kỹ năng nào để vượt qua khó khăn khi triển khai?','Đối chiếu chi phí với giá trị kinh tế','Tác giả dùng bằng chứng gì để thuyết phục người ra quyết định?'],
 'GR-E1':['Tìm thay đổi về tiêu chuẩn','Kiểm tra chức năng của ví dụ liên quan đến nước','Xác định chức năng của thiết bị kết hợp với mái','Tìm tác động đến các loài sinh vật','Các ví dụ cho thấy đổi mới giúp thay đổi công dụng ra sao?'],
 'GR-E2':['Xác định triển vọng phát triển','Khái quát chức năng liên quan đến nước','Khái quát chức năng liên quan đến năng lượng','Tìm mục tiêu sinh thái của ví dụ cuối','Các tiến bộ có điểm chung nào về chức năng?'],
 'MH-C1':['Thiết bị tạo được bao nhiêu nước mỗi ngày hoặc phục vụ nhu cầu gì?','Tìm nguồn vận hành thiết bị','Theo dõi sự thay đổi của nước qua quá trình xử lý','Nước thay đổi thế nào khi đi qua các bộ phận của máy?','Nguồn vận hành ảnh hưởng thế nào đến nhu cầu sử dụng điện ngoài?'],
 'MH-C2':['Phân biệt đầu ra với nguồn nước ban đầu','Xác định nguồn năng lượng chính','Nối quy trình với lợi thế được mô tả','So sánh thiết bị với cách làm thông thường','Nguồn năng lượng giải thích lợi thế của thiết bị như thế nào?'],
 'MH-D1':['Tách dự báo khỏi thực trạng','Kiểm tra quy mô vấn đề','Tìm khoản chi ở giai đoạn xây dựng','Phân biệt chi phí vận hành và bảo trì với chi phí ban đầu','Vì sao khả năng chi trả lại quan trọng trong đoạn này?'],
 'MH-D2':['Tìm dự báo về nhu cầu nước','Xác định quy mô thiếu hụt','Xác định phương pháp đang được đánh giá','Khái quát trở ngại về chi phí','Điểm tương phản giữa nhu cầu và khả năng đáp ứng là gì?'],
 'MH-E1':['Tìm cách tiếp cận thiết bị được đề cập','Xác định nhóm người dùng trong ví dụ đầu','So nhóm người dùng tiếp theo với nhóm đầu','Tìm thị trường đặc thù ở cuối đoạn','Các nhóm này cho thấy điều gì về phạm vi sử dụng thiết bị?'],
 'MH-E2':['Tìm điểm đặc thù về nhu cầu','Xác định bối cảnh thị trường đầu tiên','So sánh với thị trường tiếp theo','Các nhóm khách hàng có hoàn cảnh sử dụng khác nhau thế nào?','Các ví dụ cùng minh họa cho nhận định nào về đối tượng sử dụng?'],
 'MH-F1':['Tìm bên tham gia thương lượng và vai trò của họ','Xem nơi bán ảnh hưởng thế nào đến giá','Tìm lợi ích xã hội mà tác giả nhấn mạnh','Tìm điều kiện để duy trì hoạt động','Tác giả ưu tiên mục tiêu nào khi phải lựa chọn?'],
 'MH-F2':['Xác định bối cảnh định giá','Kiểm tra mục tiêu nhân đạo của dự án','Xem lợi nhuận được đặt ở mức ưu tiên nào','Tìm điều kiện để duy trì hoạt động','Hai mục tiêu liên hệ thế nào để dự án tiếp tục hoạt động?'],
 'MH-G1':['Tìm bối cảnh hoạt động của công ty','Phân biệt nguồn lực đã có với dự định','Xác định phạm vi mở rộng dự kiến','Đối chiếu động từ chỉ mục tiêu với kết quả bán hàng đã đạt','Điều gì đã có và điều gì vẫn là dự định?'],
 'MH-G2':['Xác định phạm vi hoạt động được dự kiến','Kiểm tra trạng thái của nguồn vốn','Việc mở rộng đã diễn ra hay mới là dự định?','Xác định mốc thời gian của kế hoạch bán hàng','Nguồn lực hiện có liên hệ thế nào với triển vọng tiếp theo?']
};
// The order matches U1..U5 in r11-rubric. Only authored text reaches the learner.
const topics={
 'GR-A1':'xu hướng phủ xanh mái nhà|các bên đầu tư|lợi ích cho đô thị|điều kiện áp dụng tại từng nơi|vai trò phối hợp của các bên',
 'GR-A2':'mức độ phổ biến|các nhóm lợi ích|sự hỗ trợ cần thiết|nhu cầu nghiên cứu|điều kiện thúc đẩy đầu tư hoặc nhân rộng',
 'GR-B1':'ví dụ về sức khỏe|tường xanh|hệ thống thoát nước|lợi ích cho cộng đồng|tác động của không gian xanh đến sức khỏe',
 'GR-B2':'việc kết hợp tường xanh|giải pháp thoát nước|sức khỏe tinh thần|sức khỏe thể chất|mối liên hệ giữa giải pháp kỹ thuật và sức khỏe',
 'GR-C1':'chính sách ở Bắc Mỹ|lợi thế của công trình mới|khả năng chịu lực của mái|khả năng trữ nước|ảnh hưởng của kết cấu mái tới việc trồng cây',
 'GR-C2':'bối cảnh Bắc Mỹ|điểm khác biệt của công trình mới|khả năng chịu lực|mối liên hệ giữa tải trọng và lượng nước|mối liên hệ giữa kết cấu mái và loại cây',
 'GR-D1':'mục tiêu phổ biến mái xanh|sự ủng hộ của các bên|kỹ năng cần có|khó khăn khi triển khai hoặc bảo trì|cách thuyết phục nhà đầu tư',
 'GR-D2':'mục tiêu chung|rào cản triển khai|năng lực hoặc sự hỗ trợ cần thiết|giá trị kinh tế|vai trò của bằng chứng kinh tế đối với quyết định đầu tư',
 'GR-E1':'tiêu chuẩn cho mái xanh|chức năng giữ nước|việc kết hợp pin mặt trời|đa dạng sinh học|tác động của đổi mới đến công dụng của mái',
 'GR-E2':'triển vọng phát triển|chức năng quản lý nước|chức năng năng lượng|mục tiêu sinh thái|mối liên hệ giữa tiến bộ kỹ thuật và công dụng mới',
 'MH-C1':'lượng nước tạo ra hoặc nhu cầu sinh hoạt|nguồn năng lượng mặt trời|việc tạo nước sạch|cách thiết bị xử lý nước|mối liên hệ giữa nguồn năng lượng và nhu cầu điện ngoài',
 'MH-C2':'đầu ra nước sạch|nguồn năng lượng|quy trình tạo nước sạch|điểm khác với phương pháp thông thường|lợi thế về nguồn điện của thiết bị',
 'MH-D1':'dự báo tương lai|quy mô thiếu nước|chi phí xây dựng|chi phí vận hành hoặc bảo trì|khả năng chi trả cho việc khử mặn',
 'MH-D2':'dự báo thiếu nước|quy mô vấn đề|phương pháp khử mặn truyền thống|chi phí của phương pháp cũ|sự chênh lệch giữa nhu cầu và khả năng chi trả',
 'MH-E1':'cách người dùng tiếp cận máy|người dùng ở nước đang phát triển|người dùng ở nước phát triển|thị trường đặc thù|phạm vi khách hàng của thiết bị',
 'MH-E2':'nhu cầu đặc thù|thị trường đang phát triển|thị trường phát triển|các nhóm người sử dụng|điều các ví dụ cho thấy về phạm vi sử dụng',
 'MH-F1':'bên thương lượng giá|giá theo địa điểm|lợi ích xã hội|điều kiện tài chính để duy trì hoạt động|thứ tự ưu tiên giữa sứ mệnh và lợi nhuận',
 'MH-F2':'bối cảnh định giá|mục tiêu nhân đạo|vai trò của lợi nhuận|điều kiện duy trì hoạt động|mối liên hệ giữa tài chính và sứ mệnh xã hội',
 'MH-G1':'bối cảnh hoạt động|nguồn vốn đã huy động|phạm vi mở rộng|mục tiêu bán hàng|sự khác nhau giữa hiện trạng và kế hoạch',
 'MH-G2':'phạm vi hoạt động dự kiến|tình trạng nguồn vốn|kế hoạch mở rộng|thời điểm của mục tiêu bán hàng|mối liên hệ giữa nguồn vốn và triển vọng kinh doanh'
};
// Anchors point into the paragraph, not into the sample solution.
const anchors={
 'GR-A':['Rooftops covered','More and more','Among the benefits','But the involvement'],
 'GR-B':['Ongoing research','Research also indicates','There is also evidence','Doctors are','And research'],
 'GR-C':['In North America','These countries','Being able','And it’s much easier','Having a stronger roof'],
 'GR-D':['For green roofs','Those responsible','Other considerations','To convince investors'],
 'GR-E':['As the expertise','Improvements in','For example','There are also combinations','If the trend'],
 'MH-C':['The Desolenator can produce','Its main selling point','Water enters','When the steam cools'],
 'MH-D':['A recent analysis','Janssen says','Many countries','They don’t have'],
 'MH-E':['The device is aimed','The first commercial','The market for','People in India','In the developed world'],
 'MH-F':['Prices will vary','In the developing world','We are a venture','We do realise'],
 'MH-G':['The company itself','It has raised','Within two years','They are expected']
};
const locations={
 'GR-A1':'01233','GR-A2':'02331','GR-B1':'30123','GR-B2':'01340','GR-C1':'01324','GR-C2':'01334',
 'GR-D1':'00123','GR-D2':'02033','GR-E1':'02331','GR-E2':'42331',
 'MH-C1':'01321','MH-C2':'31211','MH-D1':'10232','MH-D2':'10232','MH-E1':'20440','MH-E2':'42400',
 'MH-F1':'10232','MH-F2':'02233','MH-G1':'01322','MH-G2':'31322'
};
const naturalList=xs=>xs.length<2?xs[0]:xs.slice(0,-1).join(', ')+' và '+xs.at(-1);
function criterionCoach(target,item,cell) {
 if(cell?.phase!=='final'||cell.result?.status!==item.status||!['correct','partial','incorrect'].includes(item.status))return;
 const gr=/^l4\.paragraph\.([a-e])\.level_([12])$/.exec(target);
 const mh=/^L3\.L([12])\.([C-G])$/.exec(target);
 if(!gr&&!mh)return;
 const votes=Array.isArray(cell.votes)?cell.votes:[];
 const v=cell.review?.vote??votes.at(-1);
 if(!cell.review&&(!v?.signature||votes.filter(x=>x.signature===v.signature).length<2))return;
 if(v?.result?.status!==item.status||!Array.isArray(v.units)||v.units.length!==5||
   !v.units.every(x=>['present','absent','contradicted','uncertain'].includes(x)))return;
 const letter=gr?gr[1].toUpperCase():mh[2],level=gr?gr[2]:mh[1];
 const group=(gr?'GR-':'MH-')+letter,key=group+level;
 const labels=topics[key].split('|'),ideas=v.units;
 const pick=kind=>ideas.flatMap((u,i)=>u===kind?[i]:[]);
 const good=pick('present'),bad=pick('contradicted'),missing=pick('absent');
 const info={};
 if(good.length){
   const kept=good.length<=4?good:[good[0],good[1],good.at(-1)];
   info.good=(bad.length?'Em đã nhắc đến ':'Em đã nêu đúng ')+naturalList(kept.map(i=>labels[i]))+'.';
 }
 if(item.status==='correct'&&(!info.good||!bad.length))return info.good?info:undefined;
 const order=[4,2,3,1,0];
 const focus=[...bad.sort((a,b)=>order.indexOf(a)-order.indexOf(b)),...missing.sort((a,b)=>order.indexOf(a)-order.indexOf(b))].slice(0,2);
 if(!focus.length)return;
 const phrases=arr=>focus.filter(x=>arr.includes(x)).map(i=>labels[i]).join(' cũng như ');
 const wrong=phrases(bad),gap=phrases(missing);
 info.issue=[wrong&&'Ý em viết về '+wrong+' trái với đoạn gốc.',gap&&'Em còn thiếu ý về '+gap+'.'].filter(Boolean).join(' ');
 const extra={'GR-B2':[1,2],'MH-G1':[1,2],'MH-G2':[1,2],'MH-C2':[1,2]};
 const indices=focus.flatMap(i=>i===4&&extra[key]?extra[key]:[Number(locations[key][i])]);
 const refs=[...new Set(indices.map(i=>'“'+anchors[group][i]+'”'))];
 info.read='Đoạn '+letter+', tìm '+naturalList(refs)+'.';
 if(!good.length&&!wrong&&missing.length===5)info.issue='Câu của em chưa nêu trọng tâm của đoạn. Trước hết, hãy tìm ý về '+labels[4]+'.';
 info.ask=focus.map(i=>{const q=promptsByLevel[key][i];return q.endsWith('?')?q:q+'.'}).join(' ');
 if(!info.ask.includes('?'))info.ask+=' Em sẽ điều chỉnh ý nào trong bản nén?';
 if(item.status==='correct') {
   info.good+=' Em đã đạt yêu cầu của cấp này. Tuy nhiên, '+info.issue.charAt(0).toLowerCase()+info.issue.slice(1)+' '+info.read+' '+info.ask;
   return {good:info.good};
 }
 if(level==='2') info.ask+=' Gộp các ý thành một nhận định ngắn.';
 return info;
}

// A resubmission can inherit a verdict but have no new vote. Recover only
// matching evidence in this learner's earlier submissions, never a later result.
async function previousCells(store,scope,attempt,cells,items) {
 const keys=items.filter(([k,f])=>!cells[k]&&/^(L3\.L[12]\.|l4\.paragraph\.)/.test(k)&&['partial','incorrect','correct'].includes(f.status));
 if(!keys.length||!attempt.graderHash||!store.learnerHistory||!store.feedbackCells)return cells;
 const history=await store.learnerHistory(scope);
 const idx=history.findIndex(r=>r.attemptId===attempt.attemptId);
 if(idx<0)return cells;
 const clean=x=>String(x??'').normalize('NFC').trim().replace(/\s+/gu,' ');
 const out={...cells};
 for(const row of history.slice(idx+1).filter(a=>a.runNo===attempt.runNo&&a.status==='done').slice(0,8)){
   const old=await store.attempt(scope,row.attemptId);
   if(old.graderHash!==attempt.graderHash||old.result?.pins?.workflowVersion!=='r11.2')continue;
   const same=keys.filter(([k,f])=>!out[k]&&old.result.feedback?.[k]?.status===f.status&&
     clean(old.snapshot?.answers?.[k])&&clean(old.snapshot.answers[k])===clean(attempt.snapshot?.answers?.[k]));
   if(!same.length)continue;
   const source=await store.feedbackCells(scope,row.attemptId);
   for(const [k] of same)if(source?.[k]?.phase==='final')out[k]=source[k];
   if(keys.every(([k])=>out[k]))break;
 }
 return out;
}

// Only static learner prompts may cross the first-attempt boundary.
function rubricPrompt(target, reason) {
 const gr=/^l4\.paragraph\.([a-e])\.level_([12])$/.exec(target);
 const mh=/^L3\.L([12])\.([C-G])$/.exec(target);
 if(!gr&&!mh)return;
 const letter=gr?gr[1].toUpperCase():mh[2],level=gr?gr[2]:mh[1];
 const question=promptsByLevel[(gr?'GR-':'MH-')+letter+level][4];
 const prompts=new Map([
 ['Em kiểm tra thêm bối cảnh hoặc thông tin bổ trợ của đoạn.','Tìm cụm từ giới hạn bối cảnh. Bỏ nó đi có làm thay đổi phạm vi ý không?'],
 ['Em đọc lại phần giới thiệu để xác định đối tượng và ý chính.','Gạch chân chủ thể và hành động chính. Câu nén đã giữ được cả hai chưa?'],
 ['Em đối chiếu phần triển khai ở giữa đoạn để tìm ý còn thiếu.','So phần giữa đoạn với bản nén. Ý nào giải thích cho nhận định chính còn thiếu?'],
 ['Em xem lại chi tiết dẫn đến kết luận của đoạn.','Tìm căn cứ dẫn tới kết luận. Em đã nêu căn cứ hay chỉ nêu kết quả?'],
 ['Em kiểm tra cách nối các ý và chiều lập luận của tác giả.',question],
 ['Em hãy kiểm tra lại chiều của lập luận chính trong đoạn.','Kiểm tra xem em có đảo chiều lập luận hoặc bỏ từ phủ định không. '+question]
 ]);
 const hint=prompts.get(reason);
 if(hint)return 'Đoạn '+letter+' · '+(level==='1'?'So từng ý với câu gốc. ':'Nối các ý cấp 1 thành một nhận định chung. ')+hint;
}
function guidance(target, item, code) {
  if (item.status === 'correct') return 'Mục này đã đạt.';
  if (item.status === 'blank') return 'Hãy hoàn thành mục này.';
  if (/^L3\.H\./.test(target)) return 'Đối chiếu tiêu đề với ý bao quát toàn đoạn. Kiểm tra xem em có chọn theo một chi tiết riêng lẻ không.';
  if (Object.hasOwn(hints, code)) {
    // Only reuse an identified relationship, never free text containing a possible solution.
    const source = [item.reason, item.nextStep].filter(Boolean).join(' ').toLowerCase();
    if (code.startsWith('RELATION_')) {
      if (/nguyên nhân|kết quả|nhân quả|hệ quả/.test(source)) return 'Đánh dấu đâu là nguyên nhân và đâu là kết quả. Kiểm tra chiều nối hai ý trong bản nén.';
      if (/đối lập|tương phản/.test(source)) return 'Tìm hai ý tương phản trong đoạn và diễn đạt rõ sự đối lập giữa chúng.';
      if (/trình tự|trước sau/.test(source)) return 'Đối chiếu thứ tự các sự việc trong bản nén với trình tự trong bài đọc.';
    }
    if (code.startsWith('MEANING_') && /phủ định/.test(source)) return 'Đọc lại các từ phủ định trong đoạn. Kiểm tra xem bản nén có đảo nghĩa của câu gốc không.';
    return hints[code];
  }
  const safe=rubricPrompt(target,item.reason);
  if(safe)return safe;
  return /level_1$|\.L1\./.test(target)
    ? 'So từng cụm với câu gốc. Kiểm tra xem em đã giữ đủ chủ thể và hành động chính chưa.'
    : 'Đọc lại các ý cấp 1 và kiểm tra xem câu nén đã thể hiện được mạch liên kết của cả đoạn chưa.';
}
export function readingStudentView(store, headings) {
  const isChoice = target => !headings && /^l4\.mcq\./.test(target);
  function cutover(scope) {
    try {
      const value = JSON.parse(process.env.READING67_V2_SINCE || '{}')[scope.code]?.[scope.courseId];
      return typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*Z$/.test(value) ? Date.parse(value) || 0 : 0;
    } catch { return 0; }
  }
  return {
    cutover,
    async submit(scope, input) {
      const { attemptId, status, unchanged } = await store.submit(scope, input);
      return { attemptId, status, ...(unchanged ? {unchanged:true} : {}) };
    },
    async history(scope) {
      if (store.learnerHistory) return store.learnerHistory(scope);
      return store.history(scope);
    },
    async attempt(scope, id) {
      const attempt = await store.attempt(scope, id);
      const { attemptId, status, createdAt, finishedAt, errorCode, runNo, completeness, snapshot, result } = attempt;
      const view = { attemptId, status, createdAt, finishedAt, errorCode, runNo, completeness, snapshot, result: null,
        jobId: attempt.jobId, progress: attempt.progress, contentVersion: attempt.contentVersion, fromCache: attempt.fromCache,
        draftRevision: attempt.draftRevision, validationProgress: attempt.validationProgress, recovery: attempt.recovery };
      const partial=status!=='done' && await store.readPartial?.(scope,id);
      if(!partial && (status !== 'done'||!result))return view;
      if(partial){
        const checked=Object.keys(partial.confirmed).length,total=partial.ids.length;
        view.partial={checked,total,pending:total-checked,review:status==='needs_review'?total-checked:0,canSubmit:false,final:false};
      }
      const legacy = !partial && result?.pins?.workflowVersion!=='r11.2' && new Date(createdAt).getTime() < cutover(scope);
      const timeline = legacy || store.previousStatuses ? [] : (await store.history(scope)).toReversed();
      const index = timeline.findIndex(row => row.attemptId === id);
      const earlier = index > 0 ? timeline.slice(0, index).reverse()
        .filter(row => row.status === 'done' && row.runNo === runNo) : [];
      const items = Object.entries(partial?.confirmed || result.feedback || {});
      const paired=!legacy && (partial || result?.pins?.workflowVersion==='r11.2') &&
        ['67-reading-green-roofs','67-reading-the-desolenator'].includes(scope.code);
      const currentCells=partial?.cells??(paired?await store.feedbackCells?.(scope,id):null);
      const cells=paired&&currentCells?await previousCells(store,scope,attempt,currentCells,items):{};
      const needed = new Set(items.filter(([target, item]) => !isChoice(target) && needsRepair(item.status)).map(([id]) => id));
      const previous = !legacy && store.previousStatuses ? await store.previousStatuses(scope, id) : new Map();
      for (const row of earlier) {
        if (!needed.size) break;
        const feedback = (await store.attempt(scope, row.attemptId)).result?.feedback;
        for (const target of needed) {
          const oldStatus = feedback?.[target]?.status;
          if (!oldStatus || oldStatus === 'blank') continue;
          previous.set(target, oldStatus);
          needed.delete(target);
        }
      }
      let unlocked={};
      if(partial && store.learnerHistory){
        const prior=(await store.learnerHistory(scope)).find(x=>x.runNo===runNo&&x.status==='done'&&x.draftRevision<attempt.draftRevision);
        if(prior){
          const old=await store.attempt(scope,prior.attemptId);
          const rights=await store.previousStatuses(scope,prior.attemptId);
          for(const [key,f] of Object.entries(old.result?.feedback||{})){
            if(f.modelAnswer && ((old.result?.pins?.workflowVersion!=='r11.2'&&new Date(old.createdAt).getTime()<cutover(scope)) || (needsRepair(f.status)&&needsRepair(rights.get(key)))))unlocked[key]=f.modelAnswer;
          }
        }
      }
      const feedback = Object.fromEntries(items.map(([target, item]) => {
        const reveal = legacy || isChoice(target) || (!partial && needsRepair(item.status) && needsRepair(previous.get(target)));
        const code = item.raw?.error_code ?? item.errorCode;
        const coaching = paired && criterionCoach(target,item,cells[target]);
        const fallback = paired && needsRepair(item.status) && rubricPrompt(target,item.reason);
        const reason = coaching ? [coaching.good,coaching.issue,coaching.read,coaching.ask].filter(Boolean).join(' ') :
          (fallback || (reveal && item.reason ? item.reason : guidance(target, item, code)));
        return [target, { status: item.status, reason, ...(coaching ? {coaching} : {}), ...(Object.hasOwn(hints, code) ? { errorCode: code } : {}),
          ...(isChoice(target) && item.modelAnswer ? { optionReasons: choiceNotes(scope,target,item.modelAnswer) } : {}),
          ...(reveal && item.nextStep ? {nextStep: item.nextStep} : {}),
          ...(reveal && item.modelAnswer ? { modelAnswer: item.modelAnswer } : {}) }];
      }));
      if(partial){
        for(const target of partial.ids)if(!feedback[target]){
          feedback[target]={status:status==='needs_review'?'needs_review':'processing',reason:'Bài đã lưu. Em có thể sửa các mục đã chấm trong bản nháp.'};
        }
        for(const [key,value] of Object.entries(unlocked))if(feedback[key]&&!isChoice(key))feedback[key].modelAnswer=value;
        return {...view,result:{feedback}};
      }
      const finalView = { ...view, result: { feedback, gradingSource: result.gradingSource?.type,
        gradingReceipt: result.gradingSource?.type === 'real-grader-live' ? result.gradingSource : undefined } };
      return headings ? finalView : releasedDetails(scope, id, finalView);
    }
  };
}

export function readingPilotAllowed(code, courseId, config) {
  if (!['67-reading-the-desolenator', '67-reading-green-roofs'].includes(code)) return false;
  try {
    const classes = JSON.parse(config || '{}')[code];
    return typeof courseId === 'string' && Array.isArray(classes) && classes.includes(courseId);
  } catch {
    return false;
  }
}
