import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promptRenderer} from '../src/prompt.mjs';
import {LEGACY_LESSON5} from '../src/lessons.mjs';
import {Q51_GUIDED_SUFFIX} from '../src/writing-practice01-guided-check.mjs';

const read=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));

test('Tách Ý 2 trong nháp khỏi Topic và Check độ sâu, vẫn kiểm khi chọn làm Ý 2',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'writing67-topic-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'registry.json');
  const lessons={lesson5:{definition:{...LEGACY_LESSON5,classes:['IC101']},version:LEGACY_LESSON5.promptVersion,
    rubrics:Object.fromEntries(['topic','b1','b2','a','x','vocab'].map(key=>[key,'Fixture']))}};
  for(const product of ['practice01','practice02']){
    const key=product+'-outline',rubrics=await read('../lesson-rubrics/'+product+'.json');
    const data=await read('../lesson-definitions/'+key+'.json');
    lessons[key]={...rubrics[key],definition:{...data,classes:['IC101']}};
  }
  await writeFile(path,JSON.stringify({version:'handout67-lessons-v1',lessons}));
  const render=await promptRenderer(path);
  for(const activity of ['practice01-outline','practice02-outline']){
    const def=render.lessons[activity];
    const ideaPolicy={depth:activity==='practice01-outline'?[1,2]:[2]};
    for(const b of [1,2]){
      const p='body'+b+'_';
      const responses={[p+'topicSentence']:'Nhận định chung',[p+'idea1']:'Đóng góp chính',[p+'idea2']:'Đóng góp thứ hai'};
      const snapshot={...def,body:b,bodyIndex:b,ideaPolicy,q51GuidedFeedback:true,responses};
      const prompt=(key,ideaIndex)=>render({kind:'grade',section:p+key,bodyIndex:b,ideaIndex,
        promptVersion:def.promptVersion+Q51_GUIDED_SUFFIX,snapshot});
      const topic=prompt('topic',null);
      assert.match(topic,/Đóng góp chính/);
      assert.equal(topic.includes('Đóng góp thứ hai'),!ideaPolicy.depth.includes(b));
      assert.match(prompt('si2',2),/Đóng góp thứ hai/);
      if(ideaPolicy.depth.includes(b)){
        assert.match(topic,/Topic cần bao quát Ý 1/);
        const depth=prompt('depth',1);
        assert.doesNotMatch(depth,/Đóng góp thứ hai/);
        assert.match(depth,/nhận định khái quát/);
        assert.match(depth,/luận điểm độc lập/);
      }
    }
  }
});
