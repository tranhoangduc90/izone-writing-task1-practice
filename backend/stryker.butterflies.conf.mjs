import {readFileSync} from 'node:fs';

// Fail visibly if a refactor invalidates a boundary instead of testing stale line numbers.
function range(file,start,end){
  const lines=readFileSync(file,'utf8').split(/\r?\n/);
  function unique(anchor){
    const matches=lines.flatMap((line,i)=>line.includes(anchor)?[i+1]:[]);
    if(matches.length!==1) throw new Error('Review mutation scope in '+file+' for '+anchor);
    return matches[0];
  }
  const first=unique(start),last=unique(end);
  if(last<first) throw new Error('Reversed mutation scope in '+file);
  return file+':'+first+'-'+last;
}

const progress='src/reading-listening67/butterflies-progress.js';
export default {
  testRunner:'command',
  commandRunner:{command:'node --test test/reading67-butterflies.test.js test/reading67-validation.test.js'},
  coverageAnalysis:'off',
  concurrency:1,
  timeoutMS:5000,
  reporters:['clear-text','json'],
  jsonReporter:{fileName:'test-results/butterflies-mutation.json'},
  ignorePatterns:['.env*','**/.env*','test-results/**','scripts/mutation/**','reading-listening67/**','reading-listening67-test/**','test-support/**','ops/**','integration/**','load/**'],
  mutate:[
    range(progress,'if (evidence.length!==','!evidence.every('),
    range(progress,'const values=q.chunks.map(', "fail('BUTTERFLIES_CONCLUSION_CONFLICT'"),
    range('src/reading-listening67/web-validation-runner.js','if(!tfng||phase!==','state.targetRetries=')
  ]
};
