import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createService} from '../src/service.mjs';
import {createStore} from '../src/store.mjs';
import {validateLesson} from '../src/lessons.mjs';
import {PRACTICE01_SHARE_POLICY} from '../src/writing-practice01-share.mjs';
import {LIVING_POLICY,livingSheet} from '../src/writing-practice02-share.mjs';
const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('Bản chốt Living Alone nhận hai nguyên nhân, một hệ quả và không tự sinh Ý 2',()=>{
 const text='PHIẾU Ý TƯỞNG · QUAN ĐIỂM CHUNG: tích cực THÂN BÀI 1: Thông điệp chung: Có thể tự lập Ý 1: Riêng tư Ý 2: Có thu nhập THÂN BÀI 2: Thông điệp chung: Tự lo việc nhà Ý 1: Biết nấu ăn';
 assert.equal(livingSheet(text,'positive').body2_idea2,'');
 assert.equal(livingSheet(text.replace('Ý 2: Có thu nhập',''),'positive'),null);
 assert.equal(livingSheet(text.replace('Ý 1: Biết','Ý 2: Biết'),'positive'),null);
});

test('Check từng bước, đối chiếu hai thân, từ vựng và xác nhận sáu tổ hợp hợp lệ',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 for(const sql of ['001-initial.sql','002-activity-log.sql'])await db.exec(await read('../db/'+sql));
 const store=createStore(db),classRef='IC123',studentRef='qa-matrix';
 const lessons={};
 for(const name of ['practice01','practice02'])for(const phase of ['ideas','outline']){
   const activity=name+'-'+phase;
   const d=JSON.parse(await read('../lesson-definitions/'+activity+'.json'));
   lessons[activity]=validateLesson({...d,classes:[classRef],promptVersion:activity+'-rubric-v1'},activity);
 }
 const service=createService({store,lessons,secret:'fixture-only'.padEnd(40,'x'),q51GuidedClasses:['*'],
   roster:async()=>[{classRef,students:[{studentRef}]}],renderJob:j=>JSON.stringify(j.snapshot)});
 for(const [name,combination] of [['practice01','11'],['practice01','12'],['practice01','21'],['practice01','22'],['practice02','21'],['practice02','22']]){
   const living=name==='practice02',attemptId=randomUUID();
   const binding={classRef,studentRef,assignmentId:'hw-k67-writing-'+name+'-'+attemptId,contentVersion:1};
   const {session,token}=await service.openPractice01Ideas(binding);
   assert.deepEqual(session.ideaPolicy.minimum,living?[2,1]:[1,1]);
   const ref=session.ref;
   await store.edit(ref,s=>{s.practice={status:'accepted',policy:living?LIVING_POLICY:PRACTICE01_SHARE_POLICY,
     id:randomUUID(),fingerprint:'verified-seed',finishedAt:Date.now()-1};});
   const write=async(r,k,responses)=>service.save(r,k,{baseVersion:(await service.read(r,k)).version,responses,requestId:randomUUID()});
   const check=async(r,k,b,step)=>service.check(r,k,{bodyIndex:b,section:'body'+b+'_'+step,
     baseVersion:(await service.read(r,k)).version,requestId:randomUUID()});
   const finish=async(section,more={})=>{
     const [job]=await service.claim();assert.equal(job.section,section);
     await service.complete({...job,result:{resultStatus:'passed',feedback:'Đã đạt.',...more}});
   };
   const pass=async(r,k,b,step,more)=>{await check(r,k,b,step);await finish('body'+b+'_'+step,more);};
   const inputs=living?['Muốn tự chủ','Tự chọn giờ giấc','Có thu nhập riêng','Tự lo chi phí','Biết lên ngân sách','Biết tự giải quyết sự cố']:
     ['Toán giúp so sánh chi phí','Tính giá mỗi lít','Ước lượng mức chi','Giao tiếp giúp hợp tác','Giải thích thỏa thuận','Hóa giải bất đồng'];
   await write(ref,token,{stance:living?'positive':'agree',body1_topicSentence:inputs[0],body1_idea1:inputs[1],
     body1_idea2:'',body2_topicSentence:inputs[3],body2_idea1:inputs[4],body2_idea2:combination[1]==='2'?inputs[5]:''});
   if(living)await assert.rejects(check(ref,token,1,'topic'),/EMPTY_RESPONSE/);
   if(combination[0]==='2')await write(ref,token,{body1_idea2:inputs[2]});
   await pass(ref,token,1,'topic',{direction:living?'reasons':'agree'});
   await pass(ref,token,2,'topic',{direction:living?'positive':'disagree'});
   await finish('q51_pair');
   const source=await service.read(ref,token);assert.equal(source.completed,true);
   const link={...binding,ideasRef:ref,ideasVersion:source.version};
   const {session:o,token:k}=await service.transferPractice01Ideas(link);
   const readTarget=()=>service.read(o.ref,k);
   assert.deepEqual(o.ideaPolicy.depth,living?[2]:[1,2]);
   const one=[];
   for(const b of [1,2]){
     const p='body'+b+'_',single=combination[b-1]==='1';
     await write(o.ref,k,{[p+'topicSentence']:source.responses[p+'topicSentence']});
     await pass(o.ref,k,b,'topic');
     if(living&&b===1)await assert.rejects(check(o.ref,k,b,'depth'),/CHECK_INVALID/);
     await assert.rejects(service.revise(o.ref,k,{requestId:randomUUID(),bodyIndex:b,baseVersion:(await readTarget()).version,
       field:p+'idea1',value:'Đổi ý đã chốt'}),/PRACTICE01_APPROVED_IDEA_LOCKED/);
     for(const i of single?[1]:[1,2]){
       await write(o.ref,k,{[p+'a'+i]:'Tình huống '+i,[p+'x'+i]:'Cơ chế '+i,[p+'b'+i]:'Hệ quả '+i});
       await pass(o.ref,k,b,'si'+i);
       assert.equal((await readTarget()).bodies[b].idea2Open,true);
     }
     if(single){
       one.push(b);
       await write(o.ref,k,{[p+'a2']:'Giữ nháp'});
       await assert.rejects(check(o.ref,k,b,'si2'),/EMPTY_RESPONSE/);
       await pass(o.ref,k,b,'depth');
       assert.notEqual((await readTarget()).steps[p+'si2'].status,'passed');
     }
     const [v]=await service.claim();assert.equal(v.kind,'vocab');assert.equal(v.bodyIndex,b);
     const groups=Object.fromEntries((single?['A1','X1','B1']:['A1','X1','B1','A2','X2','B2']).map(key=>[key,[
       {phrase:'make a choice',meaningVi:'lựa chọn'},{phrase:'pay the rent',meaningVi:'trả tiền nhà'}]]));
     await service.complete({...v,result:groups});
   }
   const final=await readTarget();
   assert.equal(final.completed,true);
   const request={...link,outlineRef:o.ref,outlineVersion:final.version};
   const snapshot=await service.practice01OutlineSnapshot(request);
   assert.deepEqual(snapshot.oneIdeaBodies??[],one);
   assert.deepEqual((await service.practice01OutlineSnapshot(request)),snapshot);
   await assert.rejects(service.practice01OutlineSnapshot({...request,studentRef:'other'}),/PRACTICE01_OUTLINE_CHANGED/);
   for(const n of one){
     assert.equal(snapshot.depthApprovals[n].source,'ai');
     assert.equal(final.responses['body'+n+'_a2'],'Giữ nháp');
     assert.equal(snapshot.responses['body'+n+'_a2'],undefined);
   }
   if(one.length){
     const n=one[0],p='body'+n+'_';
     await service.revise(o.ref,k,{action:'useTwo',bodyIndex:n,requestId:randomUUID(),baseVersion:final.version});
     await assert.rejects(service.practice01OutlineSnapshot(request),/PRACTICE01_OUTLINE_CHANGED/);
     await write(o.ref,k,{[p+'idea2']:'Ý mới '+n,[p+'x2']:'Bước kết nối',[p+'b2']:'Kết quả'});
     await pass(o.ref,k,n,'si2');
     const [v]=await service.claim();
     await service.complete({...v,result:Object.fromEntries(['A1','X1','B1','A2','X2','B2'].map(key=>[key,[
       {phrase:'new idea',meaningVi:'ý mới'},{phrase:'relevant',meaningVi:'liên quan'}]]))});
     assert.equal((await readTarget()).steps[p+'si2'].status,'passed');
   }
 }
});
