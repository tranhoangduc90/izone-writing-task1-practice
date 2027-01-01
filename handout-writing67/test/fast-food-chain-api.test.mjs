import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {createApi} from '../src/http.mjs'
const upstream='http://localhost/api/handout67/v1',writingEntryKey='local'
const payload={input:{studentRef:'a'},command:{op:'read'}}
const view={ref:'r',version:3}
let written=0
async function api(fastFoodChain,authorization='Bearer local',origin,body=payload){
 const server=createApi({fastFoodChain,writingEntryKey,origins:['local'],service:{brainstorm(i,c){
  written++;assert.deepEqual({input:i,command:c},payload);return view
 }}})
 const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{
  url:'/api/handout67/v1/integrations/homework/lesson3/brainstorm',method:'POST',headers:{authorization,origin},socket:{remoteAddress:'127.0.0.1'}})
 const res={setHeader(){},writeHead(status){this.status=status},end(raw){this.body=JSON.parse(raw)}}
 await server.listeners('request')[0](req,res)
 return res
}
for(const flag of [undefined,false,'true',1]){
 const r=await api(flag);assert.equal(r.status,404);assert.equal(r.body.error,'NOT_FOUND')
}
assert.equal((await api(true,'Bearer wrong')).status,403)
assert.equal((await api(true,'Bearer local','local')).status,403)
for(const body of [{},null,{input:{}},{command:{}}]){
 const r=await api(true,undefined,undefined,body);assert.equal(r.status,400);assert.equal(r.body.error,'BRAINSTORM_INVALID')
}
assert.equal(written,0)
assert.deepEqual((await api(true)).body,{ok:true,view});assert.equal(written,1)
