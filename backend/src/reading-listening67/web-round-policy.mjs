import {readFile} from 'node:fs/promises';
// Server-only configuration. Never accept policy flags in a draft or request body.
const green='67-reading-green-roofs';
const supported=new Set([
  "67-reading-athletes-and-stress",
  "67-reading-green-roofs",
  "67-reading-homework-butterflies-britain-tfng",
  "67-reading-materials-beyond-concrete-matching-information-nen-cap-1",
  "67-reading-materials-to-take-us-beyond-concrete-matching-people",
  "67-reading-the-desolenator"
]);
export async function policyForSubmission(tx,scope,draft,grader,raw=process.env.READING67_ROUND_POLICY,read=readFile) {
  if(!raw || !supported.has(scope.code) || !grader.validationVersion) return;
  let config;
  try {
    // Only a server-selected, read-only mount may change admission between submissions.
    if(raw==='@mounted') raw=await read('/run/reading67-rounds/policy.json','utf8');
    config=JSON.parse(raw)?.[scope.code];
    if(grader.boundedOnly) config=config?.sc3;
  } catch { return; }
  const version=grader.newJobValidationVersion || grader.validationVersion;
  if (!config || config.version!==scope.version || config.validation!==version ||
      !/^[a-f0-9]{64}$/.test(config.pin) || config.pin!==grader.pins.sha256 ||
      typeof config.since!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(config.since) ||
      !Number.isFinite(Date.parse(config.since)) || new Date(config.since).toISOString()!==config.since) return;
  const flags={};
  const allowed=['measure','strictJson','codeRules','focusedRepair'];
  if(scope.code===green) allowed.push('unitRule','observeCycles','repeatCriterion');
  for(const key of allowed) if(config[key]===true) flags[key]=true;
  if(!Object.keys(flags).length) return;
  // The same run can span a rollout. A later edit must not move it across the boundary.
  const {rows}=await tx.query(`SELECT min(created_at) >= $6::timestamptz AS eligible,
    bool_or(response->>'revision'=$7::text) AS current_receipt
    FROM reading_listening67.web_mutation
    WHERE owner_id=$1 AND course_id=$2 AND assignment_code=$3 AND content_version=$4
      AND response->>'runNo'=$5::text`,
    [scope.ownerId,scope.courseId,scope.code,scope.version,draft.run_no,config.since,draft.revision]);
  if(rows[0]?.current_receipt!==true) return;
  if(rows[0]?.eligible!==true) {
    // A draft already started before the switch must keep its original optimizations.
    const prior=config.previous;
    if(rows[0]?.eligible!==false || grader.boundedOnly || !prior || prior.previous ||
        prior.dispatch || !(Date.parse(prior.since)<Date.parse(config.since))) return;
    return policyForSubmission(tx,scope,draft,grader,JSON.stringify({[scope.code]:prior}));
  }
  // A deployment must opt in per version, with an independently verified review route.
  if (config.dispatch==='reading67-once-v1' && config.reviewRouteReady===true && flags.measure) {
    flags.bounded=true;
    flags.reviewRouteReady=true;
    flags.observeCycles=true;
    flags.repeatCriterion=true;
    if(config.adjudication===true)flags.resolveUnits=true;
  }
  if(grader.boundedOnly&&!flags.bounded)return;
  return {revision:1,since:config.since,...flags};
}
