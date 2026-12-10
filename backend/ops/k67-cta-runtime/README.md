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

### Fast Food tự nhận theo Classroom

Cấu hình thêm `writing.autoFastFood` khi đã có đường nội bộ Writing và kho quyền riêng của Writing được kiểm. Bắt đầu bằng `readOnly: true` và danh sách `scopes` gồm đúng cặp `courseId` và `courseWorkId` dạng chuỗi. Lượt chỉ đọc xác minh mẫu và đếm bản sao, không tạo đăng ký hay gửi việc ghi Docs. Đối chiếu kết quả với registry, hyperlink và biên nhận hiện hành.

Khi thử ghi một bài, giữ đúng một cặp trong `scopes` và đặt `readOnly: false`. Bỏ trống `scopes` chỉ bật ghi diện rộng khi `writeAllScopes: true`. Đặt các ID Classroom QA trong `excludedCourseIds` của cấu hình production để dùng kho QA riêng. Một ID bị loại không thể đồng thời nằm trong danh sách thử ghi.

Lượt lịch nhận danh sách lớp `ACTIVE` của tài khoản có quyền giáo viên, đọc Coursework đã giao và mẫu đặt ở chế độ tạo bản sao. Tài khoản đọc thứ hai chỉ dùng trong quyền đã xác minh. Một phạm vi phân trang đọc trọn dưới cùng tài khoản. Bài Fast Food cần mã đứng riêng và nút Writing hợp lệ. Khóa đăng ký gồm lớp Classroom, bài giao và mã. Mẫu dùng chung, đích mơ hồ, tài khoản sai hoặc mapping đã duyệt nhưng xung đột được giữ để đối soát.

Tra `automatic_classroom_scan`, `automatic_classroom_assignment` và `automatic_classroom_copy` theo `runId`. Log tóm tắt số lớp, bài, bản hoãn, thời gian và trạng thái. Mã băm nguồn là 24 ký tự đầu của SHA-256 trên JSON array [ID Docs, ID lớp Classroom, ID Coursework, ID bản nộp]. Nối mã này với biên nhận Writer để tìm đúng nút mà không đưa dữ liệu học viên vào log.

Mỗi log bài giao có số bản nộp đã đọc (`submissions`), số bản nộp chưa có Docs cá nhân (`waitingForDocs`), số bản nộp chỉ đính kèm Docs mẫu (`attachedTemplateOnly`) và số bản sao được kiểm trong nhịp (`attemptedCopies`). Các tổng ở log lượt quét tính theo CTA nên một bản nộp có hai CTA đóng góp vào hai kết quả. Ca chỉ đính kèm mẫu cần đối soát. Bản nộp chưa có Docs được đọc lại theo vòng quét. Muốn kết luận một nút đã gắn đúng hoặc còn thiếu link, dùng biên nhận đọc lại của đúng sản phẩm.

Nếu lớp được đọc qua tài khoản Classroom thứ hai, cấu hình `classroomFallbackDocsOAuthFile` cùng `classroomFallbackOAuthFile` để đọc mẫu bằng đúng tài khoản đã xác minh. Chỉ bộ đọc mẫu dùng credential Docs thứ hai. Cache tách theo tài khoản đọc Classroom. Mẫu trả 403 hoặc 404 được đọc lại đúng ID bằng quyền Docs còn lại nếu đã cấu hình. Mẫu chỉ xem vẫn được nhận khi Google trả đúng nội dung đã chấp nhận. Revision bắt buộc ở tuyến ghi lên bản cá nhân. Log ghi riêng `accountIndex` và `templateAccountIndex`. Các bước xác minh và ghi của từng sản phẩm tiếp tục cần quyền đúng nguồn trên chính Docs cá nhân. Grant Classroom dự phòng cần quyền xem lớp, bài giao, bản nộp, roster và email Classroom, kèm metadata Drive để kiểm đúng tài khoản. Grant đọc Docs cần documents.readonly và drive.metadata.readonly. Có thể dùng chung một grant đọc đúng các quyền này. Bộ quét từ chối quyền ngoài danh sách đọc cho nguồn dự phòng, kể cả quyền ghi dùng cho writer. Kiểm lại scope và danh tính khi làm mới token.

Để quay lui, gỡ cấu hình tự nhận Fast Food ở scheduler rồi chờ lượt lịch đang chạy và việc đã phát sang Writing kết thúc. Với việc chưa rõ kết quả ghi, đọc lại Docs và biên nhận trước khi quyết định thử lại. Quyền mở bài và các đăng ký hiện hành còn trong kho Writing. Chỉ phục hồi một link đã ghi sai sau khi đối chiếu revision, tab và nội dung nút theo chính biên nhận.

Tuyến tự nhận theo mã chạy theo nhịp một phút, tối đa 12 lớp mỗi lượt. Áp dụng migration 2026-12-06-classroom-cta-automatic-slot trước khi bật tuyến này. Hai lịch lưu biên nhận riêng và dùng chung khóa bộ lập lịch hiện hành. Lịch K67 giữ slot 15 phút và kiểm lại sau tối đa 10 giây nếu slot đang bận. Lỗi giới hạn Google dừng lượt tự nhận và lùi nhịp đó ba phút. Đo số lớp xử lý, độ trễ và lỗi Google qua log trước khi mở rộng.

## Lịch và đường chạy tay

### Theo dõi và xử lý hạn mức Google

`K67_CTA_GOOGLE_QUOTA_MODE=observe` thêm dấu dự án, dấu băm tài khoản và kết quả transport vào log `google`. Ở chế độ này Google vẫn trả đúng phản hồi cho xử lý hiện hành. Đếm `sent`, `google_quota` và `transport_error` riêng với `cooling_down` và `internal_limit`. Trạng thái Google 429 khác giới hạn nội bộ và lỗi quyền thông thường. OAuth refresh đi theo đường xác thực hiện có.

Áp dụng migration `2026-12-08-classroom-cta-google-quota.sql` trước khi bật `guard`. Tự gắn theo mã dùng dữ liệu chờ trong PostgreSQL, gồm cả lớp và Coursework cần quay lại. Google xác định giới hạn theo tài khoản thì giữ đúng tài khoản; nếu không rõ, giữ phạm vi API trong dự án. Các nhóm độc lập và lịch 15 phút tiếp tục chạy. API thao tác trực tiếp và tuyến cũ chỉ ghi số đo trong gói này. `off` khôi phục đường cũ. Để quay lui, giữ hai bảng mới, biên nhận hiện hành và dữ liệu Google.

Ở `guard`, `googleQuotaLimits` có thể quy định `project`, `account` hoặc `accounts` theo API và `read`/`write`, mỗi mức có `limit` và `reserved`. Cấu hình vắng mặt chỉ bật chờ sau quota Google, còn nấc giới hạn nội bộ chờ dữ liệu sử dụng của các dịch vụ cùng tài khoản. Dùng dấu `quotaAccount` trong log để kiểm phân bổ theo từng tài khoản. Một lượt gọi bị giữ trước khi đi Google không cộng vào số vận chuyển.

- `GET /ready` dùng Bearer nội bộ. Trả 200 khi các phụ thuộc khởi động và bảng cần thiết đọc được.
- `POST /manual` dùng Bearer nội bộ. JSON gồm `classCode` và tùy chọn `courseWorkId`. Chỉ lớp do backend sở hữu mới có thể phát việc. Lượt trả kết quả quét và số việc đã đưa vào hàng, kết quả ghi đến sau qua worker.
- `POST /manual-docs/submit` và `POST /manual-docs/status` dùng cùng Bearer nội bộ. JSON nhận tối đa 20 `docId` duy nhất. Kết quả theo từng Doc, gồm tìm nguồn, nguồn mơ hồ, chưa xử lý, đã lên hàng và đã xác minh. Tích hợp nhánh web qua gateway có phiên vận hành. Giữ token trong gateway, ngoài mã Pages. Trang tương thích cũ còn gọi cả hai webhook n8n, cần chuyển cả gửi và kiểm trạng thái.
- `POST /operator/cta/submit` và `POST /operator/cta/status` dùng cùng hợp đồng Docs qua phiên giảng viên IZONE. Khi chuyển trang, cấp khóa consumer SSO `k67-cta` và đặt file JSON danh sách Google subject được vận hành. Chỉ công bố hai path này sau gateway HTTPS. Trang gọi từ origin được duyệt với `credentials: include` và `X-Izone-Csrf: 1`. Giữ `manualPage.enabled=false` cho đến khi xác minh phiên thật và quyền cả hai nút. Log chỉ ghi hành động, số Docs và mã kết quả xác thực.

## Tra lý do gắn link thất bại

Áp dụng migration 2026-12-10-k67-cta-native-failure-detail.sql trước khi chạy worker mới.
Mã tra cứu là tiền tố cta-job- cộng dispatch_token của biên nhận, giữ nguyên khi tiếp tục
cùng việc. sourceTag dùng để nối các lần thử của cùng một bản nộp. requestId bên trong chi tiết là mã yêu cầu riêng từ dịch vụ đích. error_code
vẫn được giữ để đọc log và biên nhận cũ. Dữ liệu trước migration để trống chi tiết.

Dùng role vận hành có quyền đọc và truyền mã lớp cùng ID bài giao cho truy vấn dưới.
Dùng run_id để thu hẹp theo lượt quét. Khi có mã tra cứu, thêm điều kiện
job.dispatch_token = '<UUID lấy từ mã tra cứu>'::uuid. Kết quả không lấy tên, email,
tài liệu học viên hoặc URL.

```sql
SELECT source.class_code, source.coursework_id, job.run_id,
       'cta-job-' || job.dispatch_token AS trace_id,
       job.state, job.error_code, job.enqueued_at, job.finished_at,
       job.failure_detail->>'sourceTag' AS source_tag,
       job.failure_detail->>'product' AS product,
       job.failure_detail->>'runtimeVersion' AS runtime_revision,
       job.failure_detail->>'attemptNo' AS attempt_no_at_claim,
       coalesce(job.failure_detail->>'step', job.failure_detail->>'stage') AS phase,
       coalesce(job.failure_detail->>'code', job.error_code) AS originating_code,
       job.failure_detail->>'requestId' AS product_request_id,
       job.failure_detail->>'httpStatus' AS http_status,
       job.failure_detail->'fields' AS mismatch_fields,
       CASE job.failure_detail->>'reason'
         WHEN 'SOURCE_DOC_ID_MISMATCH' THEN 'Nguồn Google trả về tài liệu khác'
         WHEN 'DOC_PLAN_TARGET_MISMATCH' THEN 'Đích khi lập kế hoạch ghi không khớp'
         WHEN 'EXISTING_HOMEWORK_TARGET_MISMATCH' THEN 'Hồ sơ đã gắn với bài giao khác'
         WHEN 'DOC_LINKED_TO_OTHER_BINDING' THEN 'Tài liệu đã gắn với hồ sơ khác'
         WHEN 'CTA_DOC_READ_TIMEOUT' THEN 'Hết thời gian đọc tài liệu'
         WHEN 'CTA_CLASSROOM_PROOF_TIMEOUT' THEN 'Hết thời gian xác minh bản sao Classroom'
         WHEN 'CTA_OWNER_LOOKUP_TIMEOUT' THEN 'Hết thời gian đối chiếu chủ tài liệu'
         WHEN 'CTA_BINDING_CHECK_TIMEOUT' THEN 'Hết thời gian đối chiếu hồ sơ gắn link'
         WHEN 'CTA_HOMEWORK_DEPENDENCY_TIMEOUT' THEN 'Dịch vụ phụ trợ không phản hồi khi đăng ký Homework'
         WHEN 'CTA_HOMEWORK_READBACK_PENDING' THEN 'Đang chờ ghi và đọc lại nút Homework'
         WHEN 'CTA_HOMEWORK_REGISTRATION_FAILED' THEN 'Dịch vụ Homework gặp lỗi khi đăng ký'
         ELSE 'Chưa ghi nhận lý do cụ thể'
       END AS explanation
FROM reading_listening67.cta_native_job job
JOIN reading_listening67.source_document source USING (source_id)
WHERE source.class_code = $1 AND source.coursework_id = $2
  AND job.state IN ('error', 'review')
ORDER BY job.finished_at DESC NULLS LAST
LIMIT 100;
```

Việc mới kết thúc với trạng thái review có thể mang CTA_RETRY_EXHAUSTED ở biên nhận tổng.
Dùng originating_code và explanation để tra lý do ngay tại lần thử đó. Chỉ cùng dispatch_token
mới là cùng lần giao việc. Các lần thử mới giữ biên nhận cũ để đối chiếu.
Lượt worker mới lưu số lần thử của nguồn khi nhận việc. Lượt cũ chưa lưu trường này để trống.
Bản phát scanner truyền SHA đầy đủ qua K67_CTA_RUNTIME_REVISION. Nhật ký và biên nhận lỗi ghi cùng SHA.

### Tra lỗi của lịch tự động

Sau migration 2026-12-11-k67-cta-automatic-failure-details, biên nhận mỗi nhịp giữ các lỗi xác minh mẫu, đăng ký và gắn CTA.
Lần từ mã lượt ở cột run_id, thời điểm và mã bài giao. Các lượt cũ có mảng lỗi rỗng.
recorded_failures đếm các lỗi đã lưu của cùng đích đến nhịp đó. Kết quả thành công không được cộng. Nhật ký trên máy có cùng mã lượt, dấu băm nguồn và mã yêu cầu dịch vụ nếu có.

```sql
SELECT slot.slot_at, slot.run_id, slot.status,
       detail->>'assignmentCode' AS cta_code,
       detail->>'product' AS product,
       detail->>'stage' AS stage,
       detail->>'step' AS step,
       detail->>'runtimeVersion' AS runtime_revision,
       count(*) OVER (
         PARTITION BY detail->>'product', detail->>'assignmentCode', detail->>'sourceTag'
         ORDER BY slot.slot_at
       ) AS recorded_failures,
       detail->>'sourceTag' AS source_tag,
       detail->>'code' AS error_code,
       detail->>'reason' AS reason,
       detail->>'requestId' AS product_request_id
FROM reading_listening67.cta_automatic_slot slot
CROSS JOIN LATERAL jsonb_array_elements(slot.failure_details) detail
WHERE detail->>'courseId' = $1 AND detail->>'courseWorkId' = $2
ORDER BY slot.slot_at DESC
LIMIT 100;
```

## Nhiều nút Speaking trong một Docs

Mỗi nút Speaking phải đứng ngay trước một mã bài duy nhất trong cùng ô bảng hoặc cùng vùng văn bản. Có thể xuống dòng trong nhãn. Nút có thể nằm trong bảng con một ô ngay trước mã của thẻ. Khi Docs chứa nhiều mã Speaking, worker xác minh bản sao và chủ Classroom, rồi kiểm từng mã đang mở cho đúng lớp và gắn link vào bài tương ứng qua màn chọn tên của Speaking. Docs một mã tiếp tục dùng lối liên kết bản sao cá nhân hiện hành.

Các bước Reading và Listening ghi và đọc lại trước bước ghi nhiều CTA Speaking. Nếu một vùng Speaking bị thiếu, mơ hồ, bài đóng hoặc đã có URL khác, giữ vùng đó và ghi lỗi riêng trong log `speaking_multi`. Các CTA Speaking hợp lệ khác vẫn được kiểm và ghi. Biên nhận tổng chỉ đạt khi tất cả vùng bắt buộc đã đọc lại đúng. Thử lại sau mất phản hồi sẽ đọc đúng revision và các link đã ghi trước khi quyết định có cần ghi tiếp.

## Chuyển và quay lui

Trước khi nạp cấu hình CTA hoặc đổi khóa ở một dịch vụ đích, đối chiếu sáu cặp khóa caller–receiver. Kiểm từ mạng của caller bằng tuyến đọc hoặc check_only đã xác minh không phát việc. Giữ biên nhận từng tuyến với kết quả khớp và mã phản hồi, bỏ giá trị khóa. Tệp khóa được đọc khi tiến trình khởi động, nên cần đọc lại sau khi nạp.

Nếu registrar từ chối xác thực, worker giữ kết quả lỗi cho tuyến đó. Các sản phẩm độc lập vẫn kiểm quyền và ghi đúng Docs. Nhánh legacy đợi khi cần biên nhận Reading thực chiến. Reading và Listening Homework tạm dừng gọi registrar của chính sản phẩm 15 phút sau lỗi xác thực kết nối rõ ràng. Mã lỗi quyền tài liệu, lỗi DB và lỗi phản hồi chưa rõ tiếp tục dùng đường xử lý hiện hành. Tra `registrar_credentials`, log `product` và biên nhận đọc lại để phân biệt ba tình huống.

Chốt snapshot nguyên trạng từng workflow, revision live, queue và lease theo đúng scope. Chạy QA trên VPS2 với các registrar đúng sản phẩm, kiểm cả ACK, Google readback, lỗi một phần và quyền vào bài. Khi chuyển một lớp, khóa tuyến n8n theo lớp, chờ in-flight cũ kết thúc, đọc lại queue và receipt. Sau đó mới ghi `owner=backend` cho chính khóa Classroom/lớp với epoch mới. Với lớp có bản sao đủ điều kiện, đối chiếu một lượt định kỳ và một lần chạy tay, link và quyền đúng chủ, replay giữ nguyên revision. Mở dần từ IC2353.

Quay lui bằng trạng thái `draining` và epoch tăng. Kiểm writer, job lease và nguồn đang có kết quả chưa xác định, chạy đọc lại đúng Docs trước khi giải quyết. Khôi phục tuyến n8n đã ghim cho phạm vi cần trả lại, đổi quyền về n8n và kiểm một nhịp thật. Giữ biên nhận, Docs đã gắn, lịch sử làm bài và queue. Thao tác thực tế của từng đợt lấy revision/epoch từ preflight ngay lúc thực hiện.

## Đối soát bài thực chiến hẹn phát

Trong QA, giới hạn cùng lớp và Coursework bằng các mục autoClassroom.scopes của Reading và Listening thực chiến. Đọc đối soát sản phẩm mặc định tắt và chưa có tuyến ghi Docs từ adapter này. Cờ practiceClassroomScheduleObservation là cờ riêng. Khi bật, sau migration 2026-12-05-cta-classroom-release-observation.sql, bộ quét lưu lịch dự kiến đã quan sát ở nháp vào kho nội bộ CTA, kể cả khi đối soát sản phẩm chỉ đọc. Giữ cờ này tắt nếu lượt chạy cần chỉ đọc cả kho nội bộ.

Ngày phát dự kiến chỉ được kế thừa khi khớp lớp, bài giao, bộ mẫu và thứ tự các phiên bản Classroom. Nháp được sửa bỏ lịch thay thế mốc cũ. Cùng phiên bản với dữ liệu mâu thuẫn sẽ bỏ mốc và log để đối soát. Nếu chưa quan sát được nháp phù hợp, kết quả lịch để trống. Hạn nộp, thời lượng làm bài và thời điểm cập nhật Coursework không dùng thay lịch dự kiến.

Các lệnh ghi tự động bài thực chiến chỉ bật theo từng sản phẩm. Cấu hình autoClassroom cần verifyKeyFile riêng của sản phẩm, pageBase HTTPS đúng ứng dụng và scopes giới hạn trước lần ghi đầu. Đọc đối soát đặt readOnly true. Ghi tất cả phạm vi cần writeAllScopes true sau khi qua ca giới hạn. Cấu hình mặc định giữ tắt.

Mỗi sản phẩm gọi POST /internal/classroom-practice/{product}/verify bằng khóa riêng trên mạng nội bộ. API kiểm đúng lớp đang hoạt động, tài khoản giáo viên đọc, bài giao, mẫu, bản nộp, Docs, chủ Drive và hồ sơ mapping. Kho mapping chỉ cần đọc các bảng đối soát đã cấp; lỗi kết nối hoặc lớp/học viên chờ duyệt sẽ dừng xác minh. Giữ endpoint xác minh phục vụ link đã gắn khi tắt bộ nhận bài mới.

Bộ ghi giữ khóa theo Docs xuyên qua xác minh, lưu mốc nội dung ngoài vùng định dạng nút, ghi với revision và đọc lại. Nếu mất phản hồi Google, đọc lại đúng bản trước khi thử tiếp. Chỉ đọc lại đúng link và khớp nội dung ngoài vùng sửa mới kích hoạt quyền mở. Link đang trỏ đích khác hoặc nội dung ngoài nút đổi trong lượt pending sẽ vào đối soát.
