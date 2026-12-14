// Product registration decides which ERP feeds may be read. A marker from a
// template is never sufficient authority to add a cohort, class or learner.
const single = cohort => Object.freeze({cohort});
export const classroomCtaProducts = Object.freeze({
  reading_homework: single('67'),
  listening_homework: single('67'),
  reading_practice: single('67'),
  listening_practice: single('67'),
  speaking_homework: single('67'),
  writing_homework: single('67'),
  writing_fast_food: single('67'), // existing receipt namespace of Writing Homework
});

const bad = code => { throw Object.assign(Error(code), {code}); };
const className = value => typeof value==='string' ? value.trim().toUpperCase() : '';
const numeric = value => typeof value==='string' && /^[1-9][0-9]{0,19}$/.test(value);
const localCode = /^(?:hw-writing-)?(56|67)-[a-z0-9][a-z0-9_-]{0,150}$/;
const levels = ['56','67'];

function register(products) {
  const policies=new Map(),shared=new Set();
  for(const [name,entry] of Object.entries(products)){
    const {cohort,sharedCodes=[]}=entry??{};
    if(!name||!Array.isArray(sharedCodes)||(cohort!==undefined&&!levels.includes(cohort))||
       (!cohort&&!sharedCodes.length))bad('CTA_PRODUCT_COHORT_INVALID');
    for(const code of sharedCodes){
      // Only neutral, exact, unique codes can be declared shared. In particular
      // an administrator cannot mark a 56 or 67 code as cross-cohort.
      if(typeof code!=='string'||!/^[a-z][a-z0-9_-]{1,150}$/.test(code)||
         /(?:^|[-_])(?:56|67)(?:[-_]|$)/.test(code)||shared.has(code))
        bad('CTA_SHARED_CODE_INVALID');
      shared.add(code);
    }
    policies.set(name,{cohort,shared:new Set(sharedCodes)});
  }
  return policies;
}

// Validate the whole snapshot before touching Classroom. The two SQL readers
// also enforce source age and approval at the database clock.
function pairs(snapshot,cohort) {
  if(!Array.isArray(snapshot?.classes)||!snapshot.classes.length||
     !Array.isArray(snapshot.mappings)||snapshot.classes.length!==snapshot.mappings.length)
    bad('CTA_CLASS_SOURCE_EMPTY');
  const classes=new Map(snapshot.classes.map(row=>[row.erpClassId,row.classCode]));
  const result=new Map(),names=new Set();
  for(const {erpClassId,courseId,status,approvedCourseReferences} of snapshot.mappings){
    const code=classes.get(erpClassId);
    if(!numeric(erpClassId)||!numeric(courseId)||status!=='approved'||approvedCourseReferences!==1||
       !/^IC[0-9]+$/.test(code)||result.has(courseId)||names.has(code))bad('CTA_CLASS_SOURCE_INVALID');
    result.set(courseId,{cohort,erpClassId,classCode:code});
    names.add(code);
    classes.delete(erpClassId);
  }
  return result;
}

export function createAutomaticCtaScope({read67,read56,products=classroomCtaProducts}) {
  const registry=register(products),sources={'67':read67,'56':read56};
  return async function readScope(names) {
    const plans=new Map(),needed=new Set();
    for(const name of names){
      const entry=registry.get(name);
      if(!entry)bad('CTA_PRODUCT_COHORT_MISSING');
      plans.set(name,entry);
      for(const level of entry.shared.size?levels:[entry.cohort])needed.add(level);
    }
    if(!needed.size)bad('CTA_PRODUCT_COHORT_MISSING');
    const index=new Map(),snapshots=new Map(),ids=new Set(),codes=new Set(),unavailable=[];
    for(const cohort of needed){
      let snapshot,rows;
      try {
        if(typeof sources[cohort]!=='function')bad('CTA_CLASS_SOURCE_MISSING');
        snapshot=await sources[cohort]();
        rows=pairs(snapshot,cohort);
      }catch(error){
        const errorCode=/^CTA_CLASS_SOURCE_[A-Z_]+$/.test(error?.code)?error.code:'CTA_CLASS_SOURCE_UNAVAILABLE';
        unavailable.push({cohort,errorCode});
        continue;
      }
      for(const [courseId,pair] of rows){
        if(index.has(courseId)||ids.has(pair.erpClassId)||codes.has(pair.classCode))
          bad('CTA_COHORT_CONFLICT');
        ids.add(pair.erpClassId);
        codes.add(pair.classCode);
        index.set(courseId,pair);
      }
      snapshots.set(cohort,snapshot);
    }
    if(!snapshots.size)bad(unavailable[0].errorCode);
    const both=snapshots.size===2;
    function allows(name,courseId,code) {
      const plan=plans.get(name),pair=index.get(courseId);
      if(!plan||!pair)return false;
      const local=plan.cohort===pair.cohort;
      if(code===undefined)return local||(both&&plan.shared.size>0);
      return (local&&localCode.exec(code)?.[1]===pair.cohort)||(both&&plan.shared.has(code));
    }
    const courseIds=[...index.keys()].filter(id=>names.some(name=>allows(name,id)));
    return {
      unavailable,courseIds,allows,
      snapshot67:snapshots.get('67')??null,
      count67:snapshots.get('67')?.classes.length??0,
      count56:snapshots.get('56')?.classes.length??0,
      classify({courseId,classroomName}){
        const pair=index.get(courseId),name=className(classroomName);
        if(!pair)return codes.has(name)?'unapproved_duplicate':'outside';
        return name===pair.classCode?'approved':'conflict';
      },
      async revalidate(courseId) {
        const prior=index.get(courseId);
        if(!prior)bad('CTA_AUTOMATIC_SCOPE_CHANGED');
        const fresh=pairs(await sources[prior.cohort](),prior.cohort).get(courseId);
        if(!fresh||prior.erpClassId!==fresh.erpClassId||prior.classCode!==fresh.classCode)
          bad('CTA_AUTOMATIC_SCOPE_CHANGED');
      },
    };
  };
}
