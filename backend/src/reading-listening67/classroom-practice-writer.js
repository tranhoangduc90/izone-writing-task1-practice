import {createHash} from 'node:crypto';
import {executeDocsWrite} from '../google-docs-write/execute.js';

const table='reading_listening67.cta_classroom_practice_attempt';
const fail=code=>{throw Object.assign(Error(code),{code});};

export function createPracticeWriter({pool,accounts,log}){
  async function current(documentId){
    const {rows:[entry]}=await pool.query(
      'SELECT product,binding_id,attempt FROM '+table+' WHERE document_id=$1',[documentId]);
    return entry;
  }

  async function write({product,input,receipt,previous,inspect,reserve,complete,revalidate}){
    const {documentId,tabId,courseId,courseWorkId,code,version,templateDocumentId,googleUserId,submissionId}=input;
    const bindingId=receipt.bindingId;
    const sourceHash=createHash('sha256').update(JSON.stringify([
      product,bindingId,courseId,courseWorkId,code,version,templateDocumentId,googleUserId,submissionId,documentId,tabId,receipt.entryUrl,
    ])).digest('hex');
    if(previous&&(previous.product!==product||previous.binding_id!==bindingId||previous.attempt?.sourceHash!==sourceHash))
      fail('CTA_PRACTICE_WRITE_ATTEMPT_TARGET_CHANGED');

    const attempt=previous?.attempt;
    const boundary=attempt?.boundary??(receipt.status==='reserved'?receipt.boundary:undefined);
    if(attempt&&receipt.boundary!==boundary)fail('CTA_PRACTICE_COPY_RECEIPT_INVALID');

    let patch,armed,completed=receipt;
    async function clear(){
      const {rows:[cleared]}=await pool.query('DELETE FROM '+table+
        ' WHERE document_id=$1 AND product=$2 AND binding_id=$3 AND attempt->>\'sourceHash\'=$4 RETURNING document_id',
        [documentId,product,bindingId,sourceHash]);
      if(!cleared)fail('CTA_PRACTICE_WRITE_ATTEMPT_LOST');
    }
    const result=await executeDocsWrite({product,eventId:bindingId,resultVersion:version,binding:{documentId,tabId}},{
      accounts,log,
      // The scanner already holds the document lock across source checks and reservation.
      withDocumentLock:(_id,action)=>action(),
      verifySource(){},
      loadCurrentProjection:()=>({reconciliation:attempt}),
      assertWriter:revalidate,
      plan(document){
        if(receipt.status==='verified')fail('CTA_PRACTICE_CONFIRMED_LINK_CHANGED');
        patch=inspect(document);
        if(boundary&&patch.boundary!==boundary)fail('CTA_PRACTICE_BOUNDARY_CHANGED');
        return patch;
      },
      verify(document){
        if(typeof document.revisionId!=='string'||!document.revisionId.trim())return false;
        const frame=inspect(document,attempt?.terminators??patch?.terminators);
        const expectedBoundary=boundary??patch?.boundary;
        if(expectedBoundary&&frame.boundary!==expectedBoundary)
          fail('CTA_PRACTICE_BOUNDARY_CHANGED');
        return frame.verified;
      },
      async recordAttempt({accountRole,revisionId}){
        armed=await reserve(patch.boundary,revisionId);
        const {rows:[saved]}=await pool.query('INSERT INTO '+table+
          '(document_id,product,binding_id,attempt) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING RETURNING document_id',
          [documentId,product,bindingId,JSON.stringify({sourceHash,accountRole,revisionId,boundary:patch.boundary,
            terminators:patch.terminators??[]})]);
        if(!saved)fail('CTA_PRACTICE_WRITE_ATTEMPT_EXISTS');
      },
      recordRejection:clear,
      async recordVerified({document}){
        if(receipt.status!=='verified'){
          const frame=inspect(document,attempt?.terminators??patch?.terminators);
          if(!receipt.boundary&&!armed)await reserve(frame.boundary,document.revisionId);
          completed=await complete(frame.boundary,document.revisionId);
        }
        if(attempt||armed)await clear();
      },
    });
    if(!result.readback)return {...receipt,status:'pending'};
    return completed;
  }
  return {current,write};
}
