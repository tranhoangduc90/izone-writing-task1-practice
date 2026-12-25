import {erpRoom,withPracticeRooms} from './erp-practice-rooms.mjs';
import {readFileSync, statSync} from 'node:fs';

const maxAgeMs = 36 * 60 * 60 * 1000;
const nonempty = value => typeof value === 'string' && !!value.trim();
const unique = values => new Set(values).size === values.length;

export function parseLesson5Roster(value, now = Date.now()) {
  if (value?.course !== '67' || !Array.isArray(value.classes) || !value.classes.length || !Array.isArray(value.teachers)) {
    throw Error('LESSON5_ROSTER_INVALID');
  }
  if (typeof value.observedAt !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value.observedAt)) throw Error('LESSON5_ROSTER_STALE');
  const observed = Date.parse(value.observedAt);
  if (!Number.isFinite(observed) || observed > now || now - observed > maxAgeMs) throw Error('LESSON5_ROSTER_STALE');
  const refs = value.classes.map(row => row.classRef);
  const classroomIds = value.classes.map(row => row.classroomCourseId).filter(id => id != null);
  if (!unique(classroomIds) || classroomIds.some(id => typeof id !== 'string' || !/^[1-9][0-9]{0,17}$/.test(id))) {
    throw Error('LESSON5_ROSTER_INVALID');
  }
  if (!unique(refs) || value.classes.some(row => !nonempty(row.classRef) || !/^IC[0-9]+$/.test(row.classRef) || !nonempty(row.className) ||
    !Array.isArray(row.students) || !unique(row.students.map(person => person.studentRef)) ||
    row.students.some(person => !nonempty(person.studentRef) || !nonempty(person.displayName)))) {
    throw Error('LESSON5_ROSTER_INVALID');
  }
  if (!unique(value.teachers.map(person => person.email)) || value.teachers.some(person =>
    !nonempty(person.email) || person.email !== person.email.toLowerCase() || !nonempty(person.subject) ||
    !Array.isArray(person.classes) || !person.classes.length || person.classes.some(ref => !refs.includes(ref)))) {
    throw Error('LESSON5_ROSTER_INVALID');
  }
  return {observed, refs, teachers: value.teachers, classes: value.classes.map(row => {
    const counts = new Map();
    for (const student of row.students) counts.set(student.displayName, (counts.get(student.displayName) || 0) + 1);
    const seen = new Map();
    const students = row.students.map(student => {
      const name = student.displayName;
      if (counts.get(name) === 1) return student;
      const number = (seen.get(name) || 0) + 1;
      seen.set(name, number);
      return {...student, displayName: `${name} · Học viên ${number}`};
    });
    return {...row, students};
  })};
}

export function createLesson5CourseRoster(path, onError, independent=false) {
  let fileVersion, snapshot, lastError;
  return () => {
    try {
      const stat = statSync(path);
      const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      if (fileVersion !== version) {
        const raw=JSON.parse(readFileSync(path, 'utf8'));
        snapshot = parseLesson5Roster(independent?withPracticeRooms(raw,Date.now()):raw);
        fileVersion = version;
      }
      if (snapshot.observed > Date.now() || Date.now() - snapshot.observed > maxAgeMs) throw Error('LESSON5_ROSTER_STALE');
      lastError = undefined;
      return snapshot;
    } catch (error) {
      const code = error.message === 'LESSON5_ROSTER_STALE' ? error.message : 'LESSON5_ROSTER_UNAVAILABLE';
      if (lastError !== code) onError(code);
      lastError = code;
      return null;
    }
  };
}

export function lesson5TeacherRegistry(registry, snapshot, activity = 'lesson5') {
  if (!snapshot) return registry;
  const accounts = new Map(registry.teachers.map(person => [person.email, person]));
  for (const grant of snapshot.teachers) {
    const current = accounts.get(grant.email);
    if (current && current.subject !== grant.subject) continue;
    const person = current || {email: grant.email, subject: grant.subject, classes: [], displayName: grant.displayName || grant.email};
    accounts.set(grant.email, {...person, lessonClasses: {...person.lessonClasses, [activity]: [
      ...new Set([...(person.lessonClasses?.[activity] || []), ...grant.classes]),
    ]}});
  }
  return {...registry, teachers: [...accounts.values()]};
}

// Apply course-wide delivery only when requested. The configured list still
// identifies historical material; the live feed owns present-day membership.
export function fashionScope(raw,configured,readRoster){
  const refs=(raw||'').split(',').map(s=>s.trim()).filter(Boolean);
  const all=refs.length===1&&refs[0]==='*';
  if(new Set(refs).size!==refs.length||(!all&&refs.some(ref=>!/^IC[0-9]+$/.test(ref)||!configured.includes(ref))))
    throw Error('FASHION_COURSE_SCOPE_INVALID');
  return {enabled:!!refs.length,all,read(){
    if(!refs.length)return null;
    const current=readRoster();
    if(!current)return null;
    const classes=current.classes.filter(row=>all&&erpRoom(row)||(all?validPair(row):refs.includes(row.classRef))&&row.students.length);
    const allowed=new Set(classes.map(row=>row.classRef));
    const teachers=current.teachers.map(grant=>({...grant,classes:grant.classes.filter(ref=>allowed.has(ref))}))
      .filter(grant=>grant.classes.length);
    return {classes,refs:[...allowed],teachers};
  }};
}
const validPair=row=>/^IC[0-9]+$/.test(row.classRef)&&typeof row.classroomCourseId==='string'&&/^[1-9]\d{0,17}$/.test(row.classroomCourseId);

export function useCourseClasses(lesson,readRoster){
  const configured=[...(lesson.classes||[])];
  Object.defineProperty(lesson,'classes',{enumerable:true,get(){
    const current=readRoster();
    if(!current)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
    return [...new Set([...configured,...current.refs])];
  }});
}

export function mergeCourseMembers(snapshot,legacy,configured,active){
  if(!snapshot||!active)throw Object.assign(Error('ROSTER_UNAVAILABLE'),{status:503});
  // Keep static rows for historical classes only. Never bring back a removed
  // student, an empty class or a missing pair by merging an old roster into it.
  const current=new Set(active.refs);
  const historic=legacy.filter(row=>configured.includes(row.classRef)&&!current.has(row.classRef));
  return [...snapshot.classes,...historic];
}
