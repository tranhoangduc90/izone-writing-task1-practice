-- Run in each enabled Homework database. The existing binding and outbox stay authoritative for Docs.
BEGIN;

CREATE TABLE IF NOT EXISTS reading_listening67.web_classroom_homework_assignment (
  course_id text NOT NULL CHECK (course_id ~ '^[1-9][0-9]{0,19}$'),
  coursework_id text NOT NULL CHECK (coursework_id ~ '^[1-9][0-9]{0,19}$'),
  assignment_code text NOT NULL,
  content_version text NOT NULL,
  template_document_id text NOT NULL,
  source_version timestamptz NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, coursework_id, assignment_code)
);

CREATE UNIQUE INDEX IF NOT EXISTS web_classroom_homework_document
  ON reading_listening67.web_homework_binding ((target->>'documentId'), assignment_code, content_version)
  WHERE target->>'sourceMode' = 'classroom_homework';

CREATE TABLE IF NOT EXISTS reading_listening67.web_classroom_homework_challenge (
  binding_id uuid NOT NULL REFERENCES reading_listening67.web_homework_binding(id) ON DELETE CASCADE,
  nonce_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (binding_id, nonce_hash)
);

CREATE TABLE IF NOT EXISTS reading_listening67.web_classroom_homework_session (
  token_hash text PRIMARY KEY,
  binding_id uuid NOT NULL REFERENCES reading_listening67.web_homework_binding(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS web_classroom_homework_session_expiry
  ON reading_listening67.web_classroom_homework_session(expires_at);

REVOKE ALL ON reading_listening67.web_classroom_homework_assignment,
  reading_listening67.web_classroom_homework_challenge,
  reading_listening67.web_classroom_homework_session FROM PUBLIC;

-- These services run under app roles, not the owner that applies the migration.
-- Keep the same database and role pairing as each product's startup guard.
DO $$
DECLARE app_role text := CASE current_database()
  WHEN 'reading67_materials_ic2304' THEN 'reading67_materials_app'
  WHEN 'listening_homework67' THEN 'listening_homework67_app'
END;
BEGIN
  IF app_role IS NOT NULL THEN
    EXECUTE format('GRANT SELECT, INSERT ON reading_listening67.web_classroom_homework_assignment TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON reading_listening67.web_classroom_homework_challenge,
      reading_listening67.web_classroom_homework_session TO %I', app_role);
  END IF;
END $$;

COMMIT;
