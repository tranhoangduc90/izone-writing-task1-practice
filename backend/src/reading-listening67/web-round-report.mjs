// Rows contain no learner content. Times must be instants from the job and verified document receipt.
function epoch(value) {
  if(typeof value!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value))) throw Error('INVALID_INSTANT');
  return Date.parse(value);
}
function times(xs) {
  xs.sort((a,b)=>a-b);
  const at=q=>{const n=(xs.length-1)*q, i=Math.floor(n);return xs.length?xs[i]+(xs[Math.ceil(n)]-xs[i])*(n-i):null};
  return {n:xs.length,medianMs:at(.5),p95Ms:at(.95)};
}
export function serviceReport(jobs,asOf) {
  const now=epoch(asOf),seen=new Set(),result=[],docs=[],waiting=[],alerts=[];
  let completed=0,missingDoc=0,handled=0,minutes=0;
  for (const j of jobs) {
    if (!j.jobId || seen.has(j.jobId)) throw Error('INVALID_JOB_ID');
    seen.add(j.jobId);
    const start=epoch(j.createdAt);
    if(start>now) throw Error('FUTURE_SUBMISSION');
    if(j.status==='done'){
      const end=epoch(j.finishedAt);
      if(end<start||end>now) throw Error('INVALID_COMPLETION');
      result.push(end-start);completed++;
      if(j.verifiedAt!=null){
        const stamp=epoch(j.verifiedAt);
        if(stamp<end||stamp>now) throw Error('INVALID_READBACK');
        docs.push(stamp-start);
      }else missingDoc++;
    }
    if(j.status==='needs_review' && j.reviewSince!=null) {
      const since=epoch(j.reviewSince);
      if(since<start||since>now) throw Error('INVALID_HOLD');
      waiting.push(now-since);
    }
    if(j.reviewMinutes!=null){
      if(!Number.isFinite(j.reviewMinutes)||j.reviewMinutes<0)throw Error('INVALID_REVIEW_TIME');
      handled++;minutes+=j.reviewMinutes;
    }
    const reasons=[];
    if(j.cycle)reasons.push('cycle');
    if(j.configError)reasons.push('configuration');
    if(j.unknown)reasons.push('unknown');
    if(j.additional>=10)reasons.push('volume');
    if(reasons.length)alerts.push({jobId:j.jobId,reasons,resolved:j.status==='done' && j.verifiedAt!=null && !j.unknown});
  }
  return {submissions:seen.size,completed,completionRate:seen.size?completed/seen.size:null,
    toResult:times(result),toDocument:times(docs),missingDoc,
    held:jobs.filter(j=>j.status==='needs_review').length,holdAge:times(waiting),
    reviewMinutes:handled?minutes:null,measuredReviews:handled,alerts};
}
