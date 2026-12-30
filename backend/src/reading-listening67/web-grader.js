import {sendOnce} from './web-dispatch-budget.mjs';
import {readAuditObject} from './web-audit-json.mjs';
/**
 * Nhận bản workflow Read 67 đã ghim và 20 câu trả lời có ID; chạy nguyên Code
 * node của bộ chấm. Chỉ thay adapter nguồn và nơi lưu kết quả, không gọi writer Docs.
 * Prompt/key ở máy chủ. Sai hash/model/schema hoặc thiếu target thì dừng, không trả đúng giả.
 */
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import {SOURCE_VALIDATION_VERSION, VALIDATION_VERSION} from './web-validation.js';
import {createReading67ValidationRunner} from './web-validation-runner.js';
import {indexSourceEvidence, sourceEvidencePositions, SOURCE_REFERENCE_RULE} from './source-evidence.js';

export const READING67_WEB_CODE = '67-reading-materials-beyond-concrete-matching-information-nen-cap-1';
export const sha256 = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export const reading67AnswerFingerprint=parsed=>sha256(canonical(parsed.targets.map(t=>({target_id:t.target_id,source_text:t.source_text,source_text_original:t.source_text_original,observed_state:t.observed_state}))));
export const reading67RawAnswerFingerprint=answers=>sha256(canonical(answers));
const clone = value => JSON.parse(JSON.stringify(value));
const PREPARE_NODES = ['Kiểm tra parser registry', 'Đánh giá mức hoàn thành', 'Chấm deterministic exact', 'Chấm deterministic proposition-targets', 'Chuẩn bị semantic oracle'];
const RESULT_NODES = ['Lấy output AI chính', 'Đọc JSON AI chính', 'Quyết định verdict từ unit audit', 'Merge và kiểm tra fail-closed'];

export class WebGradingError extends Error {
  constructor(code, status=422, details={}) { super(code); this.code=code;this.status=status;this.details=details; }
}

export async function loadReading67WebGrader({snapshotPath, expectedSha256, provider, fetchImpl=fetch,validation=false,referenceJobs=process.env.READING67_REFERENCE_JOBS!=='0'}) {
  const bytes=await readFile(snapshotPath);
  if(!expectedSha256||sha256(bytes.toString('utf8'))!==expectedSha256)throw new WebGradingError('GRADER_PIN_MISMATCH',503);
  const workflow=JSON.parse(bytes);
  if(workflow.id!=='l7KBHRE53ES4Rx2j')throw new WebGradingError('GRADER_ID_MISMATCH',503);
  const codes=new Map(workflow.nodes.filter(n=>n.parameters?.jsCode).map(n=>[n.name,n.parameters.jsCode]));
  const reader=codes.get('Đọc target qua source adapter');
  const end=reader?.lastIndexOf('const input = $input.first().json;');
  if(!reader||end<0)throw new WebGradingError('GRADER_SOURCE_CONTRACT_CHANGED',503);
  const helpers=new vm.Script(`(function(){${reader.slice(0,end)}\nreturn {CONFIG,normalizeSpace,normalizeSearch,isPlaceholder,canonicalizeTargetValue,exactNormalizer,stripGeneratedSuffix};})()`).runInNewContext({}, {timeout:4000});
  const config=clone(helpers.CONFIG), profile=config.layout_profiles.l10_mi_v3;
  const auditSource=codes.get('Quyết định verdict từ unit audit');
  const {chooseIssue,feedbackStatesProblem}=new vm.Script(`(function(){${auditSource.slice(0,auditSource.indexOf('const parsed = $input'))}\nreturn {chooseIssue,feedbackStatesProblem};})()`).runInNewContext({}, {timeout:4000});
  const labelSource=codes.get('Merge và kiểm tra fail-closed').split('\n').find(line=>line.startsWith('const INTERNAL_LABEL_PATTERN ='));
  if(!labelSource)throw new WebGradingError('GRADER_PUBLIC_TEXT_CONTRACT_CHANGED',503);
  const publicTextAllowed=new vm.Script(`(function(){${labelSource}\nreturn value=>!INTERNAL_LABEL_PATTERN.test(value);})()`).runInNewContext({}, {timeout:4000});
  if(config.lesson_id!=='l10'||profile.expected_cells!==20||profile.minimum_required!==16)throw new WebGradingError('GRADER_PROFILE_CHANGED',503);
  const selected=new Set(['Đọc target qua source adapter',...PREPARE_NODES,...RESULT_NODES,'Tập hợp prompt','Merge không cần AI']);
  const scripts=new Map([...codes].filter(([name])=>selected.has(name)).map(([name,code])=>[name,new vm.Script(`(function(){${code}\n})()`,{filename:name+'.js'})]));
  const pins={workflowId:workflow.id,workflowVersion:workflow.versionId,sha256:expectedSha256,model:config.model.name,thinking:config.model.thinking,promptVersion:config.prompt_version,oracleVersion:config.oracle_version,gradingContract:config.grading_contract_version};
  function run(name,input,states,operationId) {
    const lookup=key=>{if(!states.has(key))throw new WebGradingError('GRADER_CONTEXT_MISSING',503,{node:key});const item={json:states.get(key)};return {first:()=>item,all:()=>[item],item};};
    const result=scripts.get(name)?.runInNewContext({$input:{first:()=>({json:input}),all:()=>[{json:input}]},$:lookup,$execution:{id:operationId}}, {timeout:name==='Đọc target qua source adapter'?60000:5000});
    if(!Array.isArray(result)||result.length!==1||!result[0]?.json)throw new WebGradingError('GRADER_NODE_OUTPUT_INVALID',503,{node:name});
    const output=clone(result[0].json);states.set(name,output);return output;
  }
  function parseWeb(answers) {
    if(!answers||typeof answers!=='object'||Array.isArray(answers))throw new WebGradingError('ANSWERS_INVALID');
    if(Object.keys(answers).some(id=>!profile.expected_target_ids.includes(id)))throw new WebGradingError('TARGET_UNKNOWN');
    const targets=profile.expected_target_ids.map((id,index)=>{
      const original=answers[id]??'';
      if(typeof original!=='string'||original.length>12000)throw new WebGradingError('ANSWER_INVALID');
      const target=config.targets[id],raw=helpers.stripGeneratedSuffix(original);
      const unsupported=helpers.normalizeSpace(raw).replace(/\uFFFC/g,'').trim()===''&&raw.includes('\uFFFC');
      const placeholder=!unsupported&&helpers.isPlaceholder(raw,config);
      const canonical=placeholder||unsupported?'':helpers.canonicalizeTargetValue(raw,target);
      const value=helpers.exactNormalizer(target)&&canonical===null?helpers.normalizeSearch(raw):canonical;
      return {target_id:id,source_text:value??'',source_text_original:helpers.normalizeSpace(raw),observed_state:unsupported?'unsupported':placeholder?'unanswered':'answered',is_placeholder:placeholder,grade_mode:target.grade_mode,pointer:{tab_id:'web',table_signature:config.document_signature.id,row_index:index,column_index:0,anchor:id}};
    });
    return {schema_version:'reading_parsed_registry_v1',lesson_id:config.lesson_id,layout_id:'l10_mi_v3',workflow_version:config.workflow_version,targets};
  }
  function prepareParsed(parsed,operationId=randomUUID()) {
    const states=new Map([['Đọc target qua source adapter',{parsed}]]);
    let value={parsed};
    for(const name of PREPARE_NODES){
      value=run(name,value,states,operationId);
      if(name==='Đánh giá mức hoàn thành'&&!value.completeness.eligible_for_grading)return {gate:value,states,operationId,pins,eligible:false};
    }
    const prompt=value.semantic_targets.length?run('Tập hợp prompt',value,states,operationId):null;
    return {gate:states.get('Đánh giá mức hoàn thành'),graded:value,prompt,states,operationId,pins,eligible:true};
  }
  function prepareWeb(answers,operationId){
    const parsed=parseWeb(answers);
    return {...prepareParsed(parsed,operationId),rawAnswers:{...answers},rawSourceDigest:reading67RawAnswerFingerprint(answers)};
  }
  function inspectWeb(answers){const states=new Map();const validated=run('Kiểm tra parser registry',{parsed:parseWeb(answers)},states,'inspect');return run('Đánh giá mức hoàn thành',validated,states,'inspect');}
  function prepareLegacy(markdown,operationId=randomUUID()){
    const states=new Map();const parsed=run('Đọc target qua source adapter',{markdown,requestedTabId:'t.0'},states,operationId).parsed;
    return prepareParsed(parsed,operationId);
  }
  const httpNode=workflow.nodes.find(n=>n.name.startsWith('AI chính'));
  const endpoint=httpNode?.parameters?.url;
  if(!endpoint||new URL(endpoint).origin!=='https://ducizone.ddns.net')throw new WebGradingError('GRADER_PROVIDER_CHANGED',503);
  const callProvider=provider||async function (prompt,{signal,onceCall}={}){
    if (onceCall) return sendOnce(fetchImpl,endpoint,config.model.name,config.model.thinking,prompt.prompt,onceCall,signal);
  let response;
    try{response=await fetchImpl(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model_id:config.model.name,thinking_level:config.model.thinking,prompt:prompt.prompt,anh_minh_hoa:'',generation_config:prompt.requested_generation_config}),signal:signal||AbortSignal.timeout(650000)});}
    catch(error){throw new WebGradingError(error.name==='TimeoutError'||error.name==='AbortError'?'AI_OUTCOME_UNKNOWN':'AI_CONNECTION_FAILED',503);}
    if(!response.ok)throw new WebGradingError('AI_HTTP_'+response.status,503);
    const text=await response.text();
    // HTTP đã trả rõ: lưu bằng chứng và cho bộ kiểm yêu cầu tạo lại, không gắn outcome unknown.
    if(text.length>4_000_000)return {invalidResponse:'AI_RESPONSE_TOO_LARGE',length:text.length,sha256:sha256(text)};
    try{return JSON.parse(text);}catch{return {invalidResponse:'AI_RESPONSE_INVALID',raw:text};}
  };
  function decode(response,prepared,policy){if(policy?.strictJson) supplementalJson(response,prepared,policy);let value=response;for(const name of RESULT_NODES.slice(0,2))value=run(name,value,prepared.states,prepared.operationId);return clone(value.ai_value);}
  function supplementalJson(response,prepared,policy){
    run('Lấy output AI chính',response,prepared.states,prepared.operationId);
    const candidate=response?.candidates?.find(c=>c.finishReason==='STOP');
    const value=candidate?.content?.parts?.filter(p=>typeof p.text==='string'&&!p.thought).map(p=>p.text).join('');
    if(!value)throw new WebGradingError('AI_SUPPLEMENT_INVALID',503);
    try{return policy?.strictJson?readAuditObject(value).value:JSON.parse(value);}catch{throw Object.assign(new WebGradingError('AI_SUPPLEMENT_INVALID',503),{message:'Phản hồi phải là JSON object thuần, không có Markdown fence, dấu backtick hoặc lời dẫn.'});}
  }
  const makeRunner=version=>createReading67ValidationRunner({version,chooseIssue,feedbackStatesProblem,publicTextAllowed,decode,supplementalJson,callProvider,normalizeSpace:helpers.normalizeSpace,WebGradingError});
  const validatedResponse=makeRunner(VALIDATION_VERSION), referenceResponse=makeRunner(SOURCE_VALIDATION_VERSION);
  function referenceInput(prepared,state){
    if(!prepared.rawAnswers||!state.sourceDigest)throw new WebGradingError('SOURCE_SNAPSHOT_MISSING',503);
    if(state.sourceDigest!==prepared.rawSourceDigest)throw new WebGradingError('SOURCE_VERSION_MISMATCH',409);
    const sources=new Map(prepared.graded.semantic_targets.map(({target_id})=>[target_id,indexSourceEvidence({
      operationId:prepared.operationId,sourceVersion:state.sourceDigest,targetId:target_id,text:prepared.rawAnswers[target_id]
    })]));
    if(!prepared.prompt)return {prepared,sources};
    const oldRule='student_span phải là đoạn NGUYÊN VĂN, liên tục, ngắn nhất có thể từ student_response. present/contradicted bắt buộc có span; absent bắt buộc null.';
    if(!prepared.prompt.prompt.includes(oldRule))throw new WebGradingError('GRADER_SOURCE_CONTRACT_CHANGED',503);
    const positions=Object.fromEntries([...sources].map(([id,source])=>[id,sourceEvidencePositions(source)]));
    const prompt=prepared.prompt.prompt.replace(oldRule,SOURCE_REFERENCE_RULE)
      + '\n<SOURCE_POSITIONS>'+JSON.stringify(positions)+'</SOURCE_POSITIONS>';
    return {prepared:{...prepared,prompt:{...prepared.prompt,prompt,prompt_hash:sha256(prompt)}},sources};
  }
  async function finish(prepared,options={}){
    const {replayResponse,onProviderResponse,signal}=options;
    if(!prepared.eligible)throw new WebGradingError('BELOW_COMPLETION_THRESHOLD',422,prepared.gate.completeness);
    const sourceState=validation&&options.validationState?.version===SOURCE_VALIDATION_VERSION?options.validationState:null;
    const reference=sourceState?referenceInput(prepared,sourceState):null;
    const {states,operationId}=prepared;let grading,audit=null,response=null;
    if(prepared.prompt){
      let value;
      if(validation){
        const checked=reference
          ? await referenceResponse(reference.prepared,{...options,evidenceSources:reference.sources})
          : await validatedResponse(prepared,options);
        response=checked.response;
        value={ai_value:checked.verifiedValue};
        for(const name of RESULT_NODES.slice(2))value=run(name,value,states,operationId);
        if(states.get('Quyết định verdict từ unit audit').unit_audit_summary?.some(t=>t.normalization_flags?.length))throw new WebGradingError('AI_VALIDATION_CONTRACT_MISMATCH',503);
        for(const row of checked.state.aiValue.results){
          const final=value.grading.target_results.find(t=>t.target_id===row.target_id);
          if(final?.verdict!=='correct'){
            const expected=helpers.normalizeSpace(row.why_student_wrong).replace(/[.!?]$/,'');
            if(helpers.normalizeSpace(final?.feedback).replace(/[.!?]$/,'')!==expected)throw new WebGradingError('AI_FEEDBACK_REPLACED',503);
            const oldStep=final.next_step,newStep=helpers.normalizeSpace(checked.state.nextSteps[row.target_id]);
            if(typeof final.comment==='string'&&oldStep){const at=final.comment.lastIndexOf(oldStep);if(at>=0)final.comment=final.comment.slice(0,at)+newStep+final.comment.slice(at+oldStep.length);}
            final.next_step=newStep;
            if(!publicTextAllowed(final.comment||'')||!publicTextAllowed(final.next_step))throw new WebGradingError('AI_PUBLIC_TEXT_INVALID',503);
          }
        }
        // Lời giải thích đã được AI hoàn thiện và kiểm nội dung; không dùng fallback từ normalization.
        value.grading.validation={version:checked.state.version,rounds:checked.state.round,reviewedHash:checked.state.reviewedHash};
        if(reference)value.grading.validation.sourceAuditHash=checked.state.sourceAuditHash;
      }else{
        response=replayResponse??await callProvider(prepared.prompt,{signal,operationId});
        if(onProviderResponse)await onProviderResponse(clone(response));
        value=response;for(const name of RESULT_NODES)value=run(name,value,states,operationId);
      }
      grading=value.grading;
      audit={gateway:states.get('Lấy output AI chính')?.gateway_audit||null,unitAudit:states.get('Quyết định verdict từ unit audit').unit_audit_summary,promptHash:(reference?.prepared??prepared).prompt.prompt_hash,inputFingerprint:prepared.prompt.input_fingerprint};
    }else{
      grading=run('Merge không cần AI',prepared.graded,states,operationId).grading;
      if(sourceState){
        const reviewedHash=sha256('[]');
        await options.onCheckpoint?.({...sourceState,phase:'complete',reviewedHash,sourceAuditHash:reviewedHash,sourceAudit:[]});
        grading.validation={version:sourceState.version,rounds:0,reviewedHash,sourceAuditHash:reviewedHash};
      }
    }
    if(grading?.target_results?.length!==20)throw new WebGradingError('GRADING_RESULT_INCOMPLETE',503);
    const allowed=['correct','partial','incorrect','missing'];
    if(grading.target_results.some(t=>!allowed.includes(t.verdict)))throw new WebGradingError('GRADING_VERDICT_INVALID',503);
    const feedback=Object.fromEntries(grading.target_results.map(result=>[result.target_id,{status:result.verdict==='missing'?'blank':result.verdict,modelAnswer:result.correct_answer,reason:result.feedback||'Bộ chấm xác nhận phần trả lời này đúng.',sourceMeaning:result.why_official_right||'',nextStep:result.next_step||'Giữ cách nén và đối chiếu các ý cốt lõi.',raw:result}]));
    return {grading,feedback,completeness:prepared.gate.completeness,pins,audit,providerResponse:response,context:{operationId,sourceDigest:reading67AnswerFingerprint(prepared.gate.parsed)}};
  }
  return {pins,config,profile,parseWeb,inspectWeb,prepareWeb,prepareLegacy,finish,validationVersion:validation?VALIDATION_VERSION:null,
    ...(validation?{sourceValidationVersion:SOURCE_VALIDATION_VERSION,newJobValidationVersion:referenceJobs?SOURCE_VALIDATION_VERSION:null}:{})};
}
