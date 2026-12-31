// Chạy song song nhiều lượt kiểm, có giới hạn. Không giữ kết nối CSDL khi chờ AI.
// Việc quá hạn hoặc mất quyền giữ chỗ được đóng thành "chờ kiểm", không gọi AI lại.
import {randomUUID} from 'node:crypto';
import {checkTable as table} from './checks.mjs';
import {code,version} from './lesson.mjs';
export function createPool({db,judge,assignment=code,revision=version,maxParallel=8,intervalMs=500,callMs=40000,leaseSeconds=60,staleSeconds=600,onError=()=>{}}){
 if(!Number.isInteger(maxParallel)||maxParallel<1||maxParallel>30)throw Error('MN2_PARALLEL');
 const running=new Set();let timer=null,closed=false,pumping=false,again=false,lastSweep=0;
 const report=e=>{try{onError(e)}catch{}};
 async function sweep(){
  // Mất tiến trình hoặc chờ quá lâu: ô thiếu kết luận tự hiển thị là "chờ kiểm".
  await db.query(`UPDATE ${table} SET status='done',finished_at=now(),result='{}',lease_token=NULL,lease_until=NULL,meta='{"closed":"expired"}'
   WHERE assignment_code=$1 AND content_version=$2 AND ((status='processing' AND lease_until<now()) OR (status='queued' AND (deadline_at<=now() OR created_at<now()-$3*interval '1 second')))`,[assignment,revision,staleSeconds]);
 }
 async function claim(limit){
  return (await db.query(`UPDATE ${table} SET status='processing',started_at=now(),lease_token=$4,lease_until=now()+$5*interval '1 second'
   WHERE id IN (SELECT id FROM ${table} WHERE assignment_code=$1 AND content_version=$2 AND status='queued' AND deadline_at>now() ORDER BY created_at,id LIMIT $3 FOR UPDATE SKIP LOCKED) RETURNING *, extract(epoch from deadline_at-clock_timestamp())*1000 as remaining_ms`,
   [assignment,revision,limit,randomUUID(),leaseSeconds])).rows;
 }
 async function run(row){
  const mine=[row.id,row.lease_token];
  const cells=Object.keys(row.answers).filter(id=>!row.carry[id]).map(id=>({id,value:row.answers[id]}));
  const owned=async()=>(await db.query(`SELECT 1 FROM ${table} WHERE id=$1 AND lease_token=$2 AND status='processing' AND lease_until>now()`,mine)).rows.length===1;
  const stop=new AbortController(),clock=setTimeout(()=>stop.abort(),Math.max(1,Math.min(Number(row.remaining_ms),callMs)));
  const partial=Object.fromEntries(cells.map(c=>[c.id,{kind:'pending'}]));
  const onSettled=(id,cell)=>{if(!stop.signal.aborted)partial[id]=cell};
  const timeout=new Promise(resolve=>stop.signal.addEventListener('abort',()=>resolve({cells:{...partial},meta:{errors:['TIMEOUT']}}),{once:true}));
  const started=Date.now();let outcome;
  async function grouped(){
   const batches=[cells.filter(c=>c.id.startsWith('names.speech.')),cells.filter(c=>!c.id.startsWith('names.speech.'))].filter(g=>g.length);
   if(batches.length<2)return judge(cells,{signal:stop.signal,owned,job:row,onSettled});
   const result={cells:{},meta:{calls:0,tokens:0,errors:[]}};
   for(const batch of batches){
    if(stop.signal.aborted||!await owned())break;
    const part=await judge(batch,{signal:stop.signal,owned,job:row,onSettled});
    Object.assign(result.cells,part.cells);
    result.meta.calls+=part.meta.calls||0;
    result.meta.tokens+=part.meta.tokens||0;
    result.meta.errors.push(...(part.meta.errors||[]));
    Object.assign(partial,part.cells);
   }
   return result;
  }
  try{outcome=await Promise.race([grouped(),timeout])}
  catch(e){report(e);outcome={cells:{...partial},meta:{errors:['JUDGE']}}}
  finally{clearTimeout(clock)}
  await db.query(`UPDATE ${table} SET status='done',finished_at=now(),result=$3::jsonb,meta=$4::jsonb,lease_token=NULL,lease_until=NULL
   WHERE id=$1 AND lease_token=$2 AND status='processing'`,[...mine,JSON.stringify(outcome.cells),JSON.stringify({...outcome.meta,elapsedMs:Date.now()-started})]);
 }
 async function pump(){
  if(closed||!timer)return; // chỉ tiến trình đã bật bộ chạy mới nhận việc
  if(pumping){again=true;return}
  pumping=true;
  try{
   do{
    again=false;
    if(Date.now()-lastSweep>5000){await sweep();lastSweep=Date.now()}
    const free=maxParallel-running.size;
    if(free<1)break;
    for(const row of await claim(free)){
     const work=run(row).catch(report).finally(()=>{running.delete(work);void pump()});
     running.add(work);
    }
   }while(again&&!closed);
  }catch(e){report(e)}finally{pumping=false}
 }
 return {pump,wake:()=>void pump(),get running(){return running.size},
  start(){if(!timer&&!closed){timer=setInterval(()=>void pump(),intervalMs);timer.unref?.();void pump()}},
  async close(){closed=true;clearInterval(timer);await Promise.allSettled([...running])}};
}
