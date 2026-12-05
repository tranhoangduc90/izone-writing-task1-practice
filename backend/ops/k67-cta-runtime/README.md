# Vận hành backend CTA K67

Service chạy Node 24 với một pool PostgreSQL nghiệp vụ tối đa bốn kết nối, một pool Mapping chỉ đọc tối đa hai kết nối, một nhịp quét và một worker xử lý. Kết nối vào mạng nội bộ ứng dụng. Để cổng 8789 trong mạng đó. Dùng file cấu hình ngoài image qua `K67_CTA_RUNTIME_CONFIG`, gắn các file khóa riêng dưới `/run/k67-cta` để chỉ UID chạy service đọc được. File mẫu ghi đường dẫn và tên máy đích.

Backend quét dưới khóa advisory của phiên PostgreSQL riêng với lease quét n8n. Lịch và lệnh chạy tay của backend tranh cùng một khóa. PostgreSQL nhả khóa khi kết nối mất. Trong giai đoạn hai bên cùng hoạt động, chỉ scope đã trao quyền theo epoch mới được backend phát việc. Dùng `cta_native_slot` và log `scan`/`scan_busy`, nối `parentRunId` với `runId` để tìm đúng lớp, lần phát và biên nhận worker.

Portal dùng API key qua `portal.keyFile` hoặc tự lấy phiên Metabase. Với phiên, bỏ `portal.keyFile` và cấu hình `portal.sessionCredentialsFile` là JSON có `username` và `password` của tài khoản đọc ERP. Chỉ đặt hai trường cần thiết trong file, giới hạn quyền đọc bằng UID của service. Phiên được giữ trong RAM và lấy lại một lần khi Portal trả 401. Mã và số lượt xác thực đi cùng log Portal, dữ liệu xác thực không ghi vào log.

Sau mỗi lớp, scheduler đánh thức worker cùng tiến trình ngay khi đã lưu việc và kết thúc lượt đối soát Speaking của lớp đó. Trang vận hành đánh thức worker sau lượt gửi tay. Worker vẫn kiểm PostgreSQL khi khởi động và có nhịp dự phòng 10 giây để khôi phục việc đã lưu khi mất tín hiệu hoặc khởi động lại. Nếu một nhánh khác đang giữ khóa của đúng Docs, worker trả việc về hàng và nghỉ một giây. Log `worker_deferred` nối với lần nhận qua `runId` và `executionId`.

Áp dụng migration `2026-11-19-k67-cta-native-runtime.sql` trên đúng database CTA Reading/Listening đã có schema. Migration thêm ba bảng và không phân quyền backend sở hữu lớp nào. Runtime đọc quyền sở hữu, vận hành hàng và slot. Nhà vận hành giữ riêng quyền chuyển chủ từng lớp. Với `enabled=false`, `GET /ready` kiểm OAuth đúng tài khoản và quyền đến các bảng. Lượt chỉ đọc dữ liệu Classroom dùng script shadow riêng với role và Google OAuth chỉ đọc.

### Nhận lớp K67 mới

Migration `2026-11-20-k67-cta-scope-enrollment.sql` cài công tắc database ở trạng thái đóng. Cấu hình runtime `autoEnroll=true` cho phép **lượt theo lịch** gọi hàm nhận lớp sau khi Portal xác nhận lớp K67 đang học, Mapping có duy nhất cặp được duyệt và Classroom trả `ACTIVE`. Chỉ bật công tắc bằng tài khoản vận hành sau khi xác minh các workflow CTA cũ đã ngừng, hàng cũ trống và các chủ hiện hành đều là backend. Lượt chạy tay dùng quyền đã cấp cho lớp.

Hàm chỉ có thể thêm cặp mới với epoch 1. Khi course, mã lớp hoặc ERP đã được dùng cho cặp khác, hoặc một scope đang được quay về n8n, hàm trả trạng thái để theo dõi. Runtime ghi log `ownership_enrollment` kèm `runId`, cặp lớp/Classroom, quyết định và epoch. Tra cặp đã nhận trong `cta_native_owner` bằng `enrolled_at` và `enrolled_erp_class_id`. Role ứng dụng được gọi hàm nhưng các cập nhật trực tiếp vào owner và công tắc vẫn thuộc quyền vận hành.

Trước khi trả một phần hoặc toàn cohort về n8n, tắt `cta_native_enrollment_policy.enabled`, commit rồi chốt danh sách owner và lease theo trạng thái mới. Quay về image cũ có thể giữ nguyên migration và các hàng đã cấp. Thực hiện đổi epoch theo từng scope cần trả.

Writing dùng đường nguồn riêng theo migration `2026-11-19-k67-cta-writing-source.sql`. Để `writing.enabled=false` đến lúc đã xác minh registry live, nguồn đúng lớp/bài và intake thật. Khi mở, kết nối registry chỉ có quyền đọc và URL đích lấy từ dịch vụ Writing đang chạy. Đối chiếu receipt riêng. Giữ lượt đối soát native Writing đến khi ca Docs đến muộn được xác minh qua nguồn chung.

Khi Writing chỉ nghe ở loopback VPS1, cấu hình `writing.socketPath` là `/run/k67-cta/writing-intake/intake.sock`. Bind-mount riêng thư mục socket cho runtime CTA theo quyền nhóm của container. Listener riêng trên host chỉ chuyển đúng một path POST đến Writing loopback và giữ Host của API. Runtime gửi khóa intake bằng header hiện hành. Public gateway tiếp tục đóng path nội bộ.

Với role đọc riêng, đặt `writing.useReadonlyView=true` để dùng `cta_shared_k67.assignments`. View chỉ chứa mã bài, phiên bản, lớp ERP và cặp Classroom. Có thể đặt `writing.classCodes` để chỉ gửi từ các lớp đang thử trong khi lượt poll Writing native tiếp tục chạy. Khi bỏ danh sách, lớp được lấy từ nguồn chung và registry hiện hành.

Registry Writing bỏ đúng bản ghi Lesson 5 đang chờ ghép Coursework theo cách registrar native biểu diễn bằng `courseWorkId: null`. Khi Coursework được gắn, lượt quét tiếp theo đọc bản ghi thông thường. Các bản ghi sai định danh khác vẫn báo lỗi `CTA_WRITING_REGISTRY_INVALID`.

## Lịch và đường chạy tay

- `GET /ready` dùng Bearer nội bộ. Trả 200 khi các phụ thuộc khởi động và bảng cần thiết đọc được.
- `POST /manual` dùng Bearer nội bộ. JSON gồm `classCode` và tùy chọn `courseWorkId`. Chỉ lớp do backend sở hữu mới có thể phát việc. Lượt trả kết quả quét và số việc đã đưa vào hàng, kết quả ghi đến sau qua worker.
- `POST /manual-docs/submit` và `POST /manual-docs/status` dùng cùng Bearer nội bộ. JSON nhận tối đa 20 `docId` duy nhất. Kết quả theo từng Doc, gồm tìm nguồn, nguồn mơ hồ, chưa xử lý, đã lên hàng và đã xác minh. Tích hợp nhánh web qua gateway có phiên vận hành. Giữ token trong gateway, ngoài mã Pages. Trang tương thích cũ còn gọi cả hai webhook n8n, cần chuyển cả gửi và kiểm trạng thái.
- `POST /operator/cta/submit` và `POST /operator/cta/status` dùng cùng hợp đồng Docs qua phiên giảng viên IZONE. Khi chuyển trang, cấp khóa consumer SSO `k67-cta` và đặt file JSON danh sách Google subject được vận hành. Chỉ công bố hai path này sau gateway HTTPS. Trang gọi từ origin được duyệt với `credentials: include` và `X-Izone-Csrf: 1`. Giữ `manualPage.enabled=false` cho đến khi xác minh phiên thật và quyền cả hai nút. Log chỉ ghi hành động, số Docs và mã kết quả xác thực.

## Nhiều nút Speaking trong một Docs

Mỗi nút Speaking phải đứng ngay trước một mã bài duy nhất trong cùng ô bảng hoặc cùng vùng văn bản. Có thể xuống dòng trong nhãn. Nút có thể nằm trong bảng con một ô ngay trước mã của thẻ. Khi Docs chứa nhiều mã Speaking, worker xác minh bản sao và chủ Classroom, rồi kiểm từng mã đang mở cho đúng lớp và gắn link vào bài tương ứng qua màn chọn tên của Speaking. Docs một mã tiếp tục dùng lối liên kết bản sao cá nhân hiện hành.

Các bước Reading và Listening ghi và đọc lại trước bước ghi nhiều CTA Speaking. Nếu một vùng Speaking bị thiếu, mơ hồ, bài đóng hoặc đã có URL khác, giữ vùng đó và ghi lỗi riêng trong log `speaking_multi`. Các CTA Speaking hợp lệ khác vẫn được kiểm và ghi. Biên nhận tổng chỉ đạt khi tất cả vùng bắt buộc đã đọc lại đúng. Thử lại sau mất phản hồi sẽ đọc đúng revision và các link đã ghi trước khi quyết định có cần ghi tiếp.

## Chuyển và quay lui

Trước khi nạp cấu hình CTA hoặc đổi khóa ở một dịch vụ đích, đối chiếu sáu cặp khóa caller–receiver. Kiểm từ mạng của caller bằng tuyến đọc hoặc check_only đã xác minh không phát việc. Giữ biên nhận từng tuyến với kết quả khớp và mã phản hồi, bỏ giá trị khóa. Tệp khóa được đọc khi tiến trình khởi động, nên cần đọc lại sau khi nạp.

Nếu registrar từ chối xác thực, worker giữ kết quả lỗi cho tuyến đó. Các sản phẩm độc lập vẫn kiểm quyền và ghi đúng Docs. Nhánh legacy đợi khi cần biên nhận Reading thực chiến. Reading và Listening Homework tạm dừng gọi registrar của chính sản phẩm 15 phút sau lỗi xác thực kết nối rõ ràng. Mã lỗi quyền tài liệu, lỗi DB và lỗi phản hồi chưa rõ tiếp tục dùng đường xử lý hiện hành. Tra `registrar_credentials`, log `product` và biên nhận đọc lại để phân biệt ba tình huống.

Chốt snapshot nguyên trạng từng workflow, revision live, queue và lease theo đúng scope. Chạy QA trên VPS2 với các registrar đúng sản phẩm, kiểm cả ACK, Google readback, lỗi một phần và quyền vào bài. Khi chuyển một lớp, khóa tuyến n8n theo lớp, chờ in-flight cũ kết thúc, đọc lại queue và receipt. Sau đó mới ghi `owner=backend` cho chính khóa Classroom/lớp với epoch mới. Với lớp có bản sao đủ điều kiện, đối chiếu một lượt định kỳ và một lần chạy tay, link và quyền đúng chủ, replay giữ nguyên revision. Mở dần từ IC2353.

Quay lui bằng trạng thái `draining` và epoch tăng. Kiểm writer, job lease và nguồn đang có kết quả chưa xác định, chạy đọc lại đúng Docs trước khi giải quyết. Khôi phục tuyến n8n đã ghim cho phạm vi cần trả lại, đổi quyền về n8n và kiểm một nhịp thật. Giữ biên nhận, Docs đã gắn, lịch sử làm bài và queue. Thao tác thực tế của từng đợt lấy revision/epoch từ preflight ngay lúc thực hiện.
