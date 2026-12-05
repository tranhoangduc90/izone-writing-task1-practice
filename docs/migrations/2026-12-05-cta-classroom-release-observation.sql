BEGIN;
CREATE TABLE IF NOT EXISTS reading_listening67.cta_classroom_release_observation (
  course_id text NOT NULL,
  coursework_id text NOT NULL,
  source_updated_at timestamptz NOT NULL,
  scheduled_at timestamptz,
  source_conflict boolean NOT NULL DEFAULT false,
  template_ids text[] NOT NULL,
  PRIMARY KEY (course_id,coursework_id)
);
REVOKE ALL ON reading_listening67.cta_classroom_release_observation FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON reading_listening67.cta_classroom_release_observation TO reading_listening67_api;
COMMIT;
