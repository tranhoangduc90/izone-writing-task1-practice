import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createService} from '../src/service.mjs';
import {workflowFor} from '../src/workflow.mjs';

test('Lesson 15 sends both viewpoints and four ideas without an agreement level',async()=>{
  const lesson15=JSON.parse(await readFile(new URL('../lesson-definitions/lesson15.json',import.meta.url),'utf8'));
  const input={activity:'lesson15',studentRef:randomUUID(),classRef:'classroom-123',
    assignmentId:'hw-classroom-writing-lesson15-123-456',contentVersion:1};
  const session={...lesson15,...input,writingEntry:input,ref:randomUUID(),version:12};
  const policy=workflowFor(session);
  session.steps=Object.fromEntries(policy.order.map(key=>[key,{status:'passed'}]));
  session.responses=Object.fromEntries(Object.values(policy.fields).flat().map(key=>[key,'filled']));
  const service=createService({lessons:{lesson15},secret:randomUUID(),store:{readIdentity:async()=>session}});
  const read=()=>service.readClassroomGuidedWritingOutline(input);
  delete session.responses.agreementLevel;
  delete session.responses.positionLimit;
  for(const chosen of lesson15.solutionOptions){
    session.responses.chosenSolution=chosen;
    const before=structuredClone(session);
    const result=await read();
    assert.equal(result.approved,true);
    assert.equal(result.responses.chosenSolution,chosen);
    assert.deepEqual(session,before);
    assert.deepEqual(await read(),result);
  }
  session.responses.body2_b2=' ';
  assert.equal((await read()).approved,false);
  session.responses.body2_b2='filled';
  session.steps.body2_si2.status='draft';
  assert.equal((await read()).approved,false);
});
