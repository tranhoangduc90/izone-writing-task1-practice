import assert from 'node:assert/strict';
import {createTeacher} from './teacher.mjs';
import {LESSON6_SHARE_POLICY} from './writing-lesson6.mjs';
import {FASHION_SHARE_POLICY} from './writing-fashion-homework.mjs';
const ref = '00000000-0000-4000-8000-000000000008';
const classRef = 'IC9998';
const studentRef = 'fixture-student';
const actor = {email:'teacher@example.test', classes:[classRef]};
const lessons = {lesson6:{sharePolicy:LESSON6_SHARE_POLICY},lesson8:{sharePolicy:FASHION_SHARE_POLICY}};
const passed = (fields = {}) => ({status:'passed', history:[], ...fields});
for (const activity of ['lesson6','lesson8']) {
  const raw = {ref,activity,classRef,studentRef,outlineOnly:true,handoutMode:'two-bodies-v1',jobs:[],responses:{stance:'agree'},
    writingEntry:{contentVersion:1,assignmentId:`hw-k67-writing-${activity}-9998`},
    practice:{status:'accepted',policy:lessons[activity].sharePolicy,stance:'negative'},steps:{
      body1_topic:passed({direction:'disagree',dimensions:['access','exchange']}),
      body2_topic:passed({direction:'agree',dimensions:['rapid','uncontrolled'],fashionStance:'negative'}),
    }};
  const teacher = createTeacher({store:{read:async()=>raw},roster:async()=>[{classRef,students:[{studentRef,displayName:'Fixture'}]}],lessons,
    secret:'synthetic teacher fixture only for this lesson'});
  const detail = await teacher.detail(actor,ref);
  const readOnly = activity==='lesson6' ? await teacher.homeworkOutline(actor,ref,activity) : null;
  assert.equal(detail.relation,'waiting');
  assert.equal(detail.completed,false);
  if (readOnly) assert.equal(readOnly.completed,true);
  console.log(JSON.stringify({activity,detailRelation:detail.relation,detailComplete:detail.completed,dashboard:detail.dashboard.complete,dedicatedOutline:readOnly?.relation??null}));
}
