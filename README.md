# Tomy Studio — thiết kế và in tem nhãn

Ứng dụng Next.js App Router, TypeScript và Tailwind CSS chạy hoàn toàn phía trình duyệt. Bản dựng là static export, không cần API server, cơ sở dữ liệu hay dịch vụ lưu trữ riêng. Bản nháp khách được lưu trong `localStorage`; dự án có thể lưu lên Google Drive khi kết nối tài khoản.

## Chạy trên máy

1. Cài Node.js 20 trở lên.
2. Chạy `npm install`.
3. Sao chép `.env.example` thành `.env.local` và điền Google OAuth Client ID (tùy chọn nếu chỉ dùng chế độ khách).
4. Chạy `npm run dev` và mở địa chỉ được hiển thị trong terminal.

## Kết nối Google Drive

1. Trong Google Cloud Console, tạo/chọn một project, bật **Google Drive API**, sau đó cấu hình OAuth consent screen.
2. Tạo OAuth Client ID loại **Web application**. Thêm origin của website vào **Authorized JavaScript origins**, ví dụ `http://localhost:3000` và `https://ten-du-an.vercel.app`. GIS token flow không cần redirect URI.
3. Trong Vercel, mở **Project → Settings → Environment Variables** và thêm:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | OAuth Client ID kết thúc bằng `.apps.googleusercontent.com` |

4. Chọn các môi trường cần dùng (Production, Preview, Development), lưu biến và redeploy. Biến `NEXT_PUBLIC_` được đóng gói vào ứng dụng trình duyệt; chỉ đặt Client ID công khai ở đây, không đặt client secret.

Ứng dụng yêu cầu quyền `https://www.googleapis.com/auth/drive.file`, tự tạo thư mục `Tomy_Labels_Data`, rồi lưu/mở/đổi tên/xóa dự án JSON trong thư mục đó. Token OAuth chỉ giữ trong bộ nhớ của tab hiện tại. Chế độ khách không cần Google và vẫn hỗ trợ thiết kế, tự lưu bản nháp cục bộ, cùng chức năng in.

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