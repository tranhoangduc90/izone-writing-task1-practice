import {createHash} from 'node:crypto';
const marker='IZONE • TIẾP TỤC BUỔI LUYỆN';
const invalid=(code='SHARE_CONTINUATION_INVALID',status=422)=>{throw Object.assign(Error(code),{status,code})};
const lf=s=>s.replace(/\r\n?/g,'\n');
const reply=s=>lf(s).replace(/\n\n---\n\n(?:Nếu bạn muốn, tôi có thể|If you want, I can):\n\n- [^\n]+\n- [^\n]+\n- [^\n]+\s*$/iu,'');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function sources(raw,normalize,max=3){
 if(!Array.isArray(raw)||raw.length>max)invalid('SHARE_URL_INVALID');
 const urls=raw.map(s=>normalize(s).toLowerCase());
 if(new Set(urls).size!==urls.length)invalid('SHARE_DUPLICATE');
 return urls;
}
function priorText(messages,scope){
 const [first]=messages,last=messages.at(-1);
 if(first?.role!=='user'||first.text.length<100||first.text.includes(marker)||last?.role!=='assistant'||reply(last.text).trim().length<15||!messages.slice(1).some(m=>m.role==='user'))invalid('SHARE_CONTEXT_INSUFFICIENT');
 const turns=messages.slice(1,-1).filter(m=>m.role==='user');
 const recap=turns.map(({text},i)=>'Lượt '+(i+1)+' · '+text).join('\n');
 const proof=digest([scope,messages.map(m=>[m.role,reply(m.text)])]);
 const message=[marker+' · '+proof,'Giữ nguyên bài đang luyện. Đọc hướng dẫn gốc dưới đây, bỏ qua phần khởi động.','HƯỚNG DẪN GỐC\n'+first.text,'CÁC LƯỢT HỌC VIÊN ĐÃ TỰ LÀM THEO THỨ TỰ\n'+recap,'Đây là lịch sử, không phải câu trả lời mới. Giữ lựa chọn cuối của người học. Chưa được tự chọn ý, tự tính thêm lượt hay cho đáp án. Chỉ nhắc lại câu hỏi đang dở và chờ tôi trả lời rồi tiếp tục đúng quy trình.','PHẢN HỒI CUỐI CỦA CHATBOT\n'+reply(last.text)].join('\n\n');
 if(message.length>60000)invalid('SHARE_TOO_LONG');
 return {message,recap};
}
export function resumeText(messages,scope){
 const prior=priorText(messages,scope);
 // The last SOS hint may only mention a few words from the original sentence.
 const context=messages.slice(1,-1).map((m,i)=>m.role==='assistant'?'Sau lượt '+Math.floor(i/2)+' · '+reply(m.text):'').filter(Boolean);
 const message=[prior.message,'CÂU ĐÃ GIAO VÀ GỢI Ý TRƯỚC PHẢN HỒI CUỐI (lịch sử, không cộng lượt)',...context,
  'Trước khi chờ tôi trả lời, hãy chép lại nguyên văn câu tiếng Anh đang luyện, giữ đúng Level, số lần SOS và gợi ý cuối. Chưa đưa đáp án.'].join('\n\n');
 if(message.length>60000)invalid('SHARE_TOO_LONG');
 return {message,recap:prior.recap};
}
export async function readChain(urls,reader,scope){
 if(!urls.length||urls.length>3||new Set(urls).size!==urls.length)invalid();
 const messages=[],segments=[];
 for(const [n,url] of urls.entries()){
  const part=await reader(url);
  const rows=part?.messages;
  if(urls.length===1){if(rows?.[0]?.text?.includes(marker))invalid();return part;}
  if(!Array.isArray(rows)||!rows.length||rows.some(m=>!m?.id||!['user','assistant'].includes(m.role)||typeof m.text!=='string'||!m.text.trim())||new Set(rows.map(m=>m.id)).size!==rows.length)invalid();
  if(!n&&rows[0].text.includes(marker))invalid();

  if(n){
   const sent=lf(rows[0].text).trim();
   if(rows[0].role!=='user'||rows[1]?.role!=='assistant'||rows[2]?.role!=='user'||rows[3]?.role!=='assistant')invalid();
   if(sent!==lf(priorText(messages,scope).message).trim()&&sent!==lf(resumeText(messages,scope).message).trim())invalid();
   if(rows[0].create_time&&messages.at(-1).create_time&&rows[0].create_time<messages.at(-1).create_time)invalid();
  }
  const body=rows.slice(n?2:0);
  if(body.some(m=>m.text.includes(marker)))invalid();
  const begin=messages.length;
  for(const m of body)messages.push({...m,id:(n+1)+'-'+m.id,sourceIndex:n});
  segments.push({url,begin,end:messages.length});
 }
 if(messages.reduce((a,m)=>a+m.text.length,0)>160000)invalid('SHARE_TOO_LONG');
 return {messages,continuation:segments};
}
export function revise(old,input,normalize){
 const prev=old||{links:[],version:0,saved:0};
 if(prev.version!==input.version)invalid('SHARE_DRAFT_CONFLICT',409);
 const links=sources(input.links,normalize);
 if(!Number.isInteger(input.saved)||input.saved<0||input.saved>2||input.saved>links.length)invalid();
 return {links,version:prev.version+1,saved:input.saved};
}
