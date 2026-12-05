BEGIN;
CREATE TABLE IF NOT EXISTS reading_listening67.cta_classroom_practice_attempt (
  document_id text PRIMARY KEY,
  product text NOT NULL CHECK (product IN ('reading_practice','listening_practice')),
  binding_id uuid NOT NULL,
  attempt jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON reading_listening67.cta_classroom_practice_attempt FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON reading_listening67.cta_classroom_practice_attempt TO reading_listening67_api;
COMMIT;
