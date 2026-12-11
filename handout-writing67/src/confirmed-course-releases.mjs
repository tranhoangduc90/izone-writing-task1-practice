import {readFileSync} from 'node:fs';

export const confirmedActivities = ['lesson3','lesson7','lesson11','lesson13','lesson15'];

const googleId = value => typeof value === 'string' && /^[1-9][0-9]{0,17}$/.test(value);

export function readConfirmedCourseReleases(path) {
  const data = JSON.parse(readFileSync(path,'utf8'));
  if (data?.course !== '67' || !Array.isArray(data.releases)) throw Error('HANDOUT67_CONFIRMED_RELEASES_INVALID');
  const keys = new Set();
  for (const row of data.releases) {
    if (!row || !confirmedActivities.includes(row.activity) || !/^IC[0-9]+$/.test(row.classRef) ||
        !googleId(row.classroomCourseId) ||
        !(/^(?:coursework:[1-9][0-9]{0,17}|teacher:[a-zA-Z0-9_-]{8,80})$/.test(row.evidence)) ||
        typeof row.releasedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(row.releasedAt) ||
        !Number.isFinite(Date.parse(row.releasedAt))) throw Error('HANDOUT67_CONFIRMED_RELEASES_INVALID');
    const key = row.activity + ':' + row.classRef;
    if (keys.has(key)) throw Error('HANDOUT67_CONFIRMED_RELEASES_INVALID');
    keys.add(key);
  }
  return data.releases;
}

export function confirmedCourseRoster(snapshot, releases, activity, now = Date.now()) {
  if (!snapshot) return null;
  const released = new Map(releases.filter(row => row.activity === activity && Date.parse(row.releasedAt) <= now)
    .map(row => [row.classRef,row.classroomCourseId]));
  const classes = snapshot.classes.filter(row => row.students.length && released.get(row.classRef) === row.classroomCourseId &&
    released.has(row.classRef));
  const refs = classes.map(row => row.classRef);
  const teachers = snapshot.teachers.map(grant => ({...grant,classes:grant.classes.filter(ref => refs.includes(ref))}))
    .filter(grant => grant.classes.length);
  return {classes,refs,teachers};
}
