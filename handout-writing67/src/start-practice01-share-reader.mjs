import {readFile,stat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createPractice01ShareServer} from './writing-practice01-share-transport.mjs';

const keyFile=process.env.HANDOUT67_Q51_SHARE_READER_KEY_FILE;
if(!keyFile||!isAbsolute(keyFile))throw new Error('Q51_SHARE_READER_CONFIG_INVALID');
const keyInfo=await stat(keyFile);
if(!keyInfo.isFile()||keyInfo.size>256||(keyInfo.mode&0o007)!==0)
  throw new Error('Q51_SHARE_READER_CONFIG_INVALID');
const key=(await readFile(keyFile,'utf8')).trim();
const server=createPractice01ShareServer({key});
// The container port is only reachable on the private Handout bridge network.
server.listen(8078,'0.0.0.0',()=>console.log('Q51 private Share reader ready.'));
process.once('SIGTERM',()=>server.close());
