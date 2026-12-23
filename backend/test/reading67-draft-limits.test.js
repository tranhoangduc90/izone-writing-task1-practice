import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import request from 'supertest';
import {createReading67WebRouter} from '../src/reading-listening67/web-routes.js';

function fixture(){
 const saved=[];
 const store={save:async(scope,input)=>{
  assert.equal(scope.ownerId,'fixture');
  saved.push(input.body);
  return {revision:saved.length};
 }};
 const app=express();
 app.use('/api',createReading67WebRouter({store,content:{code:'fixture',version:'v1'},authenticate:async()=>({ownerId:'fixture',courseId:'course'})}));
 const put=value=>request(app).put('/api/draft').set('Content-Type','application/json').send(JSON.stringify(value));
 return {put,saved};
}
const payload=n=>({baseRevision:0,mutationId:randomUUID(),body:{
 answers:{},annotations:Array.from({length:n},(_,i)=>({id:String(i),note:'Ghi chú'})),notes:'',flags:[]
}});

test('Reading homework accepts 300 annotations and rejects 301 without writing another draft',async()=>{
 const {put,saved}=fixture();
 const first=payload(300);
 await put(first).expect(200);
 const next=payload(301);next.baseRevision=1;
 const error=await put(next).expect(400);
 assert.equal(error.body.error,'ANNOTATION_LIMIT');
 assert.deepEqual(saved,[first.body]);
});

test('Reading homework checks UTF-8 bytes of the entire request, independently of note count',async()=>{
 for(const delta of [-1,0,1]){
  const {put,saved}=fixture();
  const value=payload(1);
  const bytes=250*1024+delta;
  value.body.annotations[0].note+='x'.repeat(bytes-Buffer.byteLength(JSON.stringify(value)));
  assert.equal(Buffer.byteLength(JSON.stringify(value)),bytes);
  const r=await put(value).expect(delta>0?413:200);
  if(delta>0)assert.equal(r.body.error,'DRAFT_TOO_LARGE');
  assert.deepEqual(saved,delta>0?[]:[value.body]);
 }
});
