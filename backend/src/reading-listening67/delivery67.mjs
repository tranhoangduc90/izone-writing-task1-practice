import {createHash} from 'node:crypto';

// Evidence lives only on the authenticated server object, never in an HTTP payload.
export const deliveryEvidence=Symbol('verified delivery');
const digest=fields=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const timestamp=value=>typeof value==='string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value)?Date.parse(value):NaN;
const validList=value=>value===undefined||Array.isArray(value)&&value.every(item=>typeof item==='string');

export function ruleFor(pack,raw=process.env.K67_DELIVERY_RULES){
  if(!raw)return;
  let rules;
  try{rules=JSON.parse(raw)}catch{return {invalid:true}}
  if(!rules||Array.isArray(rules)||typeof rules!=='object')return {invalid:true};
  if(!Object.hasOwn(rules,pack.id))return;
  const rule=rules[pack.id];
  if(!rule||!['observe','live','halt'].includes(rule.mode)||
     !Number.isFinite(timestamp(rule.from))||!validList(rule.include)||!validList(rule.disabled)||
     !Number.isSafeInteger(rule.revision)||rule.revision<1)return {invalid:true};
  return rule;
}

export function reportEntry(event,pack,reason,receipt={}){
  console.info(JSON.stringify({event,pack:pack.id,reason,...receipt,at:new Date().toISOString()}));
}

export async function enrollmentPolicy(pack,person,member,rule,now=Date.now(),run=1){
  if(!rule)return;
  if(!person.classroomHomework)return directPolicy(pack,person,member,rule,now,run);
  const delivery=person.courseId,classId=String(member.courseId);
  const key=JSON.stringify([classId,delivery]);
  const receipt={source:'classroom',delivery:digest([pack.id,pack.version,classId,delivery]),
    revision:rule.revision,version:pack.version};
  const verdict=reason=>({reason,receipt});
  if(rule.invalid)return verdict('configuration');
  if(rule.disabled?.includes(key))return verdict('disabled');
  if(rule.version!==pack.version||rule.code!==pack.code)return verdict('version');
  const read=person[deliveryEvidence];
  if(typeof read!=='function')return verdict('missing_proof');
  let proof;
  try{proof=await read()}catch{return verdict('registration_unavailable')}
  if(!proof)return verdict('missing_registration');
  const {target:t,registeredAt,sourceAt,observedVersion}=proof;
  if(!t||t.sourceMode!=='classroom_homework'||t.code!==pack.code||t.version!==pack.version||
     t.classId!==delivery||delivery!=='classroom-'+t.courseId+'-'+t.courseWorkId||
     !/^classroom-[1-9][0-9]*-[1-9][0-9]*$/.test(delivery)||t.studentRef!==person.ownerId||
     String(t.authorityClassId)!==classId||t.authorityStudentRef!==member.ownerId||
     ![t.googleUserId,t.submissionId,t.documentId,t.templateDocumentId,t.tabId].every(x=>typeof x==='string'&&x.trim()))
    return verdict('inconsistent_proof');
  receipt.correlation=digest([t.courseId,t.courseWorkId,pack.id.startsWith('LH')?'listening_homework':'reading_homework',pack.code]);
  const observed=timestamp(observedVersion);
  if(![registeredAt,sourceAt,observed].every(x=>Number.isFinite(x)&&x>0&&x<=now)||
      sourceAt>observed)return verdict('invalid_time');
  const start=timestamp(rule.from);
  if(rule.mode!=='halt'&&!rule.include?.includes(key) && registeredAt<start)return;
  if(rule.mode==='halt')return verdict('disabled');
  if(now<start&&!rule.include?.includes(key))return verdict('early');
  receipt.sourceAt=new Date(sourceAt).toISOString();
  receipt.observedVersion=new Date(observed).toISOString();
  receipt.registeredAt=new Date(registeredAt).toISOString();
  receipt.proof=digest([receipt.delivery,t.studentRef,t.authorityStudentRef,t.googleUserId,t.submissionId,
    t.documentId,t.tabId,t.templateDocumentId,observed]);
  return verdict(proof.linkVerified===true?'verified':'missing_link');
}

export async function recordEntry(db,key,decision,pack,receipt){
  const state={mode:decision==='needs_support'?'review':decision==='standard'?'ordinary':'unavailable',
    reason:decision,policy:'delivery-v1',pack:pack.id,...receipt,at:new Date().toISOString()};
  let inserted;
  try{
    inserted=await db.query('INSERT INTO k67_support_progress(scope,state) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING state',[key,state]);
  }catch(error){
    // A lost reply is not a failed insert. Read the exact key before doing anything else.
    const prior=(await db.query('SELECT state FROM k67_support_progress WHERE scope=$1',[key])).rows[0]?.state;
    if(!prior)throw error;
    reportEntry('k67_entry_recovered',pack,prior.reason,{scope:key});
    return prior;
  }
  if(inserted.rows.length){
    reportEntry('k67_entry_committed',pack,decision,{scope:key,delivery:receipt.delivery,revision:receipt.revision,correlation:receipt.correlation});
    return state;
  }
  const winner=(await db.query('SELECT state FROM k67_support_progress WHERE scope=$1',[key])).rows[0]?.state;
  if(!winner)throw Error('K67_ENTRY_UNKNOWN');
  return winner;
}

// Called only after authentication. Query the registered owner, never use the
// browser's document id to select a different assignment or a different route.
export function directEvidence({db,metadata,issuedLink,verify,docs,locate}){
 return async (person,documentId)=>{
  const {rows}=await db.query(`SELECT b.id,b.target,b.started_run_no,j.created_at,j.verified_at,j.status
   FROM reading_listening67.web_homework_binding b
   JOIN reading_listening67.web_homework_job j ON j.binding_id=b.id AND j.kind='cta' AND j.sequence=0
   WHERE b.owner_id=$1 AND b.course_id=$2 AND b.assignment_code=$3 AND b.content_version=$4`,
   [person.ownerId,person.courseId,metadata.code,metadata.version]);
  if(rows.length!==1)return;
  const row=rows[0],t=row.target;
  if(!t||t.sourceMode==='classroom_homework'||t.sourceMode==='explicit_test_fixture'||
     (documentId&&t.documentId!==documentId))return;
  return {target:t,started:row.started_run_no,binding:row.id,registeredAt:new Date(row.created_at).getTime(),
   verify:async()=>{
    if(row.status!=='verified'||!row.verified_at)return false;
    const url=await issuedLink(t);
    if(!url)return false;
    const checked=await verify(t);
    if(checked.googleUserId!==t.googleUserId||checked.documentId!==t.documentId)return false;
    const doc=await docs.read(t.documentId);
    if(doc.documentId!==t.documentId)return false;
    checked.checkIssued?.(doc);
    const {cta}=locate(doc,{document_id:t.documentId,tab_id:t.tabId,code:t.code});
    return !!cta.fragments.length&&cta.fragments.every(f=>f.chars.length&&f.chars.every(c=>c.style.link?.url===url));
   }};
 };
}

async function directPolicy(pack,person,member,rule,now,run){
 const classId=String(member.courseId);
 const receipt={source:'assignment',revision:rule.revision,version:pack.version};
 const verdict=reason=>({reason,receipt});
 if(rule.invalid)return verdict('configuration');
 const read=person[deliveryEvidence];
 if(!read)return rule.mode==='halt'?verdict('disabled'):undefined;
 let proof;
 try{proof=await read()}catch{return verdict('registration_unavailable')}
 if(!proof)return rule.mode==='halt'?verdict('disabled'):undefined;
 const {target:t,registeredAt,started,binding}=proof;
 const key=JSON.stringify(['assignment',classId,pack.code,t.courseId,t.courseWorkId]);
 receipt.delivery=digest([pack.id,pack.version,key]);
 if(started>=run)return verdict('already_started');
 if(rule.disabled?.includes(key)||rule.mode==='halt')return verdict('disabled');
 if(!Number.isFinite(registeredAt)||registeredAt<=0||registeredAt>now)return verdict('invalid_time');
 if(registeredAt<timestamp(rule.from)&&!rule.include?.includes(key))return;
 if(rule.version!==pack.version||rule.code!==pack.code)return verdict('version');
 if(person.courseId!==classId||person.ownerId!==member.ownerId||t.classId!==classId||
    t.studentRef!==member.ownerId||t.code!==pack.code||t.version!==pack.version||
    ![t.courseId,t.courseWorkId].every(x=>typeof x==='string'&&/^[1-9]\d*$/.test(x))||
    ![binding,t.googleUserId,t.submissionId,t.documentId,t.tabId].every(x=>typeof x==='string'&&x.trim()))
   return verdict('inconsistent_proof');
 receipt.registeredAt=new Date(registeredAt).toISOString();
 receipt.correlation=digest([t.courseId,t.courseWorkId,pack.id.startsWith('LH')?'listening_homework':'reading_homework',pack.code]);
 receipt.proof=digest([binding,receipt.delivery,t.studentRef,t.googleUserId,t.submissionId,t.documentId,t.tabId]);
 let timer;
 try{
  const ok=await Promise.race([proof.verify(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500)})]);
  return verdict(ok===true?'verified':ok===false?'missing_link':'verification_timeout');
 }catch{return verdict('verification_unavailable')}
 finally{clearTimeout(timer)}
}
