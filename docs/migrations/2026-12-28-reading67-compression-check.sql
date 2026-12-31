-- Một hàng cho mỗi lần AI kiểm nhóm ô nén giữa bài. Không sửa bảng đang có.
-- Tài khoản ứng dụng không có quyền tạo bảng, nên người quản trị chạy tệp này.
CREATE TABLE IF NOT EXISTS reading_listening67.web_compression_check (
 id uuid PRIMARY KEY, owner_id text NOT NULL, course_id text NOT NULL,
 assignment_code text NOT NULL, content_version text NOT NULL, run_no integer NOT NULL,
 group_key text NOT NULL, round integer NOT NULL CHECK(round BETWEEN 1 AND 9),
 retry integer NOT NULL DEFAULT 0 CHECK(retry BETWEEN 0 AND 9),
 request_id uuid NOT NULL, attempt_id uuid REFERENCES reading_listening67.web_attempt(id),
 answers jsonb NOT NULL, carry jsonb NOT NULL DEFAULT '{}',
 status text NOT NULL CHECK(status IN ('queued','processing','done')),
 result jsonb, meta jsonb, lease_token uuid, lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), deadline_at timestamptz NOT NULL,
 started_at timestamptz, finished_at timestamptz,
 UNIQUE(owner_id,course_id,assignment_code,content_version,run_no,group_key,round,retry),
 UNIQUE(owner_id,course_id,assignment_code,content_version,request_id)
);
CREATE INDEX IF NOT EXISTS web_compression_check_open
 ON reading_listening67.web_compression_check(assignment_code,content_version,created_at) WHERE status<>'done';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='reading67_materials_app') THEN
  GRANT SELECT,INSERT,UPDATE ON reading_listening67.web_compression_check TO reading67_materials_app;
 END IF;
END $$;
