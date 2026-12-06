BEGIN;

ALTER TABLE reading_listening67.cta_automatic_slot
  ADD COLUMN IF NOT EXISTS rate_limit_until timestamptz;

CREATE INDEX IF NOT EXISTS cta_automatic_slot_rate_limit_idx
  ON reading_listening67.cta_automatic_slot (rate_limit_until)
  WHERE rate_limit_until IS NOT NULL;

COMMIT;
