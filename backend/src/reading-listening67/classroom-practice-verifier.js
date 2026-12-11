import {timingSafeEqual} from 'node:crypto';

const scope=/^[1-9][0-9]{0,19}$/;
const subject=/^[1-9][0-9]{0,39}$/;
const file=/^[A-Za-z0-9_-]{20,200}$/;
const submission=/^[A-Za-z0-9_-]{1,200}$/;
const tab=/^[A-Za-z0-9_.-]{1,120}$/;

export function createPracticeVerifier({products,readers,log=()=>{}}){
  const configured=new Map(Object.entries(products).map(([name,{key,adapter}])=>{
    if(typeof key!=='string'||key.length<32||!adapter?.verifyCopy)throw Error('CTA_PRACTICE_VERIFY_CONFIG_INVALID');
    return [name,{expected:Buffer.from('Bearer '+key),adapter}];
  }));
  return async (req,send,product)=>{
    const config=configured.get(product);
    const supplied=Buffer.from(String(req.headers.authorization||''));
    if(req.method!=='POST'||!config||supplied.length!==config.expected.length||!timingSafeEqual(supplied,config.expected))
      return send(401,{ok:false,error:'CTA_PRACTICE_VERIFY_UNAUTHORIZED'});
    let input;
    try{
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>4096)return send(413,{ok:false,error:'CTA_PRACTICE_VERIFY_INPUT_TOO_LARGE'});
        chunks.push(chunk);
      }
      input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const {target,account}=input??{};
      if(!target||![target.courseId,target.courseWorkId].every(value=>typeof value==='string'&&scope.test(value))||
        !config.adapter.accepts(target.code)||![target.documentId,target.templateDocumentId].every(value=>typeof value==='string'&&file.test(value))||
        typeof target.submissionId!=='string'||!submission.test(target.submissionId)||
        typeof target.tabId!=='string'||!tab.test(target.tabId)||typeof target.googleUserId!=='string'||!subject.test(target.googleUserId)||
        (account!=null&&(account.sub!==target.googleUserId||typeof account.email!=='string'||account.email.length>320||!account.email.includes('@'))))
        return send(400,{ok:false,error:'CTA_PRACTICE_VERIFY_INPUT_INVALID'});
    }catch{
      return send(400,{ok:false,error:'CTA_PRACTICE_VERIFY_INPUT_INVALID'});
    }
    try{
      for(const [index,reader] of readers.entries()){
        try{
          const proof=await config.adapter.verifyCopy(input.target,reader,input.account,{accountIndex:index});
          return send(200,{ok:true,name:proof.name});
        }catch(error){
          if(index+1<readers.length&&['CTA_CLASSROOM_GET_403','CTA_CLASSROOM_GET_404'].includes(error.code))continue;
          throw error;
        }
      }
      throw Error('CTA_PRACTICE_VERIFY_UNAVAILABLE');
    }catch(error){
      const code=/^[A-Z0-9_]{1,100}$/.test(error.code||'')?error.code:'CTA_PRACTICE_VERIFY_UNAVAILABLE';
      const sourceDenied=/^(?:CTA_PRACTICE_(?:COPY_|CODE_|SUBMITTED_|SOURCE_CHANGED|TEMPLATE_INVALID|ERP_REVIEW)|CTA_CLASSROOM_GET_40[34]|CTA_TEMPLATE_HTTP_404)/.test(code);
      log({stage:'practice_verify',product,courseId:input.target.courseId,courseWorkId:input.target.courseWorkId,errorCode:code});
      return send(sourceDenied?403:503,{ok:false,error:code});
    }
  };
}
