import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createService, lesson6Progress} from './service.mjs';
import {outlineRelation} from './workflow.mjs';
import {LESSON4_SHARE_POLICY} from './writing-lesson4-share.mjs';
import {LESSON6_SHARE_POLICY} from './writing-lesson6.mjs';
import {FASHION_SHARE_POLICY} from './writing-fashion-homework.mjs';

const ref = '00000000-0000-4000-8000-000000000008';
const secret = 'test fixture only for outline projection';
const now = 1000;
const passed = (fields = {}) => ({status: 'passed', history: [], ...fields});
const part1 = passed({direction: 'disagree', dimensions: ['access', 'exchange']});
const part2 = passed({direction: 'agree', dimensions: ['rapid', 'uncontrolled']});
const l6 = {activity:'lesson6', practice:{status:'accepted',policy:LESSON6_SHARE_POLICY}, responses:{stance:'agree'}};
const cases = [
  ['L3 selects agree in form','lesson3',{}, {stance:'agree'},[passed({direction:'agree'}),passed({direction:'agree'})],'passed','passed'],
  ['L4 accepted and two Checks','lesson4',{status:'accepted',policy:LESSON4_SHARE_POLICY},{},[passed(),passed()],'passed','passed'],
  ['L6 completed',l6.activity,l6.practice,l6.responses,[part1,part2],'passed','passed'],
  ['L6 wrong order',l6.activity,l6.practice,l6.responses,[part2,part1],'order','order'],
  ['L6 missing coverage',l6.activity,l6.practice,l6.responses,[part1,{...part2,dimensions:['rapid']}],'coverage','coverage'],
  ['L6 contradictory paragraphs',l6.activity,l6.practice,l6.responses,[part2,part2],'stance','stance'],
  ['L6 Share still processing',l6.activity,{...l6.practice,status:'processing'},l6.responses,[part1,part2],'waiting','waiting'],
  ['L8 negative match','lesson8',{status:'accepted',policy:FASHION_SHARE_POLICY,stance:'negative'},{},[passed(),passed({fashionStance:'negative'})],'fashion_stance','passed'],
  ['L8 positive match','lesson8',{status:'accepted',policy:FASHION_SHARE_POLICY,stance:'positive'},{},[passed(),passed({fashionStance:'positive'})],'fashion_stance','passed'],
  ['L8 opposite directions','lesson8',{status:'accepted',policy:FASHION_SHARE_POLICY,stance:'negative'},{},[passed(),passed({fashionStance:'positive'})],'fashion_stance','fashion_stance'],
];
for (const [name, activity, practice, responses, [first, second], expectedPublic, expectedStored] of cases) {
  const ident = `${activity === 'lesson3' ? '' : 'writing'+activity.slice(-1)+'-'}${ref}.${now+1000}`;
  const token = `${ident}.${createHmac('sha256',secret).update(ident).digest('base64url')}`;
  const raw = {ref,activity,outlineOnly:true,handoutMode:'two-bodies-v1',jobs:[],practice,responses,steps:{body1_topic:first,body2_topic:second}};
  const store = {read:async()=>raw,readForPoll:async()=>({revision:'fixture',payload:raw})};
  const service = createService({store,secret,clock:()=>now,lessons:{lesson6:{promptVersion:'lesson6-rubric-v2'}}});
  const student = await service.read(ref,token);
  const poll = await service.readForPoll(ref,token);
  const stored = ['lesson6','lesson8'].includes(activity) ? lesson6Progress(raw,practice.policy).relation : outlineRelation(raw);
  assert.equal(stored,expectedStored,name);
  assert.equal(student.relation,expectedPublic,name);
  assert.equal(poll.session.relation,student.relation,name);
  console.log(JSON.stringify({name,student:student.relation,poll:poll.session.relation,stored}));
}
