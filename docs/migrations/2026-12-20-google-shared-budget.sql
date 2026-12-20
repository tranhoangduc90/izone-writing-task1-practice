BEGIN;
CREATE TABLE IF NOT EXISTS reading_listening67.google_shared_attempt (
  attempt_id uuid PRIMARY KEY,
  project_key text NOT NULL,
  account_key text NOT NULL,
  service text NOT NULL,
  priority text NOT NULL,
  units integer NOT NULL CHECK(units BETWEEN 1 AND 10000),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision text NOT NULL,
  retry_at timestamptz
);
CREATE INDEX IF NOT EXISTS google_shared_window ON reading_listening67.google_shared_attempt(project_key,observed_at);
CREATE INDEX IF NOT EXISTS google_shared_expiry ON reading_listening67.google_shared_attempt(observed_at);
GRANT SELECT,INSERT,DELETE ON reading_listening67.google_shared_attempt TO reading_listening67_api;
COMMIT;
