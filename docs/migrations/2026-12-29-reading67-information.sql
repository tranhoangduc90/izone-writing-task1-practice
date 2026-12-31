-- Bản mới chỉ sử dụng với lớp được mở. Giữ nguyên bài và lượt cũ.
CREATE TABLE IF NOT EXISTS reading_listening67.mi2_work (
 owner_id text NOT NULL,course_id text NOT NULL,assignment_code text NOT NULL,content_version text NOT NULL,
 revision integer NOT NULL DEFAULT 0,run_no integer NOT NULL DEFAULT 1,
 body jsonb NOT NULL DEFAULT '{}', history jsonb NOT NULL DEFAULT '[]',
 check_id uuid REFERENCES reading_listening67.web_compression_check(id),
 last_request uuid, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,course_id,assignment_code,content_version)
);
CREATE TABLE IF NOT EXISTS reading_listening67.mi2_event (
 id uuid PRIMARY KEY,owner_id text NOT NULL,course_id text NOT NULL,assignment_code text NOT NULL,content_version text NOT NULL,
 run_no integer NOT NULL,revision integer NOT NULL,kind text NOT NULL,points integer,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,course_id,assignment_code,content_version,revision)
);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='reading67_materials_app') THEN
  GRANT SELECT,INSERT,UPDATE ON reading_listening67.mi2_work TO reading67_materials_app;
  GRANT SELECT,INSERT ON reading_listening67.mi2_event TO reading67_materials_app;
 END IF;
END $$;
