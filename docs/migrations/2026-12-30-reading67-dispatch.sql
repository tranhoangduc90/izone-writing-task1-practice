-- NULL identifies an older submission. Never backfill a live attempt.
ALTER TABLE reading_listening67.web_attempt
  ADD COLUMN IF NOT EXISTS dispatch_budget jsonb;
CREATE TABLE IF NOT EXISTS reading_listening67.web_review_case (
  attempt_id uuid PRIMARY KEY REFERENCES reading_listening67.web_attempt(id),
  job_id uuid NOT NULL UNIQUE REFERENCES reading_listening67.web_job(id),
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS reading_listening67.web_review_alert (
  attempt_id uuid NOT NULL REFERENCES reading_listening67.web_review_case(attempt_id),
  event text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','unknown','sent','resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  receipt text,
  PRIMARY KEY(attempt_id,event)
);

-- A worker rolled back to the older round writer must fail before sending.
CREATE OR REPLACE FUNCTION reading_listening67.require_dispatch_intent()
RETURNS trigger LANGUAGE plpgsql AS $body$
DECLARE budget jsonb; intent jsonb;
BEGIN
  SELECT a.dispatch_budget INTO budget FROM reading_listening67.web_attempt a
    JOIN reading_listening67.web_job j ON j.attempt_id=a.id WHERE j.id=NEW.job_id FOR UPDATE OF a;
  IF budget IS NULL THEN RETURN NEW; END IF;
  intent := budget->'slots'->-1;
  IF NEW.status IS DISTINCT FROM 'calling' OR
     intent IS NULL OR jsonb_array_length(budget->'slots') > 12 OR
     intent->>'callId' IS DISTINCT FROM NEW.call_id::text OR
     intent->>'part' IS DISTINCT FROM NEW.metadata->>'part' OR
     intent->>'promptHash' IS DISTINCT FROM NEW.prompt_hash OR
     budget->>'version' IS DISTINCT FROM NEW.metadata->>'validationVersion' THEN
    RAISE EXCEPTION 'DISPATCH_RESERVATION_REQUIRED';
  END IF;
  RETURN NEW;
END
$body$;
CREATE OR REPLACE TRIGGER reading67_dispatch_intent
BEFORE INSERT ON reading_listening67.web_validation_round
FOR EACH ROW EXECUTE FUNCTION reading_listening67.require_dispatch_intent();
