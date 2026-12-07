AnThinh-Label — Tem mẫu theo mã giấy

Nền: WF02–06 + Fill Autoscroll. Không thay sheet-canvas.tsx.
Chép đè app/globals.css, components/label-designer.tsx, lib/drive.ts.
Thêm lib/label-presets.ts và lib/label-presets.test.ts.

Thiết lập Google Drive (một lần):
1. Trong thư mục gốc mà ứng dụng đang sử dụng (Tem các khổ), tạo một thư mục tên chính xác: Mẫu tem.
2. Giải nén file Drive download gốc và đưa 7 JSON vào thư mục đó, giữ đúng tên.
3. Nếu đã có thư mục Mẫu tem đúng vị trí thì dùng lại, không tạo trùng.
4. Từ ứng dụng, mở thư mục khách hàng -> Tem mới -> nhập tên -> chọn mã giấy -> Dùng tem mẫu -> Tạo file.
5. Bỏ tích Dùng tem mẫu để tạo giấy trắng. Mẫu chỉ được đọc từ Drive, không bị ghi đè.
6. Để sửa mẫu mặc định, quản trị viên cập nhật file JSON tương ứng trong Drive.
Thư mục Mẫu tem ở cấp gốc được ẩn trong trình quản lý file của website. Điều này không thay đổi quyền truy cập Drive.
Lưu ý: mẫu 145 có nội dung ở ô đầu và ô cuối (ô 65); giữ nguyên, kiểm tra nếu không muốn in ô cuối.
Cả 7 mẫu có offset bằng 0. Bản sao giữ mọi dữ liệu, gồm thông số in, định dạng và nội dung.

Kiểm tra: npm run typecheck; npm run test; npm run build; npm run dev.
Đã chạy tsc --noEmit --incremental false thành công trên source tích hợp.
Đã chạy kiểm tra Node với API Drive giả lập và 7 JSON thật: mapping, đọc, clone độc lập, tạo trắng, kích thước A4, kiểm tra dữ liệu và xử lý thiếu/trùng thư mục.
Đã thêm test Vitest; runner bị thiếu native binding Linux (rolldown) trong môi trường kiểm tra.
Chưa kiểm tra Google Drive thật, UI trình duyệt hoặc production build.
Nếu có thay đổi ngoài bản WF02–06 đã gửi, so sánh diff trước khi chép đè.
