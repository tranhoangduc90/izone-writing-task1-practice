import test from 'node:test';
import assert from 'node:assert/strict';
import {matchingAccess} from '../src/reading-listening67/matching-access.mjs';
const all={allK67:true,courses:[]};
test('Matching K67 · chỉ nhận lớp xác định, bao gồm lớp đang học và lớp mới sau khởi động',async()=>{
 const roster=[{classId:'301',courseId:'551'}];
 const accept=matchingAccess(all,{scopeClasses:async()=>roster});
 for(const id of ['301','classroom-551-87'])assert.equal(await accept(id),true);
 for(const id of ['551','302','classroom-301-87','classroom-999-1','classroom-551-X',''])assert.equal(await accept(id),false);
 roster.push({classId:'302',courseId:'552'});
 assert.equal(await accept('302'),true);assert.equal(await accept('classroom-552-99'),true);
 roster.push({classId:'303',courseId:'551'});
 assert.equal(await accept('classroom-551-87'),false);
});
test('Matching K67 · tắt nhận mới, không tự chuyển phiên bản khi mất nguồn quyền',async()=>{
 assert.equal(await matchingAccess({courses:[]})('301'),false);
 assert.throws(()=>matchingAccess(all),/MATCHING_SCOPE/);
 assert.throws(()=>matchingAccess({...all,courses:['301']},{}),/MATCHING_SCOPE/);
 await assert.rejects(matchingAccess(all,{scopeClasses:async()=>{throw Error('OFFLINE')}})('301'),/OFFLINE/);
});
test('Matching K67 · bật, tắt nhận lượt mới bằng tệp, mất tệp thì đóng',async t=>{
 const fs=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await fs.mkdtemp(join(tmpdir(),'matching-'));
 const activationFile=join(dir,'gate');
 t.after(async()=>{await fs.unlink(activationFile);await fs.rmdir(dir)});
 const active=matchingAccess({...all,activationFile},{scopeClasses:async()=>[{classId:'301'}]});
 assert.equal(await active('301'),false);
 await fs.writeFile(activationFile,'enabled');
 assert.equal(await active('301'),true);
 assert.equal(await active('302'),false);
 await fs.writeFile(activationFile,'disabled');
 assert.equal(await active('301'),false);
});
