-- Only controlled metadata of the failed step, never a Docs link or API response body.
ALTER TABLE reading_listening67.cta_native_job
  ADD COLUMN IF NOT EXISTS failure_detail jsonb;
