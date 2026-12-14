# Vận hành lớp mới K67

## Bật theo đợt

1. Chạy migration `2026-12-13-k67-cta-activation.sql` trong transaction của chủ schema trên reading_listening67. Kiểm role API không có quyền cập nhật chính sách hay biên nhận khôi phục.
2. Kiểm phiên bản thật của script khởi động và các module gắn vào container. Đặt K67_CTA_RUNTIME_REVISION theo commit đã kiểm và K67_CTA_ACTIVATION=1. Giữ K67_CTA_GOOGLE_QUOTA_MODE=guard. Không ghi khóa bí mật vào log.
3. Chạy `activation-status.sql` trước và sau mỗi lần đổi. Chủ schema đổi hàng duy nhất trong cta_activation_policy. Mặc định `off`. Đặt `observe` để đối chiếu nguồn. Với `pilot`, đặt pilot_course_id và pilot_until có thời hạn ngắn, đầu tiên chỉ trên lớp QA. Sau khi kiểm bài sinh muộn, tài liệu, cửa vào, quyền và lượt chạy lại, thử một lớp đã đủ điều kiện. Đặt `live` và xóa cả hai trường pilot để đi theo nguồn tự động. max_copies là trần mỗi mã trong lượt ưu tiên. Có tối đa hai bản xử lý đồng thời khi tiến trình dưới 95 MiB.
4. Quyền vẫn do từng sản phẩm xác minh. Tên chỉ có thể loại cặp sai. Phát hiện trong kho Classroom không tự cấp quyền ERP. Bài hẹn giờ vẫn đi theo lịch riêng. Lớp chỉ dùng Classroom có thể đi qua đường đã được cấp. Không nhập một danh sách lớp vận hành mới để bật thêm bài.
5. So theo cặp Classroom, Coursework và mã. Thời gian source_version là lần cập nhật nguồn. first_seen là lúc bộ quét thấy đích lần đầu. Hai mốc đều khác thời điểm học viên mở được bài. Tách nguyên nhân thẻ chờ với thẻ đã xác minh. Trường verified_at chỉ đo lần có biên nhận và đọc lại, không chứng minh đã đăng nhập hay nộp bài.
6. Mất phản hồi ghi thì giữ khóa đích và chỉ đọc lại. Đích đổi chủ, đổi vị trí, đã nộp, có link khác hoặc không thể kiểm chứng phải chuyển cho nhóm sản phẩm. Xác minh tình trạng thực bằng quyền hiện hành. Không đưa tên học viên hay đường dẫn riêng vào báo cáo. Với lỗi chủ hoặc lớp, nhóm mapping kiểm cặp và quyền. Khi một lớp thiếu toàn bộ sau 10 phút hoặc còn bản đủ điều kiện thiếu sau 30 phút, kiểm bảng đích và log activation_scope, activation_inventory, activation_copy theo runId.
7. Quay lui ưu tiên bằng `off` và xóa hai trường pilot. Để quay toàn bộ phiên bản, đợi hết slot đang xử lý và lease hiện hành, khôi phục container trước cùng các mount, cấu hình và mạng. Đọc lại ready, phiên bản, một lượt quét và lịch cũ. Giữ bảng mới, lịch sử, bản đã gắn và dữ liệu học viên. Không đổi trạng thái nguồn cũ để che lỗi.

## Khóa điều phối và khóa ghi
Trên bài ba nút, hai API Homework chờ worker ghi trước khi trả kết quả. Nếu bộ quét giữ khóa ghi suốt lời gọi, worker nhận DOC_DOCUMENT_BUSY, API báo CTA_PENDING và phải đợi một lượt thử nữa. Hai lịch dùng khóa điều phối rl67:cta-dispatch theo Docs và cùng biên nhận theo mã. Worker ghi của Reading, Listening và Writing sở hữu khóa rl67:cta-writer tại thao tác thật. Trước khi bật, xác minh cấu hình Google Docs dùng chung ở cả hai API Homework áp dụng toàn bộ lớp. Mọi đường ghi trực tiếp giữ khóa ghi. Lệnh lấy khóa lồng nhau phải dùng cùng session, tối đa hai session làm việc trong pool bốn kết nối.

Trước mỗi lần ghi kiểm lại vị trí hiện tại và vị trí trong tài liệu khi phát hiện. Với Practice đã có đích, đối soát đúng URL của từng ký tự bằng checkOnly và kiểm lại quyền từ nguồn. Không đặt lại đích sau mất biên nhận. Khi gặp lớp trùng tên, loại riêng bản trùng chỉ khi cùng chủ được xác minh và chưa có học viên, bài đã phát hoặc nháp. Báo cho người quản lý mapping rà lại. Với bộ quét nhỏ, chỉ thêm bản thứ hai khi bộ nhớ tính cho cgroup còn đủ dự phòng và RSS dưới ngưỡng. Kiểm MemoryPeak, OOMKilled và độ trễ qua nhiều lượt.

## Đọc lại và xử lý cảnh báo

- Theo dõi `activation_alert` theo lớp, Coursework, sản phẩm và mã. Một cảnh báo mở được giữ qua restart. `activation_resolved` chỉ xuất hiện sau khi đủ bản, đủ biên nhận đã xác minh, hết lý do chờ. Kiểm mốc 10 phút chưa có link, 15 phút theo tỷ lệ và 30 phút còn thiếu kể từ lúc thấy bản. Nếu nguồn chưa sinh bản, báo chờ riêng. Khi thiếu một mã unsupported, kiểm lại mẫu và registry trước khi mở đường ghi.
- Chạy `activation-status.sql` bằng quyền chỉ đọc. Trước hết kiểm mode và thời điểm checkpoint. Đối chiếu thêm lớp ERP không xuất hiện trong scanner bằng báo cáo của dịch vụ mapping. Hàng khôi phục là lịch sử độc lập. Không cộng hai lần hoặc suy biên nhận thành lượt học viên đã đăng nhập.
- Với Reading và Listening Homework, kiểm chính xác trang, tham số và toàn bộ nhãn. Trang cũ cần chủ ERP được duyệt, API đăng ký cũ ở chế độ chỉ kiểm tra và phản hồi cửa vào khớp lớp, chủ, phiên bản và tài liệu. Đường mới phải có phiên bản đã ghim. Không lấy URL trong Docs làm địa chỉ yêu cầu nội bộ.
- Với Practice, API phải nhận ra chính xác biên nhận đã tồn tại. Nút dùng chung còn phải khớp lớp và chủ ở cửa vào. Chỉ tự đối soát lại `CLASSROOM_PRACTICE_COPY_CONFLICT` có vị trí và phiên bản đã ghim, không chạy writer. Kiểm `activation_reconciled` hoặc `activation_reconciliation_failed`. Sai đích, sai chủ, mất quyền và tín hiệu chưa chắc chắn giữ ở hàng rà soát.
- Hai ca cần PostgreSQL thật được chạy trên dịch vụ cách ly của PR. Dùng dữ liệu giả. Không trỏ bài thử đó vào CSDL vận hành hoặc kho dùng chung vì harness dọn schema của chính nó.

## Học viên đến sau

- Khi ERP mở lớp hoặc cặp ghép hợp lệ lần đầu, kiểm bài mới nhất ngay cả khi Classroom đã có lớp từ trước. Một lớp lạ chỉ xuất hiện trong danh sách của giáo viên không đi vào hàng ưu tiên này.
- Với bài đã nhận, bộ quét lưu một giá trị băm của danh sách mã lượt nộp, người học và tệp đính kèm sau khi sắp xếp. Đổi thứ tự hoặc đổi trạng thái nộp đơn thuần không đánh thức luồng ghi. Khi nâng cấp, đối chiếu số bản hoàn tất ở sổ cũ rồi lấy mốc so sánh. Đổi tệp mà không đổi tổng bản trước mốc này cần lượt đối soát thường.
- Khi đến hạn sau 3 phút, kiểm tối đa 6 bài mỗi lượt theo thứ tự quá hạn, trong ngân sách 18 giây tính từ đầu lượt chuẩn bị. Chỉ đọc danh sách bản, không mở Docs khi so sánh. Nếu thay đổi, đưa đúng bài lên đầu lượt xử lý, kiểm lại nguồn và quyền từng sản phẩm. Hàng bài thông thường và đối soát sâu 6 giờ vẫn chạy. Khi bị giới hạn, tôn trọng Retry-After. Với nhiều bài hoặc quota thấp, thời gian chờ thực có thể dài hơn 3 phút.
- Xem truy vấn cuối trong activation-status.sql, log activation_copy_poll, activation_copy_poll_failed và activation_copy_set_changed. Nếu trễ hơn 2 phút sau hạn, đối chiếu quota, lượt trước và hai lịch dùng chung khóa. Không công bố giá trị băm hoặc thông tin cá nhân.

## Dùng nguồn chung từ 14/12/2026

Mọi sản phẩm cần nhận lớp K67 tự động dùng `mapping.k67_cta_classes` trong mapping_db hoặc bộ đọc chung của k67-cta-runtime. Bài mới của sản phẩm đã tích hợp chỉ cần đăng ký mã với bộ xử lý tương ứng. Không khai báo mảng IC, ID lớp, bản sao truy vấn ghép, hay điều kiện mặc định từ chối lớp chưa biết. Dịch vụ mới chỉ cần quyền SELECT khi phải đọc SQL riêng. Không cấp thêm quyền ghi mapping.

Đầu vào là trạng thái ERP và ghép Classroom đã kiểm. Dùng class_id và course_id làm cặp khóa. class_code để đối chiếu. membership_observed_at là thời điểm nguồn thành viên, không phải thời điểm cho phép ghi. Đọc lỗi hay nguồn cũ thì ghi nguyên nhân và thử lại. Kiểm Google ACTIVE, chủ, bài, giờ mở, danh tính, quyền và phiên bản tại từng thao tác. Lịch hẹn, giáo viên phát riêng, đường Classroom độc lập và quyền cũ phải được giữ. Không dùng view có lịch sử để mở lớp.

Khi thêm sản phẩm, thử một lớp không có trong cấu hình, rồi duyệt cặp, đổi học viên, thu hồi, đổi mã, trùng cặp và khởi động lại. Đối chiếu với [fixture](https://github.com/tranhoangduc90/izone-mapping-database/blob/main/operations/k67-cta/shared-classes.fixture.sql) và cả hai lịch. Chạy kiểm diff và kiểm lượt thật trên lớp QA. Đầu ra cần thấy là một lần gắn đúng mỗi nút, lượt sau không ghi lại. Nếu thiếu, tách lớp chưa đủ nguồn, thiếu quyền, bài chưa giao và Docs chưa sinh.

Cả hai lịch nhận cùng hàm readClasses từ createK67ClassReader. Khi thêm bộ xử lý vào autoAdapters, dùng cùng readClasses và scopeStore của tiến trình. Không truy vấn toàn bộ Portal theo từng sản phẩm. Chỉ lúc nhận quyền xử lý lớp lần đầu mới cần đọc ERP đúng ID và kiểm lại cặp sau khi nhận phản hồi. Thời hạn bằng chứng nhận lớp vẫn là 10 phút.

Lớp mới được dò mỗi 30 phút. Ghép lớp và danh sách người học đã biết được kiểm mỗi 10 phút. Giữ quét bài mỗi phút, hạn so bản 3 phút, Writing 5 phút, lịch chính 15 phút và đối soát phút 55 mỗi giờ. Khi chậm, kiểm lượt khóa chung, quota và trạng thái nguồn trước khi sửa bài. Hai nhịp mới thay cho nhịp 4 phút và mục tiêu phát hiện lớp mới trong 5 phút trước đây.
