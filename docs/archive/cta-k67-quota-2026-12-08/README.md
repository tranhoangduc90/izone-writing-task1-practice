# Phục hồi nguồn lab quota CTA K67 ngày 08/12/2026

Gói lưu dành cho đối chiếu lịch sử. Chỉ áp dụng trên một bản làm việc cách ly. Giữ nguyên mã đang phục vụ.

- Bản vá [postgres-replay.patch](postgres-replay.patch) dùng mốc `19c03dcf6ef5504ec297b78b38cf997a4571ddae`.
  Chạy `git apply --check <bản-vá>` rồi `git apply <bản-vá>` từ gốc bản đã tách.
  Đối chiếu SHA-256 của `docs/archive/cta-k67-quota-2026-12-08/fixture.sql` với `31ff8e318e7a14060547c81e0a2cdb112511b0957fad9eff9e47caaeb1a3d09f`.
- Bản vá [quota-load.patch](quota-load.patch) dùng mốc `19c03dcf6ef5504ec297b78b38cf997a4571ddae`.
  Chạy `git apply --check <bản-vá>` rồi `git apply <bản-vá>` từ gốc bản đã tách.
  Đối chiếu SHA-256 của `backend/src/reading-listening67/classroom-cta-google-quota.js` với `889322a97a8d726601b71ccb17f966aeecff8a8b74088c535f2e32f7e6ca63f5`.

Chỉ dùng fixture SQL trên một PostgreSQL thử riêng, trống và không có dữ liệu sử dụng thật.
