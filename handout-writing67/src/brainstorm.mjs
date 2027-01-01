import {validOutlineStance} from './workflow.mjs';

const fields=['body1_idea1','body1_idea2','body2_idea1','body2_idea2'];
const bodies=['body1','body2'];
const section=field=>field.slice(0,5)+'_topic';
const text=value=>typeof value==='string'&&value.trim()!==''&&value.length<=4000;
const revision=value=>Number.isSafeInteger(value)?value>=0:typeof value==='string'&&value.trim()!==''&&value.length<=256;

export function newBrainstorm(){
  return {touched:[],imports:[],confirmed:false,receipts:[]};
}

// Called by ordinary save and body swap inside the same session transaction.
// Editing back to the imported value must never restore eligibility for undo.
export function markOutlineChange(s,field){
  const state=s.brainstorm;
  state.confirmed=false;
  if(fields.includes(field)&&!state.touched.includes(field))state.touched.push(field);
}

function view(s){
  const {touched,imports,confirmed,receipts}=s.brainstorm;
  return structuredClone({ref:s.ref,version:s.version,responses:s.responses,touched,imports,confirmed,
    lockedFields:fields.filter(field=>!editable(s,field)),
    lastRequestId:receipts.at(-1)?.requestId??null});
}

function editable(s,field){
  return ['draft','revision'].includes(s.steps[section(field)]?.status);
}

export function applyBrainstorm(s,command,{id,hash,invalidateIdeaCheck,fail}){
  if(command?.op==='read')return view(s);
  const {op,version,requestId,sourceId,sourceVersion,items}=command??{};
  if(!['import','undo','confirm'].includes(op)||!id(requestId)||!Number.isSafeInteger(version))
    fail('BRAINSTORM_INVALID');
  if(op!=='confirm'&&(!id(sourceId)||!revision(sourceVersion)))fail('BRAINSTORM_INVALID');
  const state=s.brainstorm;
  const signature=hash([op,version,sourceId,sourceVersion,items]);
  const receipt=state.receipts.find(r=>r.requestId===requestId);
  if(receipt){
    if(receipt.signature!==signature)fail('REQUEST_ID_CONFLICT',409);
    return view(s);
  }
  if(version!==s.version)fail('VERSION_CONFLICT',409);
  if(s.locked||s.readOnly||s.submitted||s.returned)fail('FIELD_LOCKED',409);
  if(op==='confirm'){
    if(!validOutlineStance(s,s.responses.stance)||
      !bodies.every(body=>['topicSentence','idea1','idea2'].some(key=>text(s.responses[body+'_'+key]))))
      fail('OUTLINE_INCOMPLETE',409);
    state.confirmed=true;
  }else{
    const sameSource=row=>row.sourceId===sourceId&&row.sourceVersion===sourceVersion;
    const selected=op==='undo'&&items===undefined
      ?state.imports.filter(row=>sameSource(row)&&!state.touched.includes(row.field))
      :items;
    if(!Array.isArray(selected)||!selected.length||selected.length>fields.length)
      fail(op==='undo'?'IMPORT_CHANGED':'BRAINSTORM_INVALID',op==='undo'?409:400);
    const ids=new Set(),targets=new Set();
    for(const row of selected){
      if(!id(row?.id)||!fields.includes(row.field)||ids.has(row.id)||targets.has(row.field))
        fail('BRAINSTORM_INVALID');
      ids.add(row.id);
      targets.add(row.field);
      const field=row.field;
      if(!editable(s,field))fail('FIELD_LOCKED',409);
      if(op==='import'){
        if(!text(row.value))fail('BRAINSTORM_INVALID');
        if(s.responses[field]!==''||state.touched.includes(field)||
          state.imports.some(old=>old.field===field||old.sourceId===sourceId&&old.id===row.id))
          fail('FIELD_CONFLICT',409);
      }else{
        const old=state.imports.find(entry=>sameSource(entry)&&entry.field===field&&entry.id===row.id);
        if(!old||state.touched.includes(field)||s.responses[field]!==old.value)fail('IMPORT_CHANGED',409);
      }
    }
    for(const {id:itemId,field,value} of selected){
      invalidateIdeaCheck(s,section(field),'content_changed');
      if(op==='import'){
        s.responses[field]=value;
        state.imports.push({id:itemId,field,value,sourceId,sourceVersion});
      }else{
        s.responses[field]='';
        state.imports=state.imports.filter(entry=>entry.field!==field);
      }
    }
    state.confirmed=false;
  }
  s.version++;
  state.receipts.push({requestId,signature});
  if(state.receipts.length>200)state.receipts.shift();
  return view(s);
}
