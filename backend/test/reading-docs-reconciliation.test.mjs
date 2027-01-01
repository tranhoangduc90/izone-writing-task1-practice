import {readingStoragePair} from '../src/reading-listening67/classroom-cta-delivery.mjs';
import {readingDocsLimit} from '../src/reading-listening67/web-homework.js';
import {materialsReceiptKey} from '../src/reading-listening67/web-routes.js';
import assert from 'node:assert/strict';
const mi='67-reading-materials-beyond-concrete-matching-information-nen-cap-1', old='materials-mi-nen-l1-prototype-20261022-v1', v='materials-mi-nen-l1-20261209-v2';
const pre='izone-materials-canteen-20261209-v6';
for(const [c,a,b] of [[mi,old,v],['67-reading-homework-butterflies-britain-tfng','butterflies-tfng-l12-20261027-v1','butterflies-tfng-l12-20261216-v2']]){
 assert.equal(readingStoragePair(c,a,b),true);
 for(const args of [['x',a,b],[c,'x',b],[c,a,'x'],[c,b,a],[c,undefined,b]])assert.equal(readingStoragePair(...args),false);
}
for(const [code,detail,n] of [['HOMEWORK_NOT_FOUND','no_marker',3],['HOMEWORK_NOT_FOUND','no_attachment',8],['DOC_TIMEOUT','no_marker',8],['DOC_TIMEOUT','document_timeout',8]]){
 for(const i of [1,n-1,n,n+1,1069])assert.equal(readingDocsLimit(code,i,detail),i>=n);
}
const user={ownerId:'A',courseId:'C'},draft={runNo:1,graderHash:'pin'},active={content:{code:mi,version:v},grader:{pins:{sha256:'pin'}}};
const key=materialsReceiptKey(user,draft,active,pre);
assert.match(key,/^[0-9a-f]{64}$/);
for(const [u,d,a,p] of [[undefined,draft,active,pre],[{},draft,active,pre],[{ownerId:'A'},draft,active,pre],[user,undefined,active,pre],[user,draft,undefined,pre],[user,draft,active,'x'],[user,draft,{...active,content:{code:'x',version:v}},pre],[user,draft,{...active,content:{code:mi,version:old}},pre],[user,draft,{content:active.content},pre],[user,{...draft,graderHash:'bad'},active,pre],[user,{...draft,graderHash:undefined},{...active,grader:{pins:{}}},pre]])assert.equal(materialsReceiptKey(u,d,a,p),null);
for(const runNo of [-1,0,1.5,'1',null])assert.equal(materialsReceiptKey(user,{...draft,runNo},active,pre),null);
for(const u of [{...user,courseId:'Y'},{...user,ownerId:'B'}])assert.notEqual(materialsReceiptKey(u,draft,active,pre),key);
assert.notEqual(materialsReceiptKey(user,{...draft,runNo:2},active,pre),key);
assert.equal(materialsReceiptKey(user,draft,active,pre),key);
