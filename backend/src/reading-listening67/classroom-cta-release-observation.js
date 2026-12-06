const iso=value=>value==null?null:new Date(value).toISOString();
const order=values=>[...values].sort();

export function createClassroomReleaseObservation({pool}) {
  async function capture({courseId,courseWorkId,sourceVersion,scheduledAt,templateIds}) {
    const expectedVersion=iso(sourceVersion), expectedSchedule=iso(scheduledAt), expectedTemplates=order(templateIds);
    const {rows:[saved]}=await pool.query(
      'INSERT INTO reading_listening67.cta_classroom_release_observation AS previous '+
      '(course_id,coursework_id,source_updated_at,scheduled_at,template_ids) VALUES($1,$2,$3,$4,$5) '+
      'ON CONFLICT(course_id,coursework_id) DO UPDATE SET source_updated_at=EXCLUDED.source_updated_at,'+
      'scheduled_at=EXCLUDED.scheduled_at,template_ids=EXCLUDED.template_ids,'+
      'source_conflict=previous.source_updated_at=EXCLUDED.source_updated_at '+
      'WHERE previous.source_updated_at<EXCLUDED.source_updated_at OR '+
      '(previous.source_updated_at=EXCLUDED.source_updated_at AND '+
      '(previous.source_conflict OR previous.scheduled_at IS DISTINCT FROM EXCLUDED.scheduled_at '+
      'OR previous.template_ids IS DISTINCT FROM EXCLUDED.template_ids)) RETURNING source_conflict',
      [courseId,courseWorkId,expectedVersion,expectedSchedule,expectedTemplates]);
    if(saved?.source_conflict)
      throw Object.assign(Error('CTA_PRACTICE_DRAFT_RELEASE_CONFLICT'),{code:'CTA_PRACTICE_DRAFT_RELEASE_CONFLICT'});
  }

  async function clearIfObserved({courseId,courseWorkId,sourceVersion}) {
    await pool.query(
      'UPDATE reading_listening67.cta_classroom_release_observation AS previous '+
      'SET source_updated_at=$3,scheduled_at=NULL,source_conflict=previous.source_updated_at=$3 '+
      'WHERE course_id=$1 AND coursework_id=$2 AND (previous.source_updated_at<$3 OR '+
      '(previous.source_updated_at=$3 AND previous.scheduled_at IS NOT NULL))',
      [courseId,courseWorkId,iso(sourceVersion)]);
  }

  async function lookup({courseId,courseWorkId,sourceVersion,templateIds}) {
    const {rows:[observed]}=await pool.query(
      'SELECT scheduled_at,template_ids FROM reading_listening67.cta_classroom_release_observation '+
      'WHERE course_id=$1 AND coursework_id=$2 AND NOT source_conflict AND source_updated_at<=$3 AND scheduled_at<=$3',
      [courseId,courseWorkId,sourceVersion]);
    if(!observed||JSON.stringify(observed.template_ids)!==JSON.stringify(order(templateIds)))return null;
    return iso(observed.scheduled_at);
  }

  async function recentlyReleasedCourses(now) {
    const past = new Date(now - 20 * 60_000).toISOString();
    const through = new Date(now).toISOString();
    const {rows} = await pool.query(
      'SELECT DISTINCT course_id FROM reading_listening67.cta_classroom_release_observation '+
      'WHERE NOT source_conflict AND scheduled_at > $1 AND scheduled_at <= $2 ORDER BY course_id',
      [past, through]);
    return rows.map(row => row.course_id);
  }

  return {capture,clearIfObserved,lookup,recentlyReleasedCourses};
}
