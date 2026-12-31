// Điểm chính là 5 đáp án, tính bằng quy tắc nên luôn có ngay cả khi AI lỗi.
import {ids,answerIds,refIds,secret,pins,inspectWeb,score} from './lesson.mjs';
import {reading67AnswerFingerprint} from '../web-grader.js';
export function createGrader(){
 return {pins,profile:{expected_target_ids:ids},inspectWeb,
  prepareWeb:(answers,operationId)=>({answers,operationId,sourceDigest:reading67AnswerFingerprint(inspectWeb(answers).parsed)}),
  async finish({answers,operationId,sourceDigest}){
   const verdict=id=>{
    const i=answerIds.indexOf(id);
    return i>=0?(answers[id]===secret.answers[i]?'correct':'incorrect'):refIds.includes(id)?'correct':'ungraded';
   };
   return {pins,context:{operationId,sourceDigest},grading:{kind:'matching_names_v2',target_results:ids.map(target_id=>({target_id,verdict:verdict(target_id)})),
    summary:{correct:score(answers),total:answerIds.length}}};
  }};
}
