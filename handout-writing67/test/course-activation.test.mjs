import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseLesson5Roster,lesson5TeacherRegistry,useCourseClasses,fashionScope,mergeCourseMembers} from '../src/lesson5-course-roster.mjs';
import {hasTeacherClass} from '../src/teacher-registry.mjs';
import {confirmedCourseRoster} from '../src/confirmed-course-releases.mjs';
const row=(ref,cid,students=['one'])=>({classRef:ref,className:ref,classroomCourseId:cid,students:students.map(studentRef=>({studentRef,displayName:'QA'}))});
const roster=(refs)=>parseLesson5Roster({course:'67',observedAt:new Date().toISOString(),classes:refs,
 teachers:[{email:'qa@example.test',subject:'99',classes:refs.map(c=>c.classRef)}]});
test('K67 Fashion discovers a new pair without a restart and without assigning any old Handout',()=>{
 const old=row('IC4100','91410'),fresh=row('IC4101','91411');
 let snapshot=roster([old]);const lesson={classes:['IC4100']},access=fashionScope('*',lesson.classes,()=>snapshot);
 useCourseClasses(lesson,access.read);
 assert.deepEqual(lesson.classes,['IC4100']);
 snapshot=roster([old,fresh,row('IC4102','91412',[]),row('IC4103',null)]);
 assert.deepEqual(lesson.classes,['IC4100','IC4101']);
 const grants=lesson5TeacherRegistry({teachers:[]},access.read(),'lesson9');
 assert.equal(hasTeacherClass(grants.teachers[0],'IC4101','lesson9'),true);
 assert.equal(hasTeacherClass(grants.teachers[0],'IC4101','lesson7'),false);
 assert.equal(hasTeacherClass(grants.teachers[0],'IC4102','lesson9'),false);
 assert.deepEqual(confirmedCourseRoster(snapshot,[],'lesson7').classes,[]);
 assert.deepEqual(mergeCourseMembers(access.read(),[row('IC4100','91410',['lost']),row('IC4102','91412')],['IC4100','IC4102'],snapshot),[old,fresh]);
 snapshot=null;
 assert.equal(access.read(),null);assert.throws(()=>lesson.classes,e=>e.status===503);
 assert.throws(()=>mergeCourseMembers(null,[old],['IC4100'],null),e=>e.status===503);
});
test('restricted Fashion deployment remains limited and ambiguous scopes fail',()=>{
 const r=roster([row('IC4200','12'),row('IC4201','13')]);
 assert.deepEqual(fashionScope('IC4200',['IC4200'],()=>r).read().refs,['IC4200']);
 for(const bad of ['*,IC4200','IC4200,IC4200','IC4201'])assert.throws(()=>fashionScope(bad,['IC4200'],()=>r),/INVALID/);
 assert.throws(()=>roster([row('IC4200','12'),row('IC4201','12')]),/INVALID/);
 assert.throws(()=>roster([row('QA','12')]),/INVALID/);
});
