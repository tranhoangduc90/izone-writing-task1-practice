import {z} from 'zod';
import {sha256, WebGradingError} from './web-grader.js';

export const table = 'reading_listening67.web_butterflies_progress';
export const keyWhere = 'owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4 AND pre_version=$5';
export const keys = (scope,pack) => [scope.ownerId,scope.courseId,scope.code,pack.contentVersion,pack.version];
const fail = (code,status=409,details) => { throw new WebGradingError(code,status,details); };
const index = n => z.number().int().min(0).max(n-1);
const label = z.enum(['TRUE','FALSE','NOT GIVEN','']).nullable();
const branch = z.enum(['','0','1','10','11','100','101','110','111']).nullable();
const line = z.string().regex(/^[A-D][1-3]$/);
const reference = z.object({section:z.enum(['','A','B','C','D']),evidence:z.array(line).max(3)}).strict();
const piece = z.object({
  paths:z.array(branch).max(6),a:z.array(z.union([label,line,z.enum(['Giờ chiếu','Thời lượng phim','Lý do đổi giờ'])])).max(6),
  ref:z.array(reference).length(3),done:z.boolean().optional(),
}).strict();
const preInput = z.object({
  stage:z.enum(['vocab','quick','models','practice','review']),
  question:index(4),example:index(3).optional(),
  cards:z.object({index:index(6),seen:z.array(index(6)).max(6)}).strict(),
  quick:z.object({index:index(6),selected:index(2).nullable(),correctCount:index(7).optional()}).strict(),
  selections:z.array(piece).length(4),samples:z.array(piece).length(3),
  completed:z.array(z.boolean()).length(4).optional(),
}).strict();
const viewInput = z.object({
  page:z.number().int().min(1).max(6),paths:z.array(branch).max(18),
  reading:index(10000001),questions:index(10000001),pane:z.enum(['reading','questions']),
  focus:z.string().max(90).optional(),
}).strict();
const mutation = z.object({
  revision:index(2147483647),requestId:z.uuid(),runNo:z.number().int().min(1),
  action:z.enum(['save','quick','example','mini','enter','view']),
  index:index(6).optional(),state:preInput.optional(),view:viewInput.optional(),
}).strict();
const count = values => values.filter(Boolean).length;
const complete = p => count(p.quiz)===6 && count(p.mini)===4;
export const emptyProgress = () => ({quiz:Array(6).fill(false),mini:Array(4).fill(false),examples:Array(3).fill(false)});
const tally = p => ({quiz:count(p.quiz),mini:count(p.mini),examples:count(p.examples),ready:complete(p)});
export function publicProgress(row,pack) {
  const p = row.progress;
  return {
    revision:row.revision, runNo:row.run_no, ...tally(p), entered:row.entered,
    state:p.state, passed:{quiz:p.quiz,mini:p.mini,examples:p.examples},
    explanations:{
      quiz:p.quiz.map((ok,i)=>ok?pack.quiz[i].reason:null),
      mini:p.mini.map((ok,i)=>ok?pack.mini[i].explanation:null),
      examples:p.examples.map((ok,i)=>ok?pack.examples[i].explanation:null),
    },
  };
}
export function publicPre(pack) {
  return {
    version:pack.version,cards:pack.cards,lines:pack.lines,stems:pack.stems,
    sampleParts:pack.sampleParts,sampleNeeds:pack.sampleNeeds,quiz:pack.quiz.map(item=>item.view),
    questions:pack.mini.map(item=>item.view),tutorial:pack.examples.map(item=>[item.text]),
  };
}

function evidenceHint(expected,selected) {
  const matches=expected.filter(id=>selected.includes(id)).length;
  if (!matches) return 'Hãy chọn lại câu dẫn chứng phù hợp với ý cần tìm.';
  if (matches===expected.length) return 'Em đã tìm đủ dẫn chứng. Hãy bỏ bớt câu không cần thiết.';
  if (matches===selected.length) return 'Giữ các câu đã chọn và tìm thêm dẫn chứng còn thiếu.';
  return 'Có câu đã khớp. Hãy thay câu không liên quan bằng dẫn chứng còn thiếu.';
}

function checkQuestion(pack,p,example,i) {
  const q=(example?pack.examples:pack.mini)[i];
  if (!q) fail('BUTTERFLIES_INDEX_INVALID',400);
  const record=(example?p.state.samples:p.state.selections)[i];
  if (!example) for (const [j,expected] of q.evidence.entries()) {
    const {section,evidence} = record.ref[j];
    if (evidence.length!==expected.length || new Set(evidence).size!==evidence.length ||
        !evidence.every(id=>id[0]===section && expected.includes(id))) {
      const extra=i===pack.anchor.index&&j===2?' Chọn hai câu cho biết lịch chiếu trước và sau tháng Chín để chỉ ra bài thực sự đã nói gì.':'';
      const label=record.a[j]===q.labels[j]?'Nhãn T/F/NG đã đúng. ':'';
      const hint=evidenceHint(expected,evidence.filter(id=>id[0]===section));
      const retry=label?'':' Kiểm tra lại nhãn T/F/NG của mảnh này.';
      return 'Mảnh '+(j+1)+' · '+label+hint+retry+' '+q.hint+extra;
    }
  }
  const labels=record.a.slice(0,3);
  if (labels.includes('FALSE') && labels.includes('NOT GIVEN')) return 'Có cả F và NG. Kiểm lại chức năng thông tin của từng mảnh.';
  for (let j=0;j<3;j++) if (labels[j]!==q.labels[j]) return 'Mảnh '+(j+1)+' · '+(example?pack.sampleNeeds[j]:'Dẫn chứng đã đúng. Hãy xem lại nhãn T/F/NG. '+q.view[4][j]);
  if (!example && i===pack.anchor.index) {
    const stopOk=record.a[4]===pack.anchor.stop;
    const missingOk=record.a[5]===pack.anchor.missing;
    const stopHint='Hãy xem từ khóa của câu '+(i+2)+' rồi tìm câu đầu tiên trong bài đọc bắt đầu nói về nội dung đó. Đó là chốt chặn của câu '+(i+1)+'.';
    const missingHint='Đọc lại “shorter than before”. Đề hỏi phim bắt đầu lúc mấy giờ hay phim kéo dài bao lâu?';
    if (!stopOk && !missingOk) return stopHint+' '+missingHint;
    if (!stopOk) return 'Em đã xác định đúng loại thông tin còn thiếu. '+stopHint;
    if (!missingOk) return 'Em đã chọn đúng chốt chặn. '+missingHint;
  }
  if (record.a[3]!==q.conclusion) return 'Hãy tổng hợp lại cả ba nhãn để kết luận.';
  (example?p.examples:p.mini)[i]=true;
  return '';
}

export function advance(pack,p,{action,index:i,state}) {
  if (!state) fail('BUTTERFLIES_STATE_REQUIRED',400);
  // A client snapshot never awards points and cannot replace a previously verified answer.
  for (const [name,marks] of [['samples',p.examples],['selections',p.mini]]) {
    state[name].forEach((piece,j)=>{
      if (marks[j]) state[name][j]=p.state[name][j];
      else piece.done=false;
    });
  }
  p.state=state;
  let problem='';
  if (action==='quick') {
    if (i!==state.quick.index || !pack.quiz[i]) fail('BUTTERFLIES_INDEX_INVALID',400);
    if (state.quick.selected===pack.quiz[i].key) p.quiz[i]=true;
    else problem='Thử lại. Đọc cụm in đậm rồi chọn lại.';
  } else if (action==='example'||action==='mini') {
    problem=checkQuestion(pack,p,action==='example',i);
  } else if (action==='enter'&&!complete(p)) fail('BUTTERFLIES_PRE_REQUIRED',423);
  if (p.quiz[state.quick.index]) state.quick.selected=pack.quiz[state.quick.index].key;
  state.quick.correctCount=count(p.quiz);
  state.completed=[...p.mini];
  state.samples.forEach((record,j)=>record.done=p.examples[j]);
  state.selections.forEach((record,j)=>record.done=p.mini[j]);
  return problem;
}

export async function mutateProgress(tx,scope,pack,raw,log) {
  const parsed=mutation.safeParse(raw);
  if (!parsed.success) fail('BUTTERFLIES_PROGRESS_INVALID',400);
  const input=parsed.data, view=input.action==='view', args=keys(scope,pack);
  const row=(await tx.query('SELECT * FROM '+table+' WHERE '+keyWhere+' FOR UPDATE',args)).rows[0];
  if (!row || row.run_no!==input.runNo) fail('LESSON_VERSION_CHANGED');
  if (view?!row.entered:!row.supported) fail('BUTTERFLIES_ACCESS_DENIED',403);
  const digest=sha256(JSON.stringify(input));
  const receipt=row.receipts.find(r=>r.id===input.requestId);
  const output=problem=>view?{revision:row.view_revision}:{...publicProgress(row,pack),problem};
  if (receipt) {
    if (receipt.hash!==digest) fail('MUTATION_ID_REUSED');
    if (receipt.revision!==(view?row.view_revision:row.revision)) fail('BUTTERFLIES_PROGRESS_CONFLICT');
    return output(receipt.problem);
  }
  if ((view?row.view_revision:row.revision)!==input.revision) fail('BUTTERFLIES_PROGRESS_CONFLICT');
  if (view&&!input.view) fail('BUTTERFLIES_VIEW_REQUIRED',400);
  let problem='';
  if (view) {
    row.view_revision++;
    row.reading_view=input.view;
  } else {
    problem=advance(pack,row.progress,input);
    if (input.action==='enter') row.entered=true;
    row.revision++;
  }
  const receipts=[{id:input.requestId,hash:digest,revision:input.revision+1,problem},...row.receipts.slice(0,15)];
  await tx.query('UPDATE '+table+' SET revision=$6,progress=$7::jsonb,entered=$8,view_revision=$9,reading_view=$10::jsonb,'+
    'receipts=$11::jsonb,pre_completed=CASE WHEN $12 THEN coalesce(pre_completed,now()) ELSE pre_completed END,'+
    'main_opened=CASE WHEN $8 THEN coalesce(main_opened,now()) ELSE main_opened END,saved_at=now() WHERE '+keyWhere,
    [...args,row.revision,JSON.stringify(row.progress),row.entered,row.view_revision,JSON.stringify(row.reading_view),JSON.stringify(receipts),complete(row.progress)]);
  if (!view && input.action!=='save') log({event:'butterflies_progress',action:input.action,
    question:input.index==null?undefined:input.index+1,ok:!problem,version:pack.version,...tally(row.progress)});
  return output(problem);
}

export function validateConclusions(content,answers) {
  for (const q of content.questions) {
    const values=q.chunks.map(m=>answers[m.labelTarget]?.trim().toUpperCase());
    const chosen=answers[q.targets.conclusion]?.trim().toUpperCase();
    if (!chosen || !values.every(Boolean)) continue;
    const f=values.includes('FALSE'), ng=values.includes('NOT GIVEN');
    if (f&&ng || chosen!==(f?'FALSE':ng?'NOT GIVEN':'TRUE'))
      fail('BUTTERFLIES_CONCLUSION_CONFLICT',422,{question:q.number,kind:f&&ng?'mixed':'conclusion'});
  }
}
