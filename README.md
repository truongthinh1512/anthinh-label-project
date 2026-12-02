# Tomy Studio — thiết kế và in tem nhãn

Ứng dụng Next.js App Router, TypeScript và Tailwind CSS chạy hoàn toàn phía trình duyệt. Bản dựng là static export, không cần API server, cơ sở dữ liệu hay dịch vụ lưu trữ riêng. Người dùng cần kết nối Google Drive để mở trình chỉnh sửa; bản nháp được lưu trong `localStorage`.

## Chạy trên máy

1. Cài Node.js 20 trở lên.
2. Chạy `npm install`.
3. Tạo `.env.local` ở thư mục gốc và điền Google OAuth Client ID theo mục kết nối Drive bên dưới.
4. Chạy `npm run dev` và mở địa chỉ được hiển thị trong terminal.

## Kết nối Google Drive

1. Trong Google Cloud Console, tạo/chọn một project, bật **Google Drive API**, sau đó cấu hình OAuth consent screen. Trong **Data Access**, khai báo scope `https://www.googleapis.com/auth/drive`.
2. Nếu chỉ cho một nhóm tài khoản thử nghiệm kết nối, đặt Audience là **External**, Publishing status là **Testing**, rồi thêm từng tài khoản vào **Test users** (tối đa 100). Google làm hết hạn quyền cấp sau 7 ngày trong trạng thái Testing.
3. Tạo OAuth Client ID loại **Web application**. Thêm origin của website vào **Authorized JavaScript origins**, ví dụ `http://localhost:3000` và `https://ten-du-an.vercel.app`. GIS token flow không cần redirect URI.
4. Trong Vercel, mở **Project → Settings → Environment Variables** và thêm:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | OAuth Client ID kết thúc bằng `.apps.googleusercontent.com` |
   | `NEXT_PUBLIC_GOOGLE_DRIVE_FOLDER_ID` | ID thư mục Drive dùng chung (tùy chọn) |

5. Chọn các môi trường cần dùng (Production, Preview, Development), lưu biến và redeploy. Biến `NEXT_PUBLIC_` được đóng gói vào ứng dụng trình duyệt; chỉ đặt Client ID và ID thư mục công khai ở đây, không đặt client secret.

Ứng dụng yêu cầu quyền `https://www.googleapis.com/auth/drive` để các tài khoản được chia sẻ có thể liệt kê và thao tác trên cùng thư mục. Đây là scope rộng: Google cấp quyền đọc/sửa toàn bộ Drive của tài khoản đang kết nối, dù giao diện ứng dụng được thiết kế để thao tác trong thư mục gốc đã cấu hình. Chỉ kết nối tài khoản tin cậy. Nếu cấu hình `NEXT_PUBLIC_GOOGLE_DRIVE_FOLDER_ID`, ứng dụng dùng thư mục Drive đó làm thư mục gốc chung; chủ sở hữu phải chia sẻ thư mục cho từng người dùng với quyền Editor. Nếu không cấu hình, ứng dụng tìm hoặc tạo thư mục `Tem các khổ` trong Drive của từng người dùng. Khi đổi scope, mỗi người cần kết nối lại và chấp nhận quyền mới. Scope này bị Google phân loại là restricted; việc đưa ứng dụng từ Testing sang Production có thể yêu cầu xác minh OAuth. Token chỉ giữ trong bộ nhớ của tab hiện tại nên cần kết nối lại khi mở trang mới.

## Chỉnh sửa nội dung tem

- Dùng `Shift` + click hoặc `Shift` + phím mũi tên để chọn một vùng tem. `Ctrl+C` / `Ctrl+V` sao chép và dán vùng dữ liệu dạng bảng; có thể dán trực tiếp nhiều ô từ Excel hoặc Google Sheets.
- Chọn vùng dọc rồi nhấn `Ctrl+D` để điền nội dung từ hàng đầu xuống dưới; chọn vùng ngang rồi nhấn `Ctrl+R` để điền từ cột đầu sang phải.
- Nhấn `Enter` để xuống dòng trong cùng tem; nhấn `Ctrl+Enter` để chuyển xuống tem bên dưới. Các phím mũi tên di chuyển con trỏ trong nội dung; `Tab` chuyển sang tem kế tiếp.
- Chọn một đoạn chữ trong tem rồi đổi phông, cỡ chữ hoặc in đậm để định dạng riêng đoạn đó. Có Roboto, Arial, Arial Narrow, Calibri, Aptos, Verdana, Tahoma, Times New Roman, Georgia và Courier New; định dạng chữ được lưu cùng dự án.
- Trong ô có nhiều dòng, quét chọn chữ ở dòng cần chỉnh rồi dùng nút căn trái/giữa/phải/đều hai bên trên thanh công cụ; các dòng được quét sẽ đổi căn lề. Khi chỉ chọn ô, nút căn lề áp dụng đồng nhất cho toàn bộ ô.
- Nếu đổi sang mẫu nhỏ làm mất dữ liệu/định dạng, ứng dụng sẽ hỏi xác nhận. Có thể hoàn tác thao tác hàng loạt gần nhất; mỗi dự án Drive có bản nháp cục bộ riêng.
- Ứng dụng cảnh báo tem có thể bị cắt khi in và in nội dung cùng định dạng như trình chỉnh sửa. Nút **In trang căn chỉnh A4** tạo trang thử với hai vạch chuẩn 100 mm; in ở 100% rồi đo lại.

## In đúng khổ A4

- Chọn đúng mã giấy hoặc nhập thông số mẫu tùy chỉnh theo bao bì decal; chỉ các mã có kích thước được cung cấp sẵn trong ứng dụng mới được khai báo bằng số đo chuẩn.
- Dùng Offset X/Y để hiệu chỉnh lệch cơ học theo từng máy in. Mỗi bước mặc định là `0.5 mm`.
- Trong hộp thoại in Chrome/Edge chọn **A4**, **Portrait/Dọc**, **Scale 100% / Actual size** và tắt **Headers and footers**. Không bật “Fit to page”. Nên in thử trên giấy thường trước khi dùng decal.
- Viền tem hiển thị trên màn hình chỉ để căn nội dung; toàn bộ viền và bóng trang đều được loại bỏ khi in. Tọa độ nhãn dùng mm CSS tuyệt đối.

## Build triển khai

```bash
npm run build
```

Next.js xuất website tĩnh vào thư mục `out/`; Vercel tự nhận diện framework và triển khai đầu ra này. Không cần thêm backend hoặc cơ sở dữ liệu.