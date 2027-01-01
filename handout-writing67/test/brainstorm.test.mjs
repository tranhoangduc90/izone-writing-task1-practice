import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createService} from '../src/service.mjs';

const lesson=JSON.parse(readFileSync(new URL('../lesson-definitions/lesson3.json',import.meta.url)));
const scope={classRef:'classroom-1234',studentRef:'ad03f389-54bf-4da1-b170-d5f4d7d40e5b',
  assignmentId:'hw-classroom-fast-food-intro-1234-5678',contentVersion:1};
const source={sourceId:'l2-work',sourceVersion:0};
const one={id:'one',field:'body1_idea1',value:'A test idea'};
const two={id:'two',field:'body2_idea2',value:'Another test idea'};
const add={...source,op:'import',requestId:'r1',version:0,items:[one,two]};
const undo={...source,op:'undo',requestId:'undo',version:1};
const confirm={op:'confirm',requestId:'confirm',version:1};
const error=(message,status=409)=>({message,status});

async function fixture(){
  let current,identity;
  const store={
    async open(key,create){
      identity=key;
      current=create('2c4bf185-0800-4422-8c44-c93ba82d9130');
      return structuredClone(current);
    },
    async readIdentity(key){return key===identity?structuredClone(current):undefined;},
    async edit(ref,change){
      assert.equal(ref,current.ref);
      const row=structuredClone(current);
      const result=await change(row);
      current=structuredClone(row);
      return result;
    },
  };
  const service=createService({store,secret:'a'.repeat(40),lessons:{lesson3:lesson}});
  const {session,token}=await service.openLesson3Writing(scope);
  const apply=cmd=>service.brainstorm(scope,cmd);
  return {service,store,apply,read:()=>apply({op:'read'}),row:()=>current,
    save:(responses)=>service.save(session.ref,token,{requestId:'s'+current.version,baseVersion:current.version,responses})};
}

test('Verified session and assignment checked again under lock',async()=>{
  const {service,store,row,read}=await fixture();
  for(const patch of [{contentVersion:2},{assignmentId:'hw-classroom-fast-food-intro-1234-9999'},
    {studentRef:'cd03f389-54bf-4da1-b170-d5f4d7d40e5b'}])
    await assert.rejects(service.brainstorm({...scope,...patch},add),error('SESSION_NOT_FOUND',404));
  for(const patch of [{classRef:'classroom-1235'},{studentRef:'bad'},{role:'teacher'},
    {classRef:'IC2376',assignmentId:'hw-k67-fast-food-intro-1370'}])
    await assert.rejects(service.brainstorm({...scope,...patch},add),error('WRITING_ENTRY_REQUIRED',403));
  const saved=structuredClone(row());
  const real=store.edit;
  for(const patch of [{ref:'other'},{activity:'lesson4'},{classRef:'other'},{studentRef:'other'},
    {outlineOnly:false},{version:null},{writingEntry:{assignmentId:scope.assignmentId,contentVersion:2}},
    {writingEntry:{assignmentId:'other',contentVersion:1}},{brainstorm:undefined}]){
    store.edit=(_,change)=>change({...structuredClone(saved),...patch});
    await assert.rejects(read(),error('WRITING_ENTRY_MISMATCH'));
  }
  store.edit=()=>undefined;
  await assert.rejects(read(),error('SESSION_NOT_FOUND',404));
  store.edit=real;
  assert.deepEqual(row(),saved);
});

test('Import is atomic, private, versioned and idempotent',async()=>{
  const {read,apply,row}=await fixture();
  const initial=await read();
  assert.deepEqual(initial.touched,[]);
  assert.deepEqual(initial.lockedFields,[]);
  assert.equal(initial.lastRequestId,null);
  assert.equal(initial.confirmed,false);
  const result=await apply(add);
  assert.equal(result.version,1);
  assert.equal(result.lastRequestId,'r1');
  assert.deepEqual(result.responses,{...initial.responses,[one.field]:one.value,[two.field]:two.value});
  assert.deepEqual(result.imports,[{...one,...source},{...two,...source}]);
  assert.deepEqual(await apply(add),result);
  await assert.rejects(apply({...add,items:[one]}),error('REQUEST_ID_CONFLICT'));
  await assert.rejects(apply({...add,requestId:'r2'}),error('VERSION_CONFLICT'));
  const third={id:'third',field:'body2_idea1',value:'third'};
  for(const items of [[third,one],[{...one,field:third.field}]])
    await assert.rejects(apply({...add,version:1,requestId:'r2',items}),error('FIELD_CONFLICT'));
  assert.deepEqual(await read(),result);
  assert.deepEqual(row().jobs,[]);
  const removed=await apply({...undo,items:[one]});
  assert.equal(removed.version,2);
  assert.deepEqual(removed.imports,[{...two,...source}]);
  assert.equal(removed.responses[one.field],'');
  assert.equal(removed.responses[two.field],two.value);
  assert.deepEqual(await apply({...undo,items:[one]}),removed);
});

test('Ordinary save, clear and edit-back protect learner text and preserve independent edits',async()=>{
  const {apply,read,save}=await fixture();
  await save({body1_idea1:'manual'});
  await save({body1_idea1:''});
  assert.deepEqual((await read()).touched,[one.field]);
  await assert.rejects(apply({...add,version:2}),error('FIELD_CONFLICT'));
  await apply({...add,version:2,items:[two]});
  await save({body2_idea2:'edited'});
  await save({body2_idea2:two.value});
  const before=await read();
  assert.deepEqual(before.touched,[one.field,two.field]);
  await assert.rejects(apply({...undo,version:5,items:[two]}),error('IMPORT_CHANGED'));
  await assert.rejects(apply({...undo,version:5}),error('IMPORT_CHANGED'));
  assert.deepEqual(await read(),before);
});

test('Confirming a reference never grades, changing it requires a new confirmation',async()=>{
  const {apply,save,service,row,read}=await fixture();
  await apply(add);
  await assert.rejects(apply(confirm),error('OUTLINE_INCOMPLETE'));
  await save({stance:'agree'});
  const result=await apply({...confirm,version:2});
  assert.equal(result.confirmed,true);
  assert.equal(result.version,3);
  const outline=await service.readLesson3WritingOutline(scope);
  assert.equal(outline.confirmed,true);
  assert.equal(outline.approved,false);
  assert.deepEqual(outline.steps,{body1_topic:{status:'draft'},body2_topic:{status:'draft'}});
  assert.deepEqual(row().jobs,[]);
  await save({stance:'agree'});
  assert.equal((await read()).confirmed,true);
  await save({body1_idea1:'my own edit'});
  assert.equal((await read()).confirmed,false);
  const restored=await apply({...undo,version:5});
  assert.equal(restored.responses.body1_idea1,'my own edit');
  assert.equal(restored.responses.body2_idea2,'');
  assert.equal(restored.confirmed,false);
  assert.deepEqual(restored.imports,[{...one,...source}]);
  await assert.rejects(apply({...confirm,requestId:'c2',version:6}),error('OUTLINE_INCOMPLETE'));
});

test('Source matching, edit locks and changed text are checked before undo',async()=>{
  const {apply,row,read}=await fixture();
  await apply(add);
  for(const patch of [{sourceVersion:1},{sourceId:'other'},{items:[{...one,id:'two'}]},
    {items:[{...one,field:two.field}]},{items:[one],sourceVersion:'0'}])
    await assert.rejects(apply({...undo,...patch}),error('IMPORT_CHANGED'));
  row().responses[one.field]='other';
  await assert.rejects(apply(undo),error('IMPORT_CHANGED'));
  row().responses[one.field]=one.value;
  row().steps.body2_topic.status='passed';
  assert.deepEqual((await read()).lockedFields,['body2_idea1','body2_idea2']);
  await assert.rejects(apply(undo),error('FIELD_LOCKED'));
  assert.equal(row().responses[one.field],one.value);
});

test('Locked body, locked assignment or invalid selection cannot change anything',async()=>{
  const {apply,row}=await fixture();
  for(const flag of ['locked','readOnly','submitted','returned']){
    row()[flag]=true;
    await assert.rejects(apply(add),error('FIELD_LOCKED'));
    delete row()[flag];
  }
  for(const status of ['pending','passed','unknown']){
    row().steps.body1_topic.status=status;
    await assert.rejects(apply(add),error('FIELD_LOCKED'));
  }
  row().steps.body1_topic.status='revision';
  row().steps.body1_topic.history.push({feedback:'kept'});
  for(const patch of [{op:'other'},{version:'0'},{sourceId:''},{requestId:''},{sourceVersion:-1},
    {sourceVersion:' '},{sourceVersion:'a'.repeat(257)},{items:[]},{items:{}},{items:[null]},
    {items:[one,{...two,id:one.id}]},{items:[one,{...two,field:one.field}]},
    ...[{id:''},{field:'stance'},{field:'body2_topicSentence'},{value:' '},{value:3},
      {value:'a'.repeat(4001)}].map(p=>({items:[{...one,...p}]}))])
    await assert.rejects(apply({...add,...patch}),error('BRAINSTORM_INVALID',400));
  assert.equal(row().version,0);
  row().responses[one.field]='existing';
  await assert.rejects(apply(add),error('FIELD_CONFLICT'));
  row().responses[one.field]='';
  const items=[{...one,value:'v'.repeat(4000)},two,{id:'3',field:'body1_idea2',value:'3'},{id:'4',field:'body2_idea1',value:'4'}];
  const result=await apply({...add,sourceVersion:'a'.repeat(256),items});
  assert.equal(result.imports.length,4);
  assert.deepEqual(row().steps.body1_topic.history,[{feedback:'kept'}]);
  assert.equal(row().steps.body1_topic.status,'revision');
});

test('Swapping confirmed bodies requires confirmation again and protects both edits',async()=>{
 const {apply,read,row,service,save}=await fixture();
 const {token,session}=await service.openLesson3Writing(scope);
 // The unit store creates a new session on open. Populate the replacement explicitly.
 await apply(add);
 await save({stance:'agree'});
 await apply({...confirm,version:2});
 Object.assign(row().steps.body1_topic,{status:'passed',direction:'agree'});
 Object.assign(row().steps.body2_topic,{status:'passed',direction:'disagree'});
 await service.revise(session.ref,token,{action:'swapBodies',baseVersion:3,requestId:'swap'});
 const result=await read();
 assert.equal(result.confirmed,false);
 assert.deepEqual([...result.touched].sort(),['body1_idea1','body1_idea2','body2_idea1','body2_idea2']);
 assert.equal(result.responses.body1_idea2,two.value);
 assert.equal(result.responses.body2_idea1,one.value);
 await assert.rejects(apply({...undo,version:4}),error('IMPORT_CHANGED'));
 assert.deepEqual(await read(),result);
});
test('Checking a fresh session again, handling duplicate requests and overlapping sources',async()=>{
 const {apply,read,row,store,service}=await fixture();
 const original=store.readIdentity;
 store.readIdentity=async key=>({...await original(key),classRef:'other'});
 await assert.rejects(read(),error('WRITING_ENTRY_MISMATCH'));
 store.readIdentity=original;
 await assert.rejects(service.brainstorm({...scope,studentRef:[scope.studentRef]},add),error('WRITING_ENTRY_REQUIRED',403));
 const result=await apply({...add,items:[one]});
 assert.equal(result.lastRequestId,'r1');
 const second={...add,requestId:'r2',version:1,items:[{...two,id:one.id}],sourceId:'another-source'};
 const after=await apply(second);
 assert.equal(after.lastRequestId,'r2');
 assert.deepEqual(await apply({...add,items:[one]}),after);
 assert.equal((await read()).imports.length,2);
 await assert.rejects(apply({...second,sourceVersion:1}),error('REQUEST_ID_CONFLICT'));
 const remaining=await apply({...undo,version:2});
 assert.equal(remaining.responses[one.field],'');
 assert.equal(remaining.responses[two.field],two.value);
 assert.equal(row().jobs.length,0);
});
test('On confirmation each body may rely on a single idea but one missing body prevents it',async()=>{
 const {apply,save,service,row}=await fixture();
 await save({stance:'disagree',body2_topicSentence:'Sentence'});
 await assert.rejects(apply(confirm),error('OUTLINE_INCOMPLETE'));
 await save({body1_idea2:'Only one'});
 assert.equal((await apply({...confirm,version:2})).confirmed,true);
 await save({body1_idea2:''});
 assert.equal(row().brainstorm.confirmed,false);
 assert.equal((await service.readLesson3WritingOutline(scope)).confirmed,undefined);
});
test('Empty or oversized selections, reserved empty cells and precise row identities',async()=>{
 const {apply,row,read}=await fixture();
 await assert.rejects(apply({...add,items:undefined}),error('BRAINSTORM_INVALID',400));
 await apply({...add,items:[one]});
 const item={...two,id:'a',value:one.value};
 await assert.rejects(apply({...undo,items:[one,one,one,one,one]}),error('IMPORT_CHANGED'));
 const next={...add,requestId:'new',version:1};

 await assert.rejects(apply({...next,items:undefined}),error('BRAINSTORM_INVALID',400));
 await apply({...next,items:[item]});
 await assert.rejects(apply({...undo,version:2,items:[{...item,id:one.id}]}),error('IMPORT_CHANGED'));

 row().responses[one.field]='';
 await assert.rejects(apply({...next,version:2,requestId:'next',items:[{...one,id:'new'}]}),error('FIELD_CONFLICT'));
 assert.equal((await read()).version,2);
});
test('Legacy outlines without transfer metadata still read and swap normally',async()=>{
 const {service,row,read}=await fixture();
 const {token,session}=await service.openLesson3Writing(scope);
 const writing=row().writingEntry;
 delete row().writingEntry;
 await assert.rejects(read(),error('WRITING_ENTRY_MISMATCH'));
 row().writingEntry=writing;
 delete row().brainstorm;
 Object.assign(row().responses,{stance:'agree',body1_idea1:'a',body2_idea1:'b'});
 Object.assign(row().steps.body1_topic,{status:'passed',direction:'agree'});
 Object.assign(row().steps.body2_topic,{status:'passed',direction:'disagree'});
 const before=await service.readLesson3WritingOutline(scope);
 assert.equal(before.confirmed,undefined);
 await service.revise(session.ref,token,{action:'swapBodies',baseVersion:0,requestId:'swap'});
 const result=await service.readLesson3WritingOutline(scope);
 assert.equal(result.responses.body1_idea1,'b');
 assert.equal(result.responses.body2_idea1,'a');
 assert.equal(result.confirmed,undefined);
});
import {createApi} from '../src/http.mjs';
import {Readable} from 'node:stream';

// Exercise the real HTTP handler without opening a network listener.
function bridge(service,writingEntryKey='fixture'){
  const server=createApi({service,origins:['https://fixture.invalid'],writingEntryKey});
  const [handler]=server.listeners('request');
  return async (body,{method='POST',headers={},path='brainstorm'}={})=>{
    const request=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{
      url:'/api/handout67/v1/integrations/homework/lesson3/'+path,
      method,headers:{authorization:'Bearer fixture',...headers},socket:{remoteAddress:'127.0.0.1'}
    });
    const response={};
    await handler(request,{
      setHeader(name,value){if(name==='Cache-Control')assert.equal(value,'no-store');},
      writeHead(status){response.status=status;},
      end(value){response.body=JSON.parse(value);}
    });
    return response;
  };
}

test('Brainstorm requires server POST, correct key, no origin and both request parts',async()=>{
  const {service,row}=await fixture(),call=bridge(service),before=structuredClone(row());
  const data={input:scope,command:add};
  const denied={status:403,body:{ok:false,error:'WRITING_ENTRY_REQUIRED'}};
  for(const headers of [{origin:'https://fixture.invalid'},{authorization:'Bearer failure'},{authorization:undefined}])
    assert.deepEqual(await call(data,{headers}),denied);
  assert.deepEqual(await bridge(service,null)(data,{headers:{authorization:'Bearer null'}}),denied);
  for(const options of [{method:'GET'},{path:'brainstorm-extra'}])
    assert.deepEqual(await call(data,options),{status:404,body:{ok:false,error:'NOT_FOUND'}});
  for(const body of [null,{input:scope},{command:add}])
    assert.deepEqual(await call(body),{status:400,body:{ok:false,error:'BRAINSTORM_INVALID'}});
  assert.deepEqual(await call({...data,input:{...scope,contentVersion:2}}),
    {status:404,body:{ok:false,error:'SESSION_NOT_FOUND'}});
  assert.deepEqual(row(),before);
});

test('Brainstorm API returns current ref, version and confirmation after undo, reimport and clearing',async()=>{
  const {service,read,save,row}=await fixture(),call=bridge(service);
  const send=command=>call({input:scope,command});
  const success=async command=>{
    const response=await send(command);
    assert.deepEqual(response,{status:200,body:{ok:true,view:await read()}});
    return response.body.view;
  };
  const initial=await success({op:'read'});
  assert.equal(initial.ref,row().ref);
  assert.equal(initial.confirmed,false);
  assert.equal((await success(add)).version,1);
  assert.equal((await success(undo)).version,2);
  assert.equal((await success(add)).responses[one.field],'');
  const repeated={...add,version:2,requestId:'reimport'};
  const imported=await success(repeated);
  assert.equal(imported.responses[one.field],one.value);
  assert.deepEqual(await success(repeated),imported);
  await save({stance:'agree'});
  const checked=await success({...confirm,version:4});
  assert.equal(checked.confirmed,true);
  assert.equal(checked.version,5);
  const outline=await call(scope,{path:'writing-outline'});
  assert.equal(outline.body.outline.confirmed,true);
  await save({[one.field]:''});
  const cleared=await success({op:'read'});
  assert.equal(cleared.confirmed,false);
  assert.deepEqual(cleared.touched,[one.field]);
  assert.deepEqual(await send({...add,requestId:'overwrite',version:6,items:[one]}),
    {status:409,body:{ok:false,error:'FIELD_CONFLICT'}});
  assert.deepEqual(await success(repeated),cleared);
  assert.equal(row().jobs.length,0);
});

test('Server opens the same lesson 3 entry before the first brainstorm read',async()=>{
  const {service}=await fixture(),call=bridge(service);
  const opened=await call(scope,{path:'open-writing'});
  assert.equal(opened.status,201);
  assert.equal(opened.body.ok,true);
  assert.equal(opened.body.session.activity,'lesson3');
  assert.equal(typeof opened.body.token,'string');
  const read=await call({input:scope,command:{op:'read'}});
  assert.equal(read.status,200);
  assert.equal(read.body.view.ref,opened.body.session.ref);
  assert.equal(read.body.view.version,0);
  assert.equal(read.body.view.confirmed,false);
});
