-- Không sửa phiếu gốc của AI, điểm nối, thời điểm nộp hoặc nháp.
ALTER TABLE reading_listening67.web_compression_check
 ADD COLUMN IF NOT EXISTS manual jsonb NOT NULL DEFAULT '{}'::jsonb;
