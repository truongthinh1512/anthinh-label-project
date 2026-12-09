AnThinh-Label — Tem thùng: sửa xuống dòng khi in
Dựa trên AnThinh-TemThung-Border-1.5mm.zip.
Chỉ thay app/globals.css. Giữ nguyên sheet-canvas.tsx của bản 1.5mm.
Nếu CSS đã chỉnh thêm, chỉ đổi border: 0.5mm solid transparent !important thành border: 0 !important trong @media print, selector .sheet-page.tem-thung-print-borders .label-cell.
Không sửa JSON, không đổi đường cắt SVG 1.5mm.
Đã thử CSS và markup tương ứng trong Chromium với mẫu tem thùng JSON cũ và dòng thử có 70 dấu cách: bản cũ xuống 2 dòng khi in, bản mới giữ 1 dòng như màn hình. Chưa chạy toàn bộ ứng dụng, build hoặc in giấy thật. Chưa có JSON của tem trong ảnh để xác minh chính xác.
