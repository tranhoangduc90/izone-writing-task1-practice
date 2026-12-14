# Đồng bộ Writing khi danh sách lớp thay đổi

## Điều kiện để bật

Bộ nhận của Handout Writing Lesson 5 và Writing thực chiến 1 (Topic Skills) mặc định tắt. Đặt các tệp trong thư mục vận hành hiện có chỉ chuẩn bị cho việc chuyển lịch. Chạy chế độ so sánh chỉ đọc trong ít nhất 24 giờ cùng lịch cũ. Đối chiếu phiên bản nguồn, danh sách thật, phân quyền, số lần chạy đầy đủ và độ trễ trước khi chuyển. Kiểm trên dữ liệu giả nếu chưa có lớp mới. Khi kết quả không khớp hoặc thiếu thời gian quan sát, giữ lịch 5 phút.

| Thành phần | Thư mục trên máy chủ | Tên gốc của dịch vụ và lịch |
|---|---|---|
| Handout Writing Lesson 5 | `/opt/izone-lesson5-k67-20261117` | `izone-handout67-lesson5-roster` |
| Writing thực chiến 1 (Topic Skills) | `/opt/izone-q51-k67-release-sync` | `izone-q51-k67-term-releases` |

## Dữ liệu và tín hiệu

- Lấy cặp lớp từ `mapping.k67_cta_classes`. Lớp chờ, bị trùng hoặc dừng hoạt động không được cấp đợt phát mới. Tệp không chứa danh sách lớp cố định. Mỗi bộ nhận lưu riêng phiên bản của lần đọc hoàn tất. Một thay đổi chỉ được ghi nhận sau khi giao dịch đã hoàn tất, đối chiếu đích thành công và nguồn vẫn đúng phiên bản.
- Chưa có kênh thông báo bền vững bao phủ cả phê duyệt thủ công, thay giáo viên và thu hồi. Dùng tín hiệu sau giao dịch và kiểm nhẹ mỗi 4 phút, hai tiến trình lệch nhau 29 giây. Thời gian phát hiện lớp hoặc cập nhật thành viên ở nguồn chung vẫn tính riêng. Mục tiêu dưới 5 phút tính từ khi thay đổi hợp lệ đã có trong nguồn. Phải đo độ trễ thật. Lượt quét mới xuất phát từ thay đổi phiên bản, đích đổi, khởi động thiếu mốc hoặc lần đối soát giờ thành công. Mỗi giờ kiểm thêm khi mất tín hiệu. Khi không đọc được bộ đếm, Handout quay về đọc nguồn đầy đủ. Không coi bộ đếm là quyền.
- Handout nhận cả thay đổi thành viên và phân công giáo viên. Kiểm trạng thái học đang diễn ra, đúng cặp lớp và bản duyệt, bằng chứng thời gian của nguồn, thiếu dữ liệu, trùng người, lớp và quyền trước khi thay tệp. Khi danh sách không đổi chỉ làm mới bằng chứng thực sau 24 giờ, trước giới hạn đọc 36 giờ. Không lấy giờ máy chủ gia hạn nguồn. Mất nguồn giữ bản hợp lệ gần nhất theo giới hạn đó. Kiểm trực tiếp khi có thu hồi cần áp dụng ngay.
- Writing thực chiến 1 theo dõi phiên bản bài, lớp và trạng thái phát hành. Việc đổi một thành viên không tự tạo lượt cấp bài. Chỉ tạo phần còn thiếu dưới khóa giao dịch của hệ thống. Không đổi lớp cũ, mở lại bản đóng thủ công hoặc bật ghi điểm Portal. Chỉ nhận diện học viên qua dịch vụ hiện hành khi vào bài. Việc lớp biến mất khỏi nguồn cấp mới không chứng minh mọi quyền lịch sử đã bị thu hồi.
- Đường cũ và đường mới dùng cùng truy vấn nguồn cho từng sản phẩm. Ghi nhận thay đổi quy tắc học viên riêng khi so hai kết quả. Có thể đối chiếu nghiệp vụ trước khi so byte vì thời gian nguồn có thể đổi. Dùng khóa tệp riêng, chốt đích ghi nguyên tử và giữ nguyên mốc cũ khi lỗi. Giới hạn thử lại trong mỗi chu kỳ. Không chuyển trạng thái còn nghi ngờ thành đã cấp.

## Phát theo từng bên nhận và quay lui

1. Ghi dấu vết phiên bản, trạng thái dịch vụ, tuổi nguồn, dấu băm dữ liệu và quyền tệp. Triển khai cùng phiên bản của `k67_scope_changes.py` và SQL hoặc tập lệnh đích. Handout cần `lesson5-course67-roster.sql` và `refresh-lesson5-course67.py`. Writing thực chiến 1 cần `sync-q51-k67-term-releases.py` và `q51-k67-term-releases.sql`. Giữ các tệp cũ và bộ lịch cũ để quay lui. Không trộn hai đời bộ đọc. Không chuyển lịch cả hai hệ thống cùng lúc.
2. Gọi `python3 -B k67_scope_changes.py handout --shadow-dir <thư-mục-riêng>` hoặc dùng `q51` làm đối số sản phẩm. Thư mục đã tạo chỉ cho phép người vận hành. Đọc các trường `reason`, `count`, `wouldUpdate`, `fingerprint`, số bản đóng và thiếu. Ghi riêng chênh lệch thời gian từ thay đổi nguồn đến đích và lỗi sau giờ đối soát. Chế độ này chỉ lưu mốc quan sát, không cập nhật danh sách phục vụ hoặc mở bài.
3. Sau khi đạt, chuyển Handout trước. Dừng và vô hiệu hóa lịch cũ của đúng sản phẩm, đợi dịch vụ cũ về trạng thái ngừng. Đối soát quyền hiện tại, kiểm `systemd-analyze verify` cho cặp tệp mới, nạp lại cấu hình. Tạo tệp đánh dấu rỗng `changes.enabled` trong thư mục đích và khởi chạy đúng dịch vụ có hậu tố `-changes`. Xác nhận quyền, danh sách và thời gian, sau đó mới bật lịch mới. Chỉ chuyển Writing thực chiến 1 khi Handout đã qua hai lượt và đối soát giờ. Không chạy thủ công bên ghi cũ khi đang dùng bên mới.
4. Nếu có sai lệch, lỗi kéo dài, sai lớp, sai quyền, mốc ngừng tiến hoặc quá hạn, dừng và vô hiệu hóa lịch mới của riêng bên lỗi. Đợi bên ghi dừng, bỏ tệp đánh dấu, giữ mốc và biên nhận. Đọc lại nguồn, đích và các bản người quản lý đã đóng. Bật lại lịch cũ với bộ đọc đã kiểm. Chỉ phục hồi SQL và bộ đọc cũ đồng bộ với nhau khi đúng thành phần đó bị lỗi. Không phục hồi tệp cấp quyền cũ nếu đã có thu hồi. Không xóa bài phát sinh để quay lui. Kiểm lại sau hai nhịp và đối soát giờ.
