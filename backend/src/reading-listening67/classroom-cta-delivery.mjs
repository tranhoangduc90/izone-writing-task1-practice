export function readingStoragePair(code, storage, expected) {
  return (code === '67-reading-materials-beyond-concrete-matching-information-nen-cap-1' &&
    storage === 'materials-mi-nen-l1-prototype-20261022-v1' && expected === 'materials-mi-nen-l1-20261209-v2') ||
    (code === '67-reading-homework-butterflies-britain-tfng' &&
    storage === 'butterflies-tfng-l12-20261027-v1' && expected === 'butterflies-tfng-l12-20261216-v2');
}
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const products={R:'reading_practice',L:'listening_practice',RH:'reading_homework',LH:'listening_homework'};
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const iso=v=>{
 if(typeof v!=='string'||!/(?:Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('K67_SCHEDULE_TIME');
 return new Date(v).toISOString();
};
const insert=`INSERT INTO reading_listening67.k67_delivery_notice
 (course_id,coursework_id,product,code,source_at,phase,scheduled_at,details,fingerprint)
 SELECT $1::text,$2::text,$3::text,$4::text,$5::timestamptz,$6::text,$7::timestamptz,$8::jsonb,$9::text
 WHERE $6 <> 'schedule_removed' OR EXISTS (
   SELECT 1 FROM reading_listening67.k67_delivery_notice
   WHERE course_id=$1 AND coursework_id=$2 AND product=$3 AND phase='scheduled'
 )
 ON CONFLICT DO NOTHING RETURNING observed_at`;

// An observation is never a login grant. Reordering and duplicates are resolved
// by source time and phase in the reporting view. Preserve conflicting evidence.
export function createDeliveryJournal({pool,log,registry,clock=Date.now}){
 const specs=new Map();
 for(const [id,row] of Object.entries(registry)){
  const match=/^(RH|LH|R|L)([1-9][0-9]*)$/.exec(id);
  if(!match||!row.version||!row.code||!/^[a-f0-9]{64}$/.test(row.sha256)||specs.has(row.code))
   throw Error('K67_DELIVERY_REGISTRY');
  specs.set(row.code,{pack:id,lesson:Number(match[2]),product:products[match[1]],version:row.version,sha256:row.sha256});
 }
 const accepts=product=>Object.values(products).includes(product);
 async function observe(work,product,match,phase,receipt){
  if(!accepts(product))return;
  const course=work.courseId,issue=work.courseWorkId??work.courseworkId;
  const code=match?.code??'',spec=specs.get(code);
  if(!spec&&phase!=='schedule_removed'&&!code.startsWith('67-'))return;
  const corr=digest([course,issue,product,code]);
  try{
   const source=iso(work.sourceVersion);
   if(Date.parse(source)>clock()||![course,issue].every(x=>typeof x==='string'&&/^[1-9]\d*$/.test(x)))throw Error('invalid');
   const scheduled=work.scheduledAt?iso(work.scheduledAt):null;
   const reason=phase==='schedule_removed'?'schedule_removed':
    !spec?'unknown_pack':spec.product!==product?'wrong_product':match?.errorCode?'ambiguous_template':
    !work.templateIds?.includes(match?.id)?'template_changed':
    receipt&&!receipt.version?'missing_version':
    receipt&&receipt.version!==spec.version?
     (product==='reading_homework'&&readingStoragePair(code,receipt.version,spec.version)
       ?'awaiting_runtime_proof':'wrong_version'):
    phase==='registered'?'awaiting_individual_copy':phase==='published'?'awaiting_registration':'awaiting_publication';
   const details={...spec,reason,...((reason==='awaiting_runtime_proof'||reason==='wrong_version'&&product==='reading_homework'&&['RH10','RH12'].includes(spec?.pack))?{registrationVersion:receipt.version}:{}),correlation:corr,template:match?.id?digest(match.id):null};
   const fields=[course,issue,product,code,source,phase,scheduled,details];
   // Re-reading the same source must not manufacture a conflict with a pre-upgrade notice.
   let fingerprint=digest(fields);
   if(reason==='awaiting_runtime_proof'){
    const {registrationVersion,...prior}=details;
    fingerprint=digest([...fields.slice(0,7),{...prior,reason:'wrong_version'}]);
   }
   const result=await pool.query(insert,[...fields,fingerprint]);
   if(result.rows.length)log({stage:'k67_delivery',phase,reason,correlation:corr,sourceAt:source,
    observedAt:new Date(result.rows[0].observed_at).toISOString()});
  }catch{
   log({stage:'k67_delivery',phase,reason:'observation_unavailable',correlation:corr});
  }
 }
 return {accepts,observe};
}

export function loadDeliveryJournal(pool,log){
 const file=process.env.K67_DELIVERY_CATALOG;
 if(!file)return;
 const bytes=readFileSync(file);
 if(createHash('sha256').update(bytes).digest('hex')!==process.env.K67_DELIVERY_CATALOG_SHA256)
  throw Error('K67_DELIVERY_CATALOG_NOT_PINNED');
 return createDeliveryJournal({pool,log,registry:JSON.parse(bytes)});
}

