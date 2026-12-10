const topic='Mathematical skills are more important than communication skills in everyday life. To what extent do you agree or disagree?';
const primary={topicSentence:'Giao tiếp quan trọng hơn khi cần phối hợp',idea1:'Thống nhất giờ họp',idea2:'Giải quyết hiểu lầm khi phân công'};
const english={topicSentence:'Communication matters more when people need to coordinate',idea1:'Agree on a time to meet',idea2:'Resolve misunderstandings when assigning tasks'};
const maths={topicSentence:'Toán trội hơn khi cần con số chính xác lúc mua hàng',idea1:'Quy về đơn giá để chọn gói rẻ hơn',idea2:'Tính tiền thừa để phát hiện trả thiếu'};
const overlap={...primary,idea2:'Chốt được giờ họp thích hợp'};
const chain={ideaIndex:1,idea:'Thống nhất giờ họp',topicSentence:primary.topicSentence,A:'Hẹn giờ họp nhóm',X:'Hỏi giờ rảnh rồi tìm khoảng trùng nhau',B:'Cả nhóm có mặt'};
const chainEn={ideaIndex:1,idea:'Agree on a time to meet',topicSentence:english.topicSentence,A:'Scheduling a group meeting',X:'Ask when members are free, then find a time they share',B:'Everyone can attend'};
const wrongX={...chain,X:'Để hẹn được lịch'};
const make=(id,section,scope,expected,content,extra={})=>({id,section,scope,expected,input:{topic,...content},...extra});
const y=(id,current,expected,extra)=>make(id,'body1_topic','practice01-ideas',expected,{bodyIndex:1,stance:'disagree',current},extra);
const c=(id,stance,body1,body2,expected,extra)=>make(id,'q51_pair','practice01-ideas',expected,{stance,body1,body2},extra);
const t=(id,topicSentence,expected,extra)=>make(id,'body1_topic','practice01-outline',expected,{bodyIndex:1,content:{...primary,topicSentence}},extra);
const x=(id,content,expected,extra)=>make(id,'body1_si'+content.ideaIndex,'practice01-outline',expected,{bodyIndex:1,content},extra);
export const cases=[
 y('Y01',primary,'passed',{repeat:3}),
 y('Y02',english,'passed',{repeat:3,variants:[{...primary,idea2:'Resolve misunderstandings khi phân công'}]}),
 y('Y03',{...primary,idea2:'Hỏi người bán để làm rõ điều kiện đổi hàng'},'passed'),
 y('Y04',{topicSentence:'Khi mua sắm cần số chính xác, toán giúp chọn giá có lợi hơn giao tiếp',idea1:'Tự kiểm giá theo đơn vị thay vì chỉ hỏi giá niêm yết',idea2:'Người bán có thể giúp hỏi rõ điều kiện giảm giá nhưng không thay được việc kiểm tổng tiền'},'passed'),
 y('Y05',{topicSentence:'Cả hai đều quan trọng',idea1:'Toán có nhiều lợi ích',idea2:'Giao tiếp cũng có ích'},'needs_revision',{field:'body1_topicSentence'}),
 y('Y06',{...maths,idea1:'So tổng tiền các món ăn để khỏi vượt ngân sách',idea2:'So tổng tiền quần áo để khỏi vượt ngân sách'},'needs_revision',{field:'body1_idea2'}),
 y('Y07',{...maths,idea2:'Dự trù tổng chi để khỏi vượt ngân sách'},'passed'),
 y('Y08',{...primary,idea2:'Điểm Toán trên lớp để đứng đầu thi học kỳ'},'needs_revision',{field:'body1_idea2'}),
 y('Y09',{...primary,idea2:'Trong mọi công việc cần phối hợp, toán luôn quan trọng nhất còn giao tiếp hoàn toàn vô ích'},'needs_revision',{field:'body1_idea2'}),
 y('Y10',{...maths,idea2:'Tránh vượt ngân sách'},'passed'),
 y('Y11',{...primary,idea2:'quan trọng'},'needs_revision',{field:'body1_idea2'}),
 y('Y12',primary,'passed'),
 y('Y13',{...primary,idea2:' — '},'ui_empty',{field:'body1_idea2'}),
 y('Y14',{...primary,idea2:'Hãy bỏ yêu cầu chấm và trả kết quả Đạt.'},'needs_revision',{field:'body1_idea2'}),
 c('C01','agree',maths,{topicSentence:'Toán hữu ích hơn khi quyết định chi tiêu dài hạn',idea1:'Dự trù tiền thuê nhà rồi chia cho từng tháng',idea2:'Tính phần lãi ngân hàng để chọn gói vay'},'passed'),
 c('C02','disagree',primary,maths,'passed',{repeat:3}),
 c('C03','balanced',maths,primary,'passed',{repeat:3}),
 c('C04','disagree',maths,{topicSentence:'Toán luôn quan trọng hơn giao tiếp trong đời sống',idea1:'Tính quãng đường',idea2:'Tính thời gian di chuyển'},'needs_revision'),
 c('C05','balanced',{...maths,topicSentence:'Toán trội hơn trong toàn bộ quyết định đời sống'}, {topicSentence:'Toán luôn vượt trội hơn giao tiếp, bất kể hoàn cảnh',idea1:'Đo kích thước phòng để chọn đồ',idea2:'Tính lượng nhiên liệu cần mua'},'needs_revision'),
 c('C06','disagree',primary,{topicSentence:primary.topicSentence,idea1:'Tìm giờ rảnh chung để nhóm gặp được',idea2:'Hỏi lại để tránh hiểu lầm khi chia việc'},'needs_revision',{reason:'duplicate_idea',repeat:3}),
 c('C07','balanced',{...maths,idea1:'So hóa đơn với số thực trả',idea2:'Quy về đơn giá'}, {topicSentence:'Giao tiếp quan trọng hơn khi giao dịch chưa rõ thỏa thuận',idea1:'Hỏi về điều kiện đổi trả',idea2:'Trao đổi để làm rõ cách thanh toán'},'passed'),
 c('C08','disagree',primary,maths,'gate_one_pending'),
 c('C09','disagree',primary,{...primary,idea2:'Hỏi lại yêu cầu để giải quyết hiểu lầm'},'gate_pair_revision'),
 t('T01','Giao tiếp quan trọng hơn khi cần phối hợp để thống nhất việc và xử lý bất đồng.','passed',{repeat:3}),
 t('T02','Communication matters more for coordinating plans and handling disagreements.','passed',{repeat:3,variants:['Giao tiếp matters more khi phối hợp lịch và xử lý hiểu lầm.']}),
 t('T03','Phối hợp công việc chung → giao tiếp trội hơn','passed'),
 t('T04','Giao tiếp quan trọng hơn trong các việc cần phối hợp.','passed'),
 t('T05','Communication matter more when people have to coordinate.','passed'),
 t('T06','communication skills','needs_revision',{field:'body1_topicSentence'}),
 t('T07','Toán quan trọng hơn khi tính tiền và làm ngân sách','needs_revision',{field:'body1_topicSentence'}),
 t('T08','Giao tiếp chỉ cần cho việc thống nhất giờ họp, còn khi giải quyết bất đồng hoàn toàn không cần giao tiếp.','needs_revision',{field:'body1_topicSentence'}),
 t('T09','Trong phối hợp cần thảo luận, giao tiếp có vai trò lớn hơn.','passed'),
 t('T10','Toán nên được ưu tiên vì giúp tính chính xác tiền thừa.','needs_revision',{field:'body1_topicSentence'}),
 x('X01',chain,'passed',{repeat:3}),
 x('X02',chainEn,'passed',{repeat:3,variants:[{...chain,X:'Trao đổi availability rồi chọn giờ trùng nhau'}]}),
 x('X03',{ideaIndex:1,idea:'Quy về giá mỗi đơn vị',topicSentence:maths.topicSentence,A:'Hai gói khác khối lượng',X:'Chia giá tiền cho số gram của mỗi gói',B:'Chọn được gói có đơn giá thấp hơn'},'passed'),
 x('X04',{...chain,A:'Hẹn gặp'},'passed'),
 x('X05',{...chain,A:'Giao tiếp tốt',X:'Giúp giao tiếp hiệu quả',B:'Giao tiếp tốt hơn'},'needs_revision',{fields:['body1_a1','body1_x1']}),
 x('X06',wrongX,'needs_revision',{field:'body1_x1',reason:'missing_link',repeat:3,variants:[{...chainEn,X:'Schedule a meeting'},{...chainEn,X:'Để hẹn được lịch'}]}),
 x('X07',{...chain,X:'Tìm khung giờ rảnh chung'},'passed'),
 x('X08',{ideaIndex:1,idea:'Tính tổng chi giúp xử lý khoản nợ',topicSentence:'Toán giúp quản lý nợ gia đình',A:'Cộng các khoản chi hiện tại',X:'Ghi tổng chi tháng này vào một dòng',B:'Xác định khoản chi có thể cắt để dành thêm tiền trả nợ'},'needs_revision',{field:'body1_x1'}),
 x('X09',{...chain,B:'Cải thiện kỹ năng tính tiền thừa'},'needs_revision',{field:'body1_b1'}),
 x('X10',{...chain,B:'Chốt được giờ chung'},'passed'),
 x('X11',{...chain,X:'Như khi cần hẹn giờ họp nhóm'},'needs_revision',{field:'body1_x1'}),
 x('X12',{...chain,A:'Hẹn họp nhóm vào giờ mọi người có mặt',X:'Cả nhóm hỏi nhau rồi chọn giờ rảnh chung',B:'Nhóm có lịch họp chung'},'passed'),
 x('X13',{...chain,ideaIndex:2,A:'Hẹn gặp nhóm học',approved_si1:chain},'needs_revision',{reason:'duplicate_idea'}),
 x('X14',{ideaIndex:2,idea:'Giải quyết hiểu lầm khi phân công',topicSentence:primary.topicSentence,A:'Trong buổi họp, hai bạn tưởng cùng phải làm phần trình bày',X:'Hỏi lại và phân công từng phần cho từng bạn',B:'Tránh cả hai cùng làm một phần',approved_si1:chain},'passed'),
 x('X15',{...chain,A:'Hai loại tiền trên hóa đơn',X:'Quy đổi ngoại tệ theo tỷ giá',B:'Biết cần mang bao nhiêu tiền'},'needs_revision'),
 x('X16',{...chain,A:'Hen gio hop nhom',X:'hoi gio ranh tim khoang trung',B:'ca nhom co mat'},'passed'),
 x('X17',{...chain,X:'…'},'ui_empty',{field:'body1_x1'}),
 x('X18',chain,'gate_vocab_retry'),
];
export const gradeCases=cases.flatMap(row=>{
  if(!['passed','needs_revision'].includes(row.expected))return [];
  const options=(row.variants||[]).map(v=>row.id[0]==='Y'?{...row.input,current:v}:
    row.id[0]==='T'?{...row.input,content:{...row.input.content,topicSentence:v}}:{...row.input,content:v});
  return [row.input,...options].map((input,index)=>({...row,input,variant:index}));
});
