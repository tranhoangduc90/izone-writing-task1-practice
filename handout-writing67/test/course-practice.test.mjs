import test from 'node:test';
import assert from 'node:assert/strict';
import {coursePractice,practiceActivities} from '../src/course-practice.mjs';

const studentRef='01234567-1234-1234-1234-123456789abc';
const classRef='IC1234',courseId='1234';
const fail=(message,status)=>{throw Object.assign(Error(message),{status})};
const room={classRef,classroomCourseId:courseId,students:[{studentRef}]};
test('course practice follows the live roster and reopens only the exact draft',async()=>{
 const activities=['lesson3','lesson5','lesson7','lesson11','lesson13','lesson15'];
 assert.deepEqual(practiceActivities,activities);
 activities.push('lesson4','lesson6','lesson8');
 const sessions=new Map();let snapshot={classes:[]},change,configured=true;
 const open=coursePractice({fail,read:()=>snapshot,lessonFor:activity=>({activity,classes:configured?[classRef]:[]}),
  makeSession:(t,lesson)=>{assert.equal(t.activity,lesson.activity);return {...t,text:'saved'}},
  store:{open:async(key,initial)=>{
    assert.equal(key,JSON.stringify([initial.activity,classRef,studentRef]));
    if(!sessions.has(key))sessions.set(key,initial);
    if(change)return change(sessions.get(key));
    return sessions.get(key);
  }},project:value=>({value})});
 for(const activity of activities){
  const data={activity,classRef,studentRef,courseId};
  snapshot={classes:[]};
  await assert.rejects(open(data),{message:'STUDENT_OUT_OF_SCOPE',status:403});
  assert.equal(sessions.size,activities.indexOf(activity));
  snapshot={classes:[room]};
  configured=false;
  await assert.rejects(open(data),{message:'STUDENT_OUT_OF_SCOPE',status:403});
  configured=true;
  const {value}=await open(data);
  assert.deepEqual(value,{activity,classRef,studentRef,text:'saved'});
  assert.equal((await open(data)).value,value);
  for(const patch of [{studentRef:'different'},{classRef:'IC5678'},{activity:'other'},{writingEntry:{}}]){
    change=s=>({...s,...patch});
    await assert.rejects(open(data),{message:'WRITING_ENTRY_MISMATCH',status:403});
  }
  change=s=>{snapshot={classes:[]};return s};
  await assert.rejects(open(data),{message:'STUDENT_OUT_OF_SCOPE',status:403});
  change=null;
 }
 assert.equal(sessions.size,9);
 for(const value of [null,{},...['lesson9','lesson10'].map(activity=>({activity,classRef,studentRef,courseId}))]){
  await assert.rejects(open(value),{message:'WRITING_ENTRY_REQUIRED',status:403});
 }
});
