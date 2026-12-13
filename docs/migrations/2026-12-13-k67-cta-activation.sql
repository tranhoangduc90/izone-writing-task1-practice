-- Apply as the existing reading_listening67 schema owner. No migration of source_document or its audit history.
-- The runtime may read but not change the acceleration policy. No rows here confer product access.
CREATE TABLE reading_listening67.cta_activation_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  mode text NOT NULL DEFAULT 'off' CHECK(mode IN ('off','observe','pilot','live')),
  pilot_course_id text CHECK(pilot_course_id ~ '^[1-9][0-9]{0,19}$'),
  pilot_until timestamptz,
  max_copies smallint NOT NULL DEFAULT 2 CHECK(max_copies BETWEEN 1 AND 8),
  CHECK((mode = 'pilot') = (pilot_course_id IS NOT NULL AND pilot_until IS NOT NULL))
);
INSERT INTO reading_listening67.cta_activation_policy DEFAULT VALUES;

CREATE TABLE reading_listening67.cta_activation_checkpoint (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  observed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reading_listening67.cta_activation_work (
  course_id text NOT NULL CHECK(course_id ~ '^[1-9][0-9]{0,19}$'),
  coursework_id text NOT NULL CHECK(coursework_id ~ '^[1-9][0-9]{0,19}$'),
  product text NOT NULL CHECK(product ~ '^[a-z0-9_]{1,50}$'),
  code text NOT NULL CHECK(code ~ '^[a-zA-Z0-9_-]{1,160}$'),
  source_version text NOT NULL,
  content_version text,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  next_check timestamptz,
  expected integer CHECK(expected>=0),
  copies integer CHECK(copies>=0),
  reason text CHECK(reason ~ '^[A-Z0-9_]{1,100}$'),
  run_id uuid NOT NULL,
  PRIMARY KEY(course_id,coursework_id,product,code)
);

-- One immutable hash covers Classroom+work+skill+code+submission+owner+document.
-- The position/version pin changes only after explicit review. No names, URLs, tokens or document IDs.
CREATE TABLE reading_listening67.cta_activation_target (
  target_hash char(64) PRIMARY KEY CHECK(target_hash ~ '^[a-f0-9]{64}$'),
  course_id text NOT NULL, coursework_id text NOT NULL, product text NOT NULL, code text NOT NULL,
  position_hash char(64) CHECK(position_hash ~ '^[a-f0-9]{64}$'),
  pin char(64) NOT NULL CHECK(pin ~ '^[a-f0-9]{64}$'),
  source_version text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  next_check timestamptz,
  verified_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  reason text CHECK(reason ~ '^[A-Z0-9_]{1,100}$'),
  status text NOT NULL CHECK(status IN ('pending','waiting','running','verified','review','unknown','gone')),
  run_id uuid NOT NULL,
  FOREIGN KEY (course_id,coursework_id,product,code)
    REFERENCES reading_listening67.cta_activation_work(course_id,coursework_id,product,code)
);
CREATE INDEX cta_activation_due ON reading_listening67.cta_activation_work(next_check);
CREATE INDEX cta_activation_assignment ON reading_listening67.cta_activation_target(course_id,coursework_id,product,code);

CREATE TABLE reading_listening67.cta_activation_recovery (
  target_hash char(64) NOT NULL CHECK(target_hash ~ '^[a-f0-9]{64}$'),
  course_id text NOT NULL CHECK(course_id ~ '^[1-9][0-9]{0,19}$'),
  coursework_id text NOT NULL CHECK(coursework_id ~ '^[1-9][0-9]{0,19}$'),
  product text NOT NULL, code text NOT NULL, content_version text NOT NULL,
  proof_hash char(64) NOT NULL CHECK(proof_hash ~ '^[a-f0-9]{64}$'),
  checked_at timestamptz NOT NULL,
  PRIMARY KEY(target_hash,proof_hash)
);
REVOKE ALL ON reading_listening67.cta_activation_policy, reading_listening67.cta_activation_checkpoint,
  reading_listening67.cta_activation_work, reading_listening67.cta_activation_target,
  reading_listening67.cta_activation_recovery FROM PUBLIC,reading_listening67_api;
GRANT SELECT ON reading_listening67.cta_activation_policy TO reading_listening67_api;
GRANT SELECT,INSERT,UPDATE ON reading_listening67.cta_activation_checkpoint,
  reading_listening67.cta_activation_work,reading_listening67.cta_activation_target TO reading_listening67_api;
