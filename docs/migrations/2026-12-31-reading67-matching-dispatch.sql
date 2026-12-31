-- Chỉ lưu mã gửi, mã băm và biên nhận tối thiểu. Các lượt nén có trước web_attempt.
CREATE TABLE IF NOT EXISTS reading_listening67.matching_dispatch(
 check_id uuid NOT NULL REFERENCES reading_listening67.web_compression_check(id),
 part text NOT NULL, vote smallint NOT NULL CHECK(vote BETWEEN 1 AND 3),
 call_id uuid UNIQUE NOT NULL, prompt_hash text NOT NULL, model text NOT NULL,
 created_at timestamptz DEFAULT now(), receipt jsonb,
 PRIMARY KEY(check_id,part,vote)
);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='reading67_materials_app') THEN
  GRANT SELECT,INSERT,UPDATE(receipt) ON reading_listening67.matching_dispatch TO reading67_materials_app;
 END IF;
END $$;
