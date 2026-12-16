-- Additive only. No change to existing Reading drafts, scores, jobs or Classroom bindings.
CREATE TABLE IF NOT EXISTS reading_listening67.web_butterflies_progress (
  owner_id text NOT NULL,
  course_id text NOT NULL,
  assignment_code text NOT NULL,
  content_version text NOT NULL,
  pre_version text NOT NULL,
  run_no integer NOT NULL CHECK (run_no > 0),
  authority_class text,
  supported boolean NOT NULL,
  entered boolean NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  view_revision integer NOT NULL DEFAULT 0,
  reading_view jsonb NOT NULL DEFAULT '{}'::jsonb,
  receipts jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_opened timestamptz NOT NULL DEFAULT now(),
  pre_completed timestamptz,
  main_opened timestamptz,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id,course_id,assignment_code,content_version,pre_version)
);
