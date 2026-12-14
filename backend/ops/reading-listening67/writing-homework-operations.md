# Theo dõi Writing Homework khóa 67

Fast Food Lesson 3 dùng chung danh mục và cổng đăng ký với các bài Writing khác. Khi mở dàn ý đang làm, dịch vụ Writing vẫn lấy dữ liệu từ Handout. Khi mở bài đã nộp, hệ thống dùng bản dàn ý đã lưu lúc nộp. Bài đã cấp giữ nguyên mã, phiên bản, liên kết và quyền.

## Hai báo cáo trả lời hai câu hỏi

- Chạy [đối chiếu biên nhận](writing-homework-receipts.sql) với tài khoản chỉ đọc ở cơ sở dữ liệu Writing để đếm lịch sử đăng ký và đích đã cấp. Lọc dòng `hw-writing-67-fast-food` để xem riêng Lesson 3. Cột `failed_with_receipt` là phần đã có biên nhận trong số lỗi, không cộng thêm vào tổng. Một đăng ký lỗi cũ không tự chứng minh có học viên đang bị chặn. Chỉ cho thử lại sau khi xác định được kết quả lần ghi trước.
- Chạy [đối chiếu đích](writing-homework-targets.sql) với tài khoản chỉ đọc của bộ quét để kiểm những nút đã đi qua bộ quét chung. Bảng này có thể chưa có bài cũ. Hai báo cáo có phạm vi giao nhau nên không cộng tổng hai bảng. Khi kiểm link cụ thể cần đọc lại đúng bản Classroom và tài liệu hiện hành.
- Nhật ký mới có `productFamily=writing_homework` và `assignmentCode`. Khi đọc nhật ký cũ, gộp `product=writing_fast_food` vào Writing Homework và giữ mã bài để lọc. Khóa đích, biên nhận và lịch sử tiếp tục dùng tên lưu trữ cũ. Đọc mã cũ của Writing thực chiến 1 (Topic Skills) như mã cùng bài.

## Chuyển giao thức

1. Phát hành dịch vụ Writing hỗ trợ đồng thời lệnh cũ và mới. Cấu hình phạm vi và mốc cho phép ghi của từng bài vẫn độc lập. Kiểm trước bằng lệnh đăng ký có `readOnly=true`, đối chiếu đúng chỉ một mã trên mẫu, đúng lớp, quyền, phiên bản và từng bản đã cấp qua `inspect_writing_copy`. Mẫu không có mã hoặc có dấu hiệu mâu thuẫn cần giữ để rà.
2. Bộ quét chỉ dùng một biến `K67_CTA_WRITING_ROLLOUT`. Mặc định `legacy` giữ giao thức cũ cho Lesson 3. Thử `pilot:<courseId>` trên lớp demo đã kiểm. Tiếp theo dùng `group:25`, `group:50` và `all`. Đây là tỷ lệ phân nhóm theo mã băm, số lớp thực tế có thể khác tỷ lệ đó. Các nhóm chỉ chọn giao thức, không thêm quyền truy cập hay giới hạn những lớp được học.
3. Mỗi lần đổi, chờ hết lượt đang xử lý và kiểm không có hai bộ ghi. Giữ tất cả cờ lịch quét, lược đồ, dữ liệu và quyền hiện có. Xác minh phiên bản đang chạy, kiểm biên nhận, nhiệm vụ tồn và số đích đã cấp sau hai lượt và sau đối soát giờ. Không phát lại lệnh ở giao thức khác khi chưa rõ trạng thái lần trước.
4. Nếu sai chủ, sai phiên bản, ghi trùng hoặc mất dữ liệu, ngừng mở rộng. Đợi hết lượt đang giữ đích. Đối chiếu từng đích chưa rõ bằng khóa cũ trước khi trả biến về nhóm trước hoặc `legacy`. Giữ lớp tương thích ở dịch vụ Writing trong khi còn lệnh dùng giao thức mới. Không phục hồi đè dữ liệu người học.
