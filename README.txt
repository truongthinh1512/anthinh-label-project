ANTHINH-LABEL — GÓI TÍCH HỢP WF02–06 (BẢN TEST)
Ngày: 07/12/2026

Cơ sở: source ZIP ban đầu + gói WF01 đã cung cấp (đã đối chiếu).
Chép đè 8 file dưới đây, đúng đường dẫn trong repo. Không đổi .env.local, package.json, lockfile, cấu hình Vercel. Không chứa node_modules hay .git.

components/label-designer.tsx
components/sheet-canvas.tsx
lib/types.ts
lib/drive.ts
lib/drive.test.ts
lib/editor-operations.ts
lib/editor-operations.test.ts
app/globals.css

Nếu bạn hoặc Copilot đã sửa các file này sau WF01, dùng git diff/merge trước khi thay thế; không chép đè mù. Hãy thử trên branch riêng và bản sao file Drive, không thử trên dữ liệu kế toán chính thức.

CÁC CHỨC NĂNG
- Giữ quản lý Drive WF01, gồm nhân bản file.
- Lịch sử chỉnh sửa khoảng 100 thao tác, Ctrl+Z/Y, Ctrl+Shift+Z. Gộp gõ liên tục trong một ô khoảng 800ms. Undo khôi phục nội dung, định dạng, mã giấy và offset; đưa vùng chọn về ô đầu tiên.
- Thanh công cụ: hai nút hoàn tác/làm lại, dropdown ↕ kéo giãn chữ dọc 50–300% (các mức chọn sẵn). Khi chọn ô, áp dụng toàn ô; khi đang sửa và chọn văn bản/dòng, áp dụng dòng chứa đoạn chọn. Không tăng chiều rộng chữ. Mặc định 100% cho file cũ.
- Chuột phải ở chế độ chọn ô: Cắt, Sao chép, Dán, Dán chỉ nội dung, Dán tem đã sao chép, Xóa nội dung, Xóa nội dung và định dạng. Nếu đang sửa chữ, nhấn Esc trước để trở về chế độ chọn ô. Cut chỉ xóa nguồn sau khi dán thành công trong cùng project. Khi đổi project, cut thành copy.
- Clipboard nội bộ giữ định dạng của tem khi đổi file trong cùng tab. Clipboard hệ điều hành sử dụng dấu nhận dạng trong HTML/custom MIME; nếu bị chặn hoặc loại bỏ dấu nhận dạng, dùng menu Dán tem đã sao chép. Không đảm bảo copy định dạng xuyên tab/reload. Dán từ Excel tiếp tục hoạt động, có xác nhận khi vượt lưới hoặc ghi đè hàng loạt.
- AutoSave kiểm tra mỗi ~5s, chỉ khi có thay đổi và đang mở file, không có dialog, có kết nối; cập nhật file theo ID; không upload khi idle. Một save đang thực hiện tại một thời điểm, manual save dùng cùng cơ chế. Nếu có chỉnh sửa trong lúc save, vẫn dirty cho lần sau. Có đối chiếu nội dung/metadata Drive trước khi ghi, nhưng không phải compare-and-swap nguyên tử. Retry lỗi tạm thời khoảng 30s. Bản nháp cục bộ có baseline để nhận biết xung đột; bản nháp cũ không rõ baseline được giữ nhưng tạm dừng đồng bộ. Nếu lỗi hoặc xung đột, tải bản nháp JSON trước khi bỏ thay đổi. Chưa có UI nhập lại JSON tự động. Đăng nhập lại Drive nếu hết token.

KIỂM THỬ ĐÃ THỰC HIỆN
- TypeScript: PASS (node node_modules/typescript/bin/tsc --noEmit --incremental false).
- Chromium headless với React thực, CSS thực và API Drive/localStorage giả lập: kéo giãn cả ô, kéo giãn dòng đầu riêng, Undo/Redo toolbar, Ctrl+Y, copy/paste menu nội bộ, copy xuyên hai project khác font mặc định, cut an toàn, undo cut, autosave ghi đúng ID, ngăn ghi đè khi remote khác; không có pageerror trong ca kiểm tra.
- Vitest không khởi động được do native binding Rolldown Windows/Linux. Có bổ sung test nhưng chưa chạy bộ Vitest. Production build chưa xác minh do thiếu SWC Linux. Chưa thử Drive OAuth thật, clipboard OS thật, Windows/Vercel, PDF/giấy in thực, IME tiếng Việt hoặc grid lớn. Không coi đây là bản production đã nghiệm thu.

CÁCH ÁP DỤNG
1. git switch -c feature/editor-wf02-06 (hoặc branch test riêng đang dùng).
2. Chép đè 8 file theo đúng thư mục.
3. npm run typecheck
4. npm run test
5. npm run build
6. npm run dev

CHECKLIST THỬ THỰC TẾ (trên bản sao tem)
- Chọn ô có 2 dòng, dropdown ↕ 150%, kiểm tra hai dòng cao lên mà không rộng hơn. Bôi đen một dòng rồi chọn 200%, kiểm tra dòng kia không đổi, căn giữa và không chồng chữ. Đổi 100% để reset.
- Bôi đen từ, đổi font/cỡ/in đậm, kiểm tra chỉ đoạn chọn thay đổi. Gõ tiếng Việt có dấu, xuống dòng, xóa và thử lại.
- Ctrl+Z/Y nhiều lần, paste vùng Excel, thử đổi mã giấy nhỏ hơn và Undo.
- Esc nếu đang sửa chữ, chuột phải sao chép, mở file khác, chuột phải dán. Nếu clipboard bị hạn chế, dùng Dán tem đã sao chép. Kiểm tra font, cỡ, căn lề, kéo giãn.
- Cut một ô và hủy Esc: nguồn còn nguyên. Cut rồi paste: nguồn mới bị xóa. Undo khôi phục.
- Sửa tem, quan sát trạng thái cạnh tên tem; sau khoảng 5s online kiểm tra Drive. Thử thay đổi liên tục, F5 và mất mạng. Không mở đồng thời cùng file trên nhiều thiết bị/tab.
- In thử PDF và giấy thật: 100%/Actual size, so sánh kích thước, offset, độ cao chữ, căn giữa và cảnh báo tràn. Đừng deploy nếu thấy sai kích thước, mất nội dung, hoặc lỗi bản nháp.

GIỚI HẠN CÒN LẠI
Chưa refactor toàn bộ sang reducer; sử dụng snapshot commit theo batch React và các giao dịch hiện có. Kéo giãn theo dòng, không theo từng ký tự; mức chọn sẵn, chưa nhập tỷ lệ tự do. Cần kiểm tra kỹ contentEditable/IME, vùng chọn và split/merge dòng, font metrics, layout print, hiệu năng grid lớn. Không có khóa liên thiết bị hoặc bảo đảm đồng bộ nhiều người; kiểm tra xung đột best-effort trước khi ghi. Bản nháp theo ID file, chưa phân vùng tài khoản Google độc lập. Các vấn đề này không nên được xem là đã nghiệm thu đầy đủ. Tem mẫu (gói 07) không thuộc phạm vi.
