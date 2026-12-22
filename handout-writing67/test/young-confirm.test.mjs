import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createService} from '../src/service.mjs';
import {workflowFor,AGREEMENT_LEVELS} from '../src/workflow.mjs';

test('Lesson 13 requires a position limit only for partial agreement at writing handoff',async()=>{
  const lesson13=JSON.parse(await readFile(new URL('../lesson-definitions/lesson13.json',import.meta.url),'utf8'));
  const input={activity:'lesson13',studentRef:randomUUID(),classRef:'classroom-123',
    assignmentId:'hw-classroom-writing-lesson13-123-456',contentVersion:1};
  const session={...lesson13,...input,writingEntry:input,ref:randomUUID(),version:12};
  const policy=workflowFor(session);
  session.steps=Object.fromEntries(policy.order.map(key=>[key,{status:'passed'}]));
  session.responses=Object.fromEntries(Object.values(policy.fields).flat().map(key=>[key,'filled']));
  const service=createService({lessons:{lesson13},secret:randomUUID(),store:{readIdentity:async()=>session}});
  const read=()=>service.readClassroomGuidedWritingOutline(input);
  for(const [index,level] of AGREEMENT_LEVELS.entries()){
    session.responses.agreementLevel=level;
    session.responses.chosenSolution=lesson13.solutionOptions[index===1?1:0];
    session.responses.positionLimit='';
    const before=structuredClone(session);
    const result=await read();
    assert.equal(result.approved,index!==2,level);
    assert.deepEqual(session,before);
    assert.deepEqual(await read(),result);
  }
  session.responses.positionLimit='Only in small teams';
  assert.equal((await read()).approved,true);
  session.responses.body2_b2=' ';
  assert.equal((await read()).approved,false);
  session.responses.body2_b2='filled';
  session.steps.body2_si2.status='draft';
  assert.equal((await read()).approved,false);
});
