const fields=['idea1','idea2'];

export function rememberClears(before,after){
  if(!['lesson5','lesson7','lesson9'].includes(after.activity))return;
  for(const field of fields){
    if(before.responses[field]?.trim()&&!after.responses[field]?.trim()){
      after.clearedIdeas??={};
      after.clearedIdeas[field]=true;
    }
  }
}

// A blank may be a deliberate deletion. Never copy a previous answer into it.
export function canFillIdea(session,field,previous){
  return !session.responses[field]?.trim()&&!session.clearedIdeas?.[field]&&!previous.has(field);
}
