import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPracticeMember as check} from '../src/practice-member.mjs';
const studentRef='a1234567-89ab-cdef-a123-0123456789AB';
const input={classRef:'IC1234',studentRef,courseId:'72345'};
const room={classRef:input.classRef,classroomCourseId:input.courseId,students:[{studentRef},{studentRef:'other'}]};
const fail=(message,status)=>{throw Object.assign(Error(message),{status});};
const run=(x,classes=[room])=>check(x,()=>({classes}),fail);
test('membership must be unique and current',()=>{
 run(input,[{...room,classRef:'IC5678'},room]);
 for(const classes of [[],[room,room],[{...room,classRef:'IC5678'}],[{...room,students:[]}],[{...room,students:[{studentRef:'other'}]}],[{...room,students:[{studentRef},{studentRef}]}]])
   assert.throws(()=>run(input,classes),{message:'STUDENT_OUT_OF_SCOPE',status:403});
 for(const read of [undefined,()=>null])assert.throws(()=>check(input,read,fail),{message:'ROSTER_UNAVAILABLE',status:503});
});
test('course is optional only for a class without a pairing',()=>{
 for(const courseId of [null,'1','123456789012345678']){
   const paired={...room,classroomCourseId:courseId??undefined};
   run({...input,courseId},[paired]);
   assert.throws(()=>run(input,[paired]),{message:'STUDENT_OUT_OF_SCOPE',status:403});
   assert.throws(()=>run({...input,courseId}),{message:'STUDENT_OUT_OF_SCOPE',status:403});
 }
});
test('refuse malformed scope even before resolving roster',()=>{
 const bad=x=>assert.throws(()=>check(x,undefined,fail),{message:'WRITING_ENTRY_MISMATCH',status:403});
 bad(Object.assign(()=>{},input));
 for(const x of [null,undefined,[],[1,2,3],false,'abc',{},room,{...input,assignmentId:'other'}])bad(x);
 for(const classRef of ['IC','C1','IC1x','xIC1','IC-1',['IC1'],null])bad({...input,classRef});
 for(const id of ['bad',studentRef.slice(1),studentRef+'a','0'+studentRef,studentRef.replace('a','g'),[studentRef],studentRef.replace('-89ab',''),studentRef.replace('-89ab','-89ab-89ab'),studentRef.replace('-89ab','-89a')])bad({...input,studentRef:id});
 for(const courseId of [0,1,'','0','01','1x','x1','1234567890123456789',undefined,['1']])bad({...input,courseId});
});
