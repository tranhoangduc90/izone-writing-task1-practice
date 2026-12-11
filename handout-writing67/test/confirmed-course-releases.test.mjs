import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {confirmedCourseRoster,readConfirmedCourseReleases} from '../src/confirmed-course-releases.mjs';
import {lesson5TeacherRegistry} from '../src/lesson5-course-roster.mjs';

const now=Date.parse('2026-12-11T08:15:00Z');
const old={classRef:'IC1000',classroomCourseId:'111',students:[{studentRef:'fixture-a'}]};
const incoming={classRef:'IC1001',classroomCourseId:'222',students:[{studentRef:'fixture-b'}]};
const teachers=[
  {email:'first@example.test',subject:'a',classes:[old.classRef,incoming.classRef]},
  {email:'other@example.test',subject:'b',classes:[old.classRef]},
];
const approved={activity:'lesson7',classRef:incoming.classRef,classroomCourseId:incoming.classroomCourseId,
  evidence:'coursework:333',releasedAt:'2026-12-11T08:00:00Z'};

test('a confirmed release follows the exact class when roster refreshes and grants only its teacher',()=>{
  assert.deepEqual(confirmedCourseRoster({classes:[old],teachers},[approved],'lesson7',now).refs,[]);
  const roster={classes:[old,incoming],teachers};
  const release=confirmedCourseRoster(roster,[approved],'lesson7',now);
  assert.deepEqual(release.refs,[incoming.classRef]);
  assert.deepEqual(release.classes,[incoming]);
  assert.deepEqual(release.teachers,[{...teachers[0],classes:[incoming.classRef]}]);
  assert.deepEqual(lesson5TeacherRegistry({teachers:[]},release,'lesson7').teachers[0].lessonClasses,
    {lesson7:[incoming.classRef]});
  assert.deepEqual(confirmedCourseRoster(roster,[approved],'lesson9',now).refs,[]);
  assert.deepEqual(confirmedCourseRoster(roster,[approved],'lesson7',now-3600000).refs,[]);
  assert.deepEqual(confirmedCourseRoster(roster,[{...approved,classroomCourseId:'999'}],'lesson7',now).refs,[]);
  assert.deepEqual(confirmedCourseRoster(roster,[],'lesson7',now).refs,[]);
  assert.equal(confirmedCourseRoster(null,[approved],'lesson7',now),null);
});

test('only valid Coursework or teacher evidence can enter the private release file',t=>{
  const dir=mkdtempSync(join(tmpdir(),'handout-confirmed-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'releases.json');
  function write(releases){writeFileSync(path,JSON.stringify({course:'67',releases}));}
  write([approved]);
  assert.deepEqual(readConfirmedCourseReleases(path),[approved]);
  write([{...approved,evidence:'teacher:approved_173'}]);
  assert.equal(readConfirmedCourseReleases(path).length,1);
  for(const invalid of [[approved,approved],[{...approved,evidence:'portal:session-7'}],
    [{...approved,releasedAt:'2026-12-11T08:00:00'}],[{...approved,activity:'lesson9'}]]){
    write(invalid);
    assert.throws(()=>readConfirmedCourseReleases(path),/HANDOUT67_CONFIRMED_RELEASES_INVALID/);
  }
});
