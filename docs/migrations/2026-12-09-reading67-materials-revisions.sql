-- Null marks a draft saved before the Materials revision rollout.
ALTER TABLE reading_listening67.web_draft
  ADD COLUMN IF NOT EXISTS grader_hash text;
ALTER TABLE reading_listening67.web_draft_archive
  ADD COLUMN IF NOT EXISTS grader_hash text;
