import {checkPracticeMember} from './practice-member.mjs';
export const practiceActivities=Object.freeze(['lesson3','lesson5','lesson7','lesson11','lesson13','lesson15']);

export function coursePractice({read,lessonFor,store,makeSession,fail,project}){
  return async function open(input){
    if(!practiceActivities.includes(input?.activity)&&!['lesson4','lesson6','lesson8'].includes(input?.activity))fail('WRITING_ENTRY_REQUIRED',403);
    const {activity,...scope}=input;
    const check=()=>checkPracticeMember(scope,read,fail);
    check();
    const {classRef,studentRef}=scope;
    const target={activity,classRef,studentRef};
    const lesson=lessonFor(activity);
    if(!lesson.classes.includes(classRef))fail('STUDENT_OUT_OF_SCOPE',403);
    const session=await store.open(JSON.stringify([activity,classRef,studentRef]),makeSession(target,lesson));
    check();
    if(session.activity!==activity||session.classRef!==classRef||session.studentRef!==studentRef||session.writingEntry)
      fail('WRITING_ENTRY_MISMATCH',403);
    return project(session);
  };
}
