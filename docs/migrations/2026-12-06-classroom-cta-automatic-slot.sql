BEGIN;

CREATE TABLE IF NOT EXISTS reading_listening67.cta_automatic_slot (
  slot_at timestamptz PRIMARY KEY,
  run_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'done', 'partial', 'failure')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

GRANT SELECT, INSERT, UPDATE ON reading_listening67.cta_automatic_slot TO reading_listening67_api;

COMMIT;
