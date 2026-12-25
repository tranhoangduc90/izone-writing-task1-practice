// Supplement the paired roster only for independent practice. The server checks
// live membership on each request. Neither a missing pair nor a code is a grant.
export function erpRoom(row){
  return row.classroomCourseId===null&&typeof row.erpPracticeId==='string'&&/^[1-9][0-9]{0,17}$/.test(row.erpPracticeId);
}
export function withPracticeRooms(value,now){
  if(!value?.erpPracticeRooms?.length)return value;
  const rooms=value.erpPracticeRooms.filter(row=>erpRoom(row)&&
    Date.parse(row.practiceObservedAt)<=now&&Date.parse(row.practiceObservedAt)>=now-129600000);
  return {...value,classes:[...value.classes,...rooms]};
}
