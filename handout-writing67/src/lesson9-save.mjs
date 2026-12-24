// Use the same class lists as opening the lesson. Do not hold a session
// row lock while waiting for a roster provider.
export async function lesson9SaveCheck(owner, ref, read, roster, fail, snapshot) {
  const inClass = owner === 'writing9-' + ref;
  if (!inClass && owner !== 'writing9-homework-' + ref) return;
  const session = await read(ref);
  if (!session) fail('SESSION_NOT_FOUND',404);
  const {activity,classRef,studentRef}=session;
  if (activity !== 'lesson9' || !classRef || !studentRef) fail('WRITING_ENTRY_MISMATCH',403);
  const revision=snapshot?.();
  function verifyMember(data){
    const room=data?.classes.find(row=>row.classRef===classRef);
    if (!room) fail('LESSON9_ROSTER_PENDING',503);
    if (!room.students.some(row=>row.studentRef===studentRef))
      fail('LESSON9_ROSTER_REMOVED',403);
  }
  if(snapshot) verifyMember(revision);
  for (const lesson of inClass ? ['lesson9','lesson8'] : ['lesson9']) {
    let room;
    try {
      const matches = (await roster(lesson,classRef)).filter(row=>row.classRef===classRef);
      if (matches.length===1) room=matches[0];
    } catch { /* Treat an unreadable list as unknown below. */ }
    if (!Array.isArray(room?.students) || room.students.some(row=>!row?.studentRef)) {
      // A filtered roster may omit an empty class. Only a current, complete
      // snapshot can distinguish confirmed removal from unavailable data.
      if (snapshot) verifyMember(snapshot());
      fail('LESSON9_ROSTER_PENDING',503);
    }
    if (!room.students.some(row=>row.studentRef===studentRef))
      fail('LESSON9_ROSTER_REMOVED',403);
  }
  return current=>{
    if (current.activity!==activity || current.classRef!==classRef || current.studentRef!==studentRef)
      fail('WRITING_ENTRY_MISMATCH',403);
    // The validated course provider reuses the same object until its file
    // changes. Never trust the earlier membership across two snapshots.
    if (!snapshot) return;
    const latest=snapshot();
    if (latest===revision) return;
    verifyMember(latest);
    fail('LESSON9_ROSTER_PENDING',503);
  };
}
