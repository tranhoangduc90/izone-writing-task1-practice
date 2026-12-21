import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,writeFile,lstat,symlink} from 'node:fs/promises';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const src=await readFile(new URL('../scripts/serve-k67-cta-runtime.mjs',import.meta.url),'utf8');
const part=src.slice(src.indexOf('// Scanner startup safeguards.'),src.indexOf('// End scanner startup safeguards.'));
const dir=await mkdtemp(join(tmpdir(),'scan-'));
const path=join(dir,'docs.sock');
const helpers="import {readFileSync} from 'node:fs';\n"+part.replace("'/run/budget/docs.sock'",JSON.stringify(path))+'\nexport {releaseOrphan,openObserver,limitTemplateReads,memorySample}';
const {releaseOrphan,openObserver,limitTemplateReads,memorySample}=await import('data:text/javascript;base64,'+Buffer.from(helpers).toString('base64'));
const listen=async()=>{
 const s=createServer(c=>c.destroy());
 s.listen(path);await once(s,'listening');return s;
};
const close=s=>new Promise(r=>s.close(r));
test('socket recovery and refusal boundaries',async t=>{
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const errors=[],opts={socketPath:path,log:e=>errors.push(e)};
 const owner=await openObserver(listen,opts);
 const prior=await lstat(path);
 await assert.rejects(openObserver(listen,opts),{code:'EADDRINUSE'});
 assert.equal((await lstat(path)).ino,prior.ino);
 await close(owner);
 const child=spawn(process.execPath,['-e',"require('node:net').createServer().listen(process.argv[1],()=>console.log('ready'))",path]);
 await once(child.stdout,'data');child.kill('SIGKILL');await once(child,'exit');
 assert.ok((await lstat(path)).isSocket());
 const restored=await openObserver(listen,opts);
 assert.deepEqual(errors,[{stage:'shared_docs_socket_recovered'}]);
 await close(restored);
 await writeFile(path,'keep');
 await assert.rejects(openObserver(listen,opts),{code:'EADDRINUSE'});
 assert.equal(await readFile(path,'utf8'),'keep');
 await symlink(path,dir+'/link');
 await assert.rejects(releaseOrphan(dir+'/link',Error('protected')),/protected/);
 await assert.rejects(openObserver(async()=>{throw Object.assign(Error(),{code:'EACCES'})},opts),{code:'EACCES'});
});
test('isolated template reads drain under pressure, errors do not block next request',async()=>{
 for(const pressure of [true,false]){
  const run=limitTemplateReads(()=>pressure);
  let peak=0,n=0;
  const results=await Promise.allSettled(Array.from({length:12},(_,i)=>run(async()=>{
   peak=Math.max(peak,++n);await new Promise(r=>setTimeout(r,3));n--;
   if(i===2)throw Error('test');return i;
  })));
  assert.equal(peak,pressure?1:2);assert.equal(results[2].status,'rejected');
  assert.equal(results[11].value,11);assert.equal(n,0);
 }
 assert.ok(memorySample().rss>0);
 assert.match(src,/await openObserver\(startBudgetObserver,/);
 assert.match(src,/return runTemplateRead\(/);
});
