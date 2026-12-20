// Count actual outbound attempts in shadow mode, including the ones a future
// guard would have deferred. Existing service limits remain authoritative.
const table='reading_listening67.google_shared_attempt';
const valid=(x,pattern)=>typeof x==='string'&&pattern.test(x);
const priority=['student','teacher','delivery','background'];
export function createSharedGoogleBudget(pool,{projectLimit=450,accountLimit=45,reserve=9}={}){
  if(![projectLimit,accountLimit,reserve].every(Number.isSafeInteger)||reserve<0||
     accountLimit<=reserve||projectLimit<accountLimit)throw Error('SHARED_POLICY_INVALID');
  return async ({attemptId,project,account,service,source,api,operation,units=1})=>{
    if(!valid(attemptId,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)||
      !valid(project,/^[0-9]{1,24}$/)||!valid(account,/^[a-f0-9]{24}$/)||
      !['scanner','writing'].includes(service)||!priority.includes(source)||
      api!=='docs'||operation!=='write'||units!==1)throw Error('SHARED_SCOPE_INVALID');
    const key=project+':docs:write';
    const client=await pool.connect();
    const query=client.query.bind(client);
    try{
      await query('BEGIN');
      await query("SET LOCAL statement_timeout='1500ms'");
      await query("SET LOCAL lock_timeout='500ms'");
      await query('SELECT pg_advisory_xact_lock(hashtext($1))',['shared:'+key]);
      const prior=(await query('SELECT * FROM '+table+' WHERE attempt_id=$1',[attemptId])).rows[0];
      if(prior){
        if(prior.project_key!==key||prior.account_key!==account||prior.service!==service||prior.priority!==source)
          throw Error('SHARED_ATTEMPT_CONFLICT');
        await query('COMMIT');
        return {decision:prior.decision,retryAt:prior.retry_at?.getTime()??null,replayed:true};
      }
      const now=(await query('SELECT clock_timestamp() AS t')).rows[0].t;
      const recent=(await query('SELECT account_key,priority,observed_at FROM '+table+
        ' WHERE project_key=$1 AND observed_at>$2 ORDER BY observed_at',[key,new Date(+now-60000)])).rows;
      const byAccount=recent.filter(r=>r.account_key===account);
      let retryAt=null,decision='allow';
      for(const [rows,limit,name] of [[recent,projectLimit,'project'],[byAccount,accountLimit,'account'],
        [byAccount.filter(r=>r.priority==='background'),accountLimit-reserve,'background']]){
        if(name==='background'&&source!=='background')continue;
        if(rows.length>=limit){
          const at=+rows[rows.length-limit].observed_at+60000;
          if(at>(retryAt??0)){retryAt=at;decision=name;}
        }
      }
      await query('INSERT INTO '+table+'(attempt_id,project_key,account_key,service,priority,units,observed_at,decision,retry_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [attemptId,key,account,service,source,units,now,decision,retryAt?new Date(retryAt):null]);
      await query('COMMIT');
      return {decision,retryAt,replayed:false};
    }catch(e){await query('ROLLBACK');throw e;}
    finally{client.release();}
  };
}

export async function expireSharedAttempts(pool){
  return pool.query("DELETE FROM "+table+" WHERE attempt_id IN (SELECT attempt_id FROM "+table+
    " WHERE observed_at<clock_timestamp()-interval '8 days' ORDER BY observed_at LIMIT 2000)");
}

import {createServer} from 'node:http';
import {timingSafeEqual,randomUUID} from 'node:crypto';
export async function startBudgetObserver({pool,socketPath,token,log}){
  if(!socketPath?.startsWith('/')||!token||token.length<32)throw Error('SHARED_CONFIG_INVALID');
  const grant=createSharedGoogleBudget(pool);
  let pending=0;
  async function record(input){
    if(pending>=16)throw Error('SHARED_BUSY');
    pending++;
    const start=Date.now();
    try{
      const result=await grant(input);
      log({stage:'shared_docs_shadow',service:input.service,source:input.source,decision:result.decision,
        replayed:result.replayed,elapsedMs:Date.now()-start});
    }finally{pending--;}
  }
  const expected=Buffer.from('Bearer '+token);
  const server=createServer({requestTimeout:2500,headersTimeout:2000},async(req,res)=>{
    const provided=Buffer.from(req.headers.authorization??'');
    if(req.method!=='POST'||req.url!=='/observe'||expected.length!==provided.length||!timingSafeEqual(expected,provided)){
      res.writeHead(403).end();return;
    }
    try{
      let body='';
      for await(const part of req){body+=part;if(body.length>1024)throw Error('SIZE');}
      await record({...JSON.parse(body),service:'writing'});
      res.writeHead(204).end();
    }catch{log({stage:'shared_docs_shadow_error',service:'writing'});res.writeHead(503).end();}
  });
  server.maxConnections=24;
  await new Promise((resolve,reject)=>server.once('error',reject).listen(socketPath,resolve));
  const clean=setInterval(()=>expireSharedAttempts(pool).catch(()=>log({stage:'shared_docs_expiry_failed'})),3600000);
  clean.unref();
  return {
    observe(identity,foreground){
      record({...identity,attemptId:randomUUID(),service:'scanner',source:foreground?'delivery':'background'})
        .catch(()=>log({stage:'shared_docs_shadow_error',service:'scanner'}));
    },
    close(){clearInterval(clean);return new Promise(resolve=>server.close(resolve));}
  };
}
