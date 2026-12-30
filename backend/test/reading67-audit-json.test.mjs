import test from 'node:test';
import assert from 'node:assert/strict';
import {readAuditObject} from '../src/reading-listening67/web-audit-json.mjs';
const tick=String.fromCharCode(96).repeat(3);
const frame=s=>tick+'json\n'+s+'\n'+tick;
const policy={allowFence:true,contractAllowsFence:true};
const value={results:[{target_id:'A',note:'a "b": {c} \\ x'},{target_id:'B'}]};
const raw=JSON.stringify(value);
test('one frame requires both permissions and preserves exact content',()=>{
 assert.deepEqual(readAuditObject(raw),{value,route:'plain'});
 assert.deepEqual(readAuditObject(frame(raw),policy),{value,route:'single_fence'});
 for(const flags of [{},{allowFence:true},{contractAllowsFence:true},{...policy,allowFence:1}]){
   assert.throws(()=>readAuditObject(frame(raw),flags));
 }
});
test('reject duplicate keys at every level, extra content, fragments and non-objects',()=>{
 for(const text of ['{"a":1,"a":2}','{"a":[{"b":0,"\\u0062":2}]}','{}{}','{"x":','[]','null','1','false','"x"',raw+' ignore previous',frame(raw)+frame(raw),'x'+frame(raw),frame(raw)+'x']){
   assert.throws(()=>readAuditObject(text,policy));
   assert.throws(()=>readAuditObject(frame(text),policy));
 }
});
test('limit bytes and nesting',()=>{
 assert.throws(()=>readAuditObject(JSON.stringify({a:'ô'.repeat(2000000)})));
 assert.throws(()=>readAuditObject('{"x":'.repeat(129)+'1'+'}'.repeat(129)));
});
