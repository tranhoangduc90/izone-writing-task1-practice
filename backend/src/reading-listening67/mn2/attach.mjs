// Cửa nối duy nhất với dịch vụ chung. Lỗi ở đây không được làm dừng bài khác.
import {matchingAccess} from '../matching-access.mjs';
import {rollout,assertReady} from './rollout.mjs';
import {namesRuntime,unavailableRuntime} from './native.mjs';
import {namesDocs} from './docs.mjs';
export async function attachNames({db,identity,config,content,homework,journal,createReading67WebStore,createReading67WebWorker,services}){
 const onError=error=>console.error(JSON.stringify({event:'reading_names2_error',code:String(error?.code||error?.message||'FAILED').slice(0,80)}));
 try{
  const plan=rollout({config,content});
  if(!plan)return null;
  plan.eligible=matchingAccess(config.matchingNames,identity);
  await assertReady(db);
  if(config.matchingNames.mode==='gateway'){
   const {configuredGateway}=await import('./gateway.mjs');
   plan.gateway=await configuredGateway(db,config.matchingNames);
  }
  return namesRuntime({db,journal,createReading67WebStore,createReading67WebWorker,onError},{...plan,...services,docs:namesDocs({...homework,db})});
 }catch(error){onError(error);return unavailableRuntime({db})}
}
