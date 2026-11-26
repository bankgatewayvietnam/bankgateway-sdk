# Changelog

## 1.0.0 — 2026-11-26

- SDK JavaScript, Python và PHP (không phụ thuộc thư viện ngoài) cho cả 3 API: tra cứu tài khoản, lịch sử giao dịch, cổng thanh toán VietQR, kèm hàm xác minh chữ ký webhook.
- Sửa ví dụ cũ: request tra cứu dùng `bankCode` + `accountNumber` (bản cũ gửi `bin` + `account_number` nên bị từ chối 400).
- Chuyển toàn bộ đường dẫn sang `bankgateway.vn` (api, developer, dashboard).
- Sửa BIN VPBank thành `970432` (bản cũ ghi `970454` là BIN của BVBank).
