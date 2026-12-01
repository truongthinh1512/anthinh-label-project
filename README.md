# Tomy Studio — thiết kế và in tem nhãn

Ứng dụng Next.js App Router, TypeScript và Tailwind CSS chạy hoàn toàn phía trình duyệt. Bản dựng là static export, không cần API server, cơ sở dữ liệu hay dịch vụ lưu trữ riêng. Người dùng cần kết nối Google Drive để mở trình chỉnh sửa; bản nháp được lưu trong `localStorage`.

## Chạy trên máy

1. Cài Node.js 20 trở lên.
2. Chạy `npm install`.
3. Tạo `.env.local` ở thư mục gốc và điền Google OAuth Client ID theo mục kết nối Drive bên dưới.
4. Chạy `npm run dev` và mở địa chỉ được hiển thị trong terminal.

## Kết nối Google Drive

1. Trong Google Cloud Console, tạo/chọn một project, bật **Google Drive API**, sau đó cấu hình OAuth consent screen.
2. Tạo OAuth Client ID loại **Web application**. Thêm origin của website vào **Authorized JavaScript origins**, ví dụ `http://localhost:3000` và `https://ten-du-an.vercel.app`. GIS token flow không cần redirect URI.
3. Trong Vercel, mở **Project → Settings → Environment Variables** và thêm:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | OAuth Client ID kết thúc bằng `.apps.googleusercontent.com` |

4. Chọn các môi trường cần dùng (Production, Preview, Development), lưu biến và redeploy. Biến `NEXT_PUBLIC_` được đóng gói vào ứng dụng trình duyệt; chỉ đặt Client ID công khai ở đây, không đặt client secret.

Khi mở trang, người dùng cần kết nối Google Drive rồi chọn dự án hoặc tạo dự án mới. Khi tạo dự án, cần nhập tên file trước; ứng dụng tự thêm đuôi `.json` và hiển thị tên file đang mở ở sidebar. Ứng dụng yêu cầu quyền `https://www.googleapis.com/auth/drive.file`, tự tạo thư mục `Tomy_Labels_Data`, và chỉ duyệt thư mục này cùng các thư mục con do ứng dụng quản lý. Người dùng có thể tạo thư mục con, mở thư mục, mở/đổi tên/xóa dự án và tạo dự án mới ngay trong thư mục đang chọn. Ứng dụng không liệt kê toàn bộ Drive. Token OAuth chỉ giữ trong bộ nhớ của tab hiện tại nên cần kết nối lại khi mở trang mới. Mỗi tài khoản Google có vùng dữ liệu riêng.

## Chỉnh sửa nội dung tem

- Dùng `Shift` + click hoặc `Shift` + phím mũi tên để chọn một vùng tem. `Ctrl+C` / `Ctrl+V` sao chép và dán vùng dữ liệu dạng bảng; có thể dán trực tiếp nhiều ô từ Excel hoặc Google Sheets.
- Chọn vùng dọc rồi nhấn `Ctrl+D` để điền nội dung từ hàng đầu xuống dưới; chọn vùng ngang rồi nhấn `Ctrl+R` để điền từ cột đầu sang phải.
- Nhấn `Enter` để xuống dòng trong cùng tem; nhấn `Ctrl+Enter` để chuyển xuống tem bên dưới. Các phím mũi tên di chuyển con trỏ trong nội dung; `Tab` chuyển sang tem kế tiếp.
- Chọn một đoạn chữ trong tem rồi đổi phông, cỡ chữ hoặc in đậm để định dạng riêng đoạn đó. Có Roboto, Arial, Arial Narrow, Calibri, Aptos, Verdana, Tahoma, Times New Roman, Georgia và Courier New; định dạng chữ được lưu cùng dự án.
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