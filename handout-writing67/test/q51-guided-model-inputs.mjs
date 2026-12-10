import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cases,gradeCases} from './fixtures/q51-guided-rubric.mjs';
import {promptRenderer} from '../src/prompt.mjs';
import {LEGACY_LESSON5} from '../src/lessons.mjs';
import {Q51_GUIDED_SUFFIX} from '../src/writing-practice01-guided-check.mjs';

assert.equal(cases.length,51);
assert.equal(new Set(cases.map(row=>row.id)).size,51);
const readJson=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const rubrics=await readJson('../lesson-rubrics/practice01.json');
const lessons={lesson5:{
  definition:{...LEGACY_LESSON5,classes:['IC101']},
  version:LEGACY_LESSON5.promptVersion,
  rubrics:Object.fromEntries(['topic','b1','b2','a','x','vocab'].map(key=>[key,'Unused Q51 fixture'])),
}};
for (const [activity,rubric] of Object.entries(rubrics)) {
  const definition=await readJson('../lesson-definitions/'+activity+'.json');
  lessons[activity]={...rubric,definition:{...definition,classes:['IC101']}};
}
const directory=await mkdtemp(join(tmpdir(),'q51-rubric-cases-'));
try {
  const registry=join(directory,'registry.json');
  await writeFile(registry,JSON.stringify({version:'handout67-lessons-v1',lessons}));
  const render=await promptRenderer(registry);
  const rows=[];
  for (const row of gradeCases) {
    const {scope:activity,section,input,variant,id,expected,field,fields,reason}=row;
    const pair=section==='q51_pair';
    const ideas=activity==='practice01-ideas';
    const definition=lessons[activity].definition;
    const bodyIndex=pair?0:1;
    const ideaIndex=pair?0:ideas||section.endsWith('_topic')?null:input.content.ideaIndex;
    const responses={stance:input.stance};
    const setBody=(body,values)=>{
      for (const [key,value] of Object.entries(values)) responses['body'+body+'_'+key]=value;
    };
    const setChain=(chain,index)=>{
      setBody(1,{['idea'+index]:chain.idea,['a'+index]:chain.A,['x'+index]:chain.X,['b'+index]:chain.B});
    };
    if (pair) {setBody(1,input.body1);setBody(2,input.body2);}
    else if (ideas) {setBody(1,input.current);}
    else if (ideaIndex===null) {setBody(1,input.content);}
    else {
      const content=input.content;
      setBody(1,{topicSentence:content.topicSentence});
      if (content.approved_si1) setChain(content.approved_si1,1);
      setChain(content,ideaIndex);
    }
    const check=pair?'pair-v2':'body-v2';
    const repetitions=variant>0?1:Math.max(1,(row.repeat??1)-(row.variants?.length??0));
    for (const guided of [false,true]) {
      const snapshot={...definition,responses,bodyIndex,body:bodyIndex,q51Check:check,q51GuidedFeedback:guided,history:[]};
      const job={bodyIndex,ideaIndex,snapshot,kind:'grade',section,promptVersion:lessons[activity].version+(guided?Q51_GUIDED_SUFFIX:'')};
      const prompt=render(job);
      assert.equal(prompt.startsWith('Chu'),guided);
      for (let run=1;run<=repetitions;run++) {
        rows.push({id,variant,run,guided,expected,field,fields,reason,prompt,job:{...job,snapshot:{activity}}});
      }
    }
  }
  assert.equal(rows.length%2,0);
  process.stdout.write(JSON.stringify({total:cases.length,service:cases.filter(row=>!gradeCases.some(call=>call.id===row.id)).map(row=>row.id),rows}));
} finally {
  await rm(directory,{recursive:true});
}
