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
  if(rows[0]?.eligible!==true || rows[0]?.current_receipt!==true) return;
  // Independent resolution stays off until the review route and owner are verified.
  return {revision:1,since:config.since,...flags};
}
