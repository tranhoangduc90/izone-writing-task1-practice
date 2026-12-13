import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/reading-listening67/classroom-cta-native-homework.js';

const code='67-reading-the-desolenator';
const version='test-v1', sourceVersion='2026-12-12T14:32:18.445Z';
const event={classroom_course_id:'111',coursework_id:'222',class_name:'IC9999',
  doc_id:'fixtureDoc123456789012345',student_id:'333',submission_id:'444',skip:false};
function setup(overrides={},bad=false) {
  const calls=[];
  const request=async(path, body)=>{
    calls.push([path,body]);
    if(path.endsWith('/register-cta')) throw Error('WEB_UNAVAILABLE');
    if(path.endsWith('/classroom-assignment')) return {ok:true,status:'registered',courseId:'111',courseWorkId:'222',
      className:bad?'IC0000':'IC9999',code,version};
    return {ok:true,status:'verified',assignmentCode:code,version,documentId:event.doc_id,
      entryUrl:'https://example.test/?documentId='+event.doc_id+'&assignmentCode='+code+'&classroomHomework=1&contentVersion='+version};
  };
  const settings={enabled:true,readOnly:false,writeAllScopes:true,writeNotBefore:'2026-12-06T13:00:55.757Z',
    lessons:[{code,route:'/the-desolenator'}],...overrides};
  const adapter=api.createNativeHomeworkCtaAdapter({name:'reading_homework',settings,request});
  const register=api.createScheduledReadingRegistrar({adapter,request});
  return {calls,invoke:(assertOwnership=async()=>{})=>register(event,code,null,{source:{classroom:{sourceVersion}},assertOwnership})};
}
test('new class outside historical owner view uses the registered Classroom copy',async()=>{
  const {calls,invoke}=setup();
  assert.equal((await invoke()).status,'verified');
  assert.deepEqual(calls.map(([p])=>p.split('/').pop()),['classroom-assignment','classroom-copy']);
  assert.equal(calls[0][1].source_version,sourceVersion);
  assert.deepEqual(calls[1][1],{classroom_course_id:'111',coursework_id:'222',doc_id:event.doc_id,student_id:'333',submission_id:'444'});
});
test('stop before copy on class mismatch or lost lease',async()=>{
  for(const bad of [true,false]){
    const {calls,invoke}=setup({},bad);
    await assert.rejects(invoke(async()=>{throw Error('LEASE_LOST')}),bad?/CLASS_MISMATCH/:/LEASE_LOST/);
    assert.equal(calls.length,1);
  }
});
test('no native writes outside the configured rollout', async()=>{
  for(const settings of [{readOnly:true},{writeNotBefore:'2026-12-13T00:00:00.000Z'},
    {excludedCourseIds:['111']},{scopes:[{courseId:'111',courseWorkId:'999'}]}]){
    const {calls,invoke}=setup(settings);
    await assert.rejects(invoke(),/WEB_UNAVAILABLE/);
    assert.equal(calls.length,1);
  }
});
