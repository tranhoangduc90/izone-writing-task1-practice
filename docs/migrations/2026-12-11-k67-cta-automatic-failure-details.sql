-- Bounded and sanitized diagnostics for a finished automatic Classroom scan.
ALTER TABLE reading_listening67.cta_automatic_slot
  ADD COLUMN IF NOT EXISTS failure_details jsonb NOT NULL DEFAULT '[]'::jsonb;
