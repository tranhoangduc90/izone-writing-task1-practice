import test from 'node:test';
import assert from 'node:assert/strict';
import {erpRoom,withPracticeRooms} from '../src/erp-practice-rooms.mjs';
test('separate the verified ERP feed from old and incomplete roster entries',()=>{
 const now=Date.now(),current={classRef:'IC2000',classroomCourseId:'9999'};
 const base={classRef:'IC2001',classroomCourseId:null,erpPracticeId:'1',practiceObservedAt:new Date(now).toISOString()};
 const fixture={classes:[current],teachers:[]};
 for(const value of [null,undefined,fixture,{...fixture,erpPracticeRooms:[]}])assert.equal(withPracticeRooms(value,now),value);
 for(const patch of [{classroomCourseId:undefined},{classroomCourseId:'123'},{classroomCourseId:false},
   ...['','0','-1','01',1,undefined,'a1','1a','1'.repeat(19)].map(erpPracticeId=>({erpPracticeId}))])
   assert.equal(erpRoom({...base,...patch}),false);
 for(const age of [-1,0,129599999,129600000,129600001,NaN]){
   const room={...base,erpPracticeId:'9'.repeat(18),practiceObservedAt:Number.isNaN(age)?'invalid':new Date(now-age).toISOString()};
   const result=withPracticeRooms({...fixture,erpPracticeRooms:[room,current]},now);
   assert.deepEqual(result.classes,age>=0&&age<=129600000?[current,room]:[current]);
   assert.deepEqual(result.teachers,[]);
 }
 assert.equal(erpRoom(base),true);
 assert.deepEqual(fixture.classes,[current]);
});
