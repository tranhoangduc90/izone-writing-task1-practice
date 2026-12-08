import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { normalizeLesson4Share } from './writing-lesson4-share.mjs';
import { readPractice01PublicShare } from './writing-practice01-share-reader.mjs';

const path = /^\/share\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const digest = value => createHash('sha256').update(value).digest();
const validKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(value);
const error = (code,detail) => Object.assign(new Error(code), {code,...(detail?{shareReadDetail:detail}:{})});
const ATTACHMENT_ONLY = 'FIRST_USER_ATTACHMENT_ONLY';

function response(res,status,body){
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});
  res.end(JSON.stringify(body));
}

export function createPractice01ShareServer({ key, readPublic = readPractice01PublicShare }) {
  if(!validKey(key)) throw error('Q51_SHARE_READER_CONFIG_INVALID');
  const expected = digest('Bearer '+key);
  let reading = 0;
  return createServer(async (req,res)=>{
    const route = path.exec(req.url);
    if (req.method !== 'GET' || !route) return response(res,404,{code:'SHARE_ROUTE_NOT_FOUND'});
    const credential = req.headers.authorization;
    if (typeof credential !== 'string' || !timingSafeEqual(expected,digest(credential)))
      return response(res,403,{code:'SHARE_READER_ACCESS_REQUIRED'});
    if (reading >= 2) return response(res,429,{code:'SHARE_READER_BUSY'});
    reading++;
    try {
      const transcript=await readPublic('https://chatgpt.com'+route[0]);
      response(res,200,transcript);
    } catch (failure) {
      const attachment=failure.shareReadDetail===ATTACHMENT_ONLY;
      response(res,attachment?422:502,{code:attachment?'SHARE_OPENING_ATTACHMENT':'SHARE_READ_FAILED',
        ...(attachment?{detail:ATTACHMENT_ONLY}:{})});
    } finally {
      reading--;
    }
  });
}

export function createPractice01ShareClient({ endpoint, key, fetcher = fetch }) {
  if (endpoint !== 'http://share-reader:8078' || !validKey(key))
    throw error('Q51_SHARE_READER_CONFIG_INVALID');
  return async raw=>{
    const {pathname}=new URL(normalizeLesson4Share(raw));
    const res=await fetcher(endpoint+pathname,{
      headers:{Authorization:'Bearer '+key},
      redirect:'error',signal:AbortSignal.timeout(18_000),
    });
    const payload=await res.json();
    if (!res.ok || !Array.isArray(payload?.messages))
      throw error('SHARE_READ_FAILED',payload?.detail===ATTACHMENT_ONLY?ATTACHMENT_ONLY:undefined);
    return payload;
  };
}
