# Nối hội thoại

Sửa thứ tự, biên và kiểm phiên tại chain.template. Giữ mẫu riêng trong source.mjs. Reading nhận mẫu cũ và nối thêm lịch sử SOS. Writing chỉ nhận mẫu cũ. Hai ảnh Docker đóng gói độc lập.

Từ gốc kho chạy node packages/share-chain/sync.mjs để phát hiện lệch. Thêm --write khi chủ ý cập nhật cả hai đầu ra. Kiểm git diff và node --test packages/share-chain/chain.test.mjs backend/test/read-chain.test.js handout-writing67/test/chain.test.mjs. Mỗi dịch vụ giữ phiên bản riêng đến khi kiểm hết bên gọi và đọc lại. Quay lui cả nguồn lẫn đầu ra theo bản đã kiểm.

Một link trả nguyên đối tượng. Nhiều link chỉ trả messages và continuation. Kiểm riêng tệp ở tầng gọi trước khi mở rộng hỗ trợ.
