// Called only after the trusted bridge verifies the account. No Docs required.
export function checkPracticeMember(input,read,fail){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||
    typeof input.classRef!=='string'||!/^IC[0-9]+$/.test(input.classRef)||
    typeof input.studentRef!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.studentRef)||
    !(input.courseId===null||typeof input.courseId==='string'&&/^[1-9][0-9]{0,17}$/.test(input.courseId)))
    fail('WRITING_ENTRY_MISMATCH',403);
  const snapshot=read?.();
  if(!snapshot)fail('ROSTER_UNAVAILABLE',503);
  const rooms=snapshot.classes.filter(row=>row.classRef===input.classRef);
  if(rooms.length!==1||(rooms[0].classroomCourseId??null)!==input.courseId||
    rooms[0].students.filter(row=>row.studentRef===input.studentRef).length!==1)
    fail('STUDENT_OUT_OF_SCOPE',403);
}
