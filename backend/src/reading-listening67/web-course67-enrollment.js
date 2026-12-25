import {z} from 'zod';
import {WebGradingError} from './web-grader.js';

const id=z.string().regex(/^[1-9]\d{0,18}$/);
const schema=z.object({apiVersion:z.literal(1),capturedAt:z.iso.datetime(),members:z.array(z.object({
 id,classCode:z.string().regex(/^[A-Z0-9._-]{2,32}$/),ready:z.boolean(),
 studentRef:z.uuid().nullable(),name:z.string().trim().min(1).nullable(),erpId:id.nullable()
})).max(50000)});
function fail(code='COURSE67_SCOPE_UNAVAILABLE',status=503){throw new WebGradingError(code,status);}
export function courseEnrollment({url,key,fetcher=fetch,clock=Date.now}){
 let pending;
 async function load(){
  const response=await fetcher(url.replace(/\/$/,'')+'/v1/practice/rooms',{redirect:'error',headers:{'x-k67-context-key':key},signal:AbortSignal.timeout(5000)});
  if(!response.ok)fail();
  const {members,capturedAt}=schema.parse(await response.json());
  const age=clock()-Date.parse(capturedAt);
  if(age< -5000||age>120000)fail();
  const rooms=new Map(),codes=new Set(),refs=new Set();
  for(const row of members){
   const {id,classCode,ready,studentRef,name,erpId}=row;
   if(!rooms.has(id)){
    if(codes.has(classCode))fail();
    codes.add(classCode);
    rooms.set(id,{id,classCode,ready,people:new Map(),contacts:new Set()});
   }
   const room=rooms.get(id);
   if(room.classCode!==classCode||room.ready!==ready)fail();
   if(!ready||studentRef===null)continue;
   if(!name||!erpId||refs.has(studentRef)||room.contacts.has(erpId))fail();
   refs.add(studentRef);room.contacts.add(erpId);
   room.people.set(studentRef,{ownerId:studentRef,courseId:id,erpId,name,className:classCode});
  }
  return rooms;
 }
 function snapshot(){
  return pending??=load().catch(()=>fail()).finally(()=>{pending=null;});
 }
 async function room(id){
  const value=(await snapshot()).get(id);
  if(!value)fail('STUDENT_ACCESS_DENIED',403);
  if(!value.ready)fail();
  return value;
 }
 async function member(id,ref){
  return (await room(id)).people.get(ref)??fail('STUDENT_ACCESS_DENIED',403);
 }
 async function resolve(input){
  const aliases=[];const ids=new Set();
  for(const {id,classCode,ready,people} of (await snapshot()).values()){
   if(!ready||input.classCode&&input.classCode!==classCode)continue;
   for(const p of people.values()){
    if(input.studentRef?p.ownerId!==input.studentRef:p.erpId!==input.identity.id)continue;
    ids.add(p.erpId);aliases.push({classId:id,classCode,studentRef:p.ownerId,studentName:p.name});
   }
  }
  if(ids.size!==1)return {ok:true,status:'missing',identity:null,aliases:[]};
  return {ok:true,status:'unique',identity:{authority:'erp-contact',id:[...ids][0]},aliases};
 }
 async function login(classId,studentRef,{ticket,code}={}){
  const person=await member(classId,studentRef);
  await verifyPracticeAccount({ticket,code,classRef:person.className,classId,studentRef},(c,_,s)=>fail(c,s),fetcher);
  return person;
 }
 return {member,login,resolve,
  async classes(){return Array.from((await snapshot()).values(),({id,classCode})=>({id,classCode}));},
  async roster(id){return Array.from((await room(id)).people.values(),({ownerId,name})=>({studentRef:ownerId,name}));}};
}
export async function verifyPracticeAccount(scope,fail,fetcher=fetch){
 const denied=()=>fail('PRACTICE_ACCOUNT_REQUIRED','Hãy tải lại trang để xác minh tài khoản Google của lớp.',403);
 if(typeof scope.ticket!=='string'||!(/^[\w-]{43}$/).test(scope.ticket))return denied();
 let result;
 try{
  const r=await fetcher('https://ducizone.ddns.net/homework-writing67-api/api/access/practice-confirm',{
   method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(scope),signal:AbortSignal.timeout(10000)});
  if(r.status===403)result=false;
  else if(r.ok)result=(await r.json()).verified;
 }catch{}
 if(result===false)return denied();
 if(result!==true)fail('PRACTICE_IDENTITY_UNAVAILABLE','Chưa xác minh được tài khoản. Hãy thử lại.',503);
}
