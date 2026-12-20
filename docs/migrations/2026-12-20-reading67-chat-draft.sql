CREATE TABLE IF NOT EXISTS reading_listening67.web_share_draft (
 owner_id uuid NOT NULL, course_id text NOT NULL, assignment_code text NOT NULL, content_version text NOT NULL,
 payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,course_id,assignment_code,content_version)
);
