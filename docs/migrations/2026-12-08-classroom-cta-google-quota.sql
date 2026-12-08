BEGIN;

CREATE TABLE IF NOT EXISTS reading_listening67.cta_google_quota_state (
  scope_key text PRIMARY KEY,
  blocked_until timestamptz,
  requests_ms bigint[] NOT NULL DEFAULT '{}',
  background_ms bigint[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS reading_listening67.cta_google_quota_retry (
  course_id text NOT NULL CHECK (course_id ~ '^[1-9][0-9]{0,19}$'),
  coursework_id text NOT NULL CHECK (coursework_id = '' OR coursework_id ~ '^[1-9][0-9]{0,19}$'),
  next_at timestamptz NOT NULL,
  PRIMARY KEY (course_id, coursework_id)
);
CREATE INDEX IF NOT EXISTS cta_google_quota_retry_due_idx
  ON reading_listening67.cta_google_quota_retry(next_at);

GRANT SELECT, INSERT, UPDATE ON reading_listening67.cta_google_quota_state TO reading_listening67_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON reading_listening67.cta_google_quota_retry TO reading_listening67_api;

COMMIT;
