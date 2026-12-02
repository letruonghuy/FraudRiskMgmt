# FraudRiskMgmt — Hệ thống Quản lý Rủi ro Gian lận trong Giao dịch Ngân hàng Tích hợp Học máy

Đồ án tốt nghiệp ngành Kỹ thuật Phần mềm — Trường Đại học Thủ Dầu Một (TDMU).  
Hệ thống giám sát rủi ro giao dịch ngân hàng theo mô hình **hậu kiểm gần thời gian thực (near real-time post-transaction monitoring)**, kết hợp **Học máy (Random Forest)** để sàng lọc điểm rủi ro và quy trình **Maker–Checker (Officer – Manager)** để điều tra, gom nhóm mạng lưới gian lận và ra quyết định phong tỏa tài khoản.

---

## 1. Kiến trúc hệ thống & Công nghệ

Hệ thống được triển khai theo kiến trúc đa dịch vụ (multi-service) đóng gói bằng Docker Compose:

| Dịch vụ | Công nghệ | Cổng | Chức năng chính |
| :--- | :--- | :---: | :--- |
| **`frontend`** | React 19, Vite, Axios, Recharts | `3000` | Cổng nghiệp vụ cho **Officer**, **Manager** và **Admin** |
| **`bank-simulator`** | React 19, Vite | `3001` | Giả lập Core Banking phát sinh giao dịch (Kịch bản, Luồng tự động, Nhập tay) |
| **`backend-api`** | ASP.NET Core 8, EF Core 8 | `5080` | API trung tâm, phân quyền RBAC/JWT, quy trình Alert/Case, Maker-Checker, AuditLog |
| **`ml-service`** | Python 3.11, FastAPI, scikit-learn | *(nội bộ)* | Dịch vụ chấm điểm rủi ro giao dịch `TRANSFER` & `CASH_OUT` |
| **`sqlserver`** | SQL Server 2022 | `1433` | Lưu trữ dữ liệu giao dịch, cảnh báo, hồ sơ điều tra và nhật ký kiểm toán bất biến |

---

## 2. Tính năng nghiệp vụ & Bảo mật cốt lõi

1. **Chấm điểm rủi ro bằng Học máy & Phân tầng SLA:**
   - Giao dịch `TRANSFER` và `CASH_OUT` từ Core Banking Simulator được chấm điểm qua `ml-service` (ngưỡng cảnh báo mặc định `0.32`).
   - Tự động phân loại 4 mức nghiêm trọng (`Low`, `Medium`, `High`, `Critical`) kết hợp ngưỡng giao dịch lớn (`1.500.000 VNĐ`) và theo dõi SLA (`4h / 24h / 48h / 72h`).
2. **Điều tra & Gom nhóm Hồ sơ (Case Correlation):**
   - Hỗ trợ tự nhận cảnh báo chống xung đột đồng thời (`ExecuteUpdateAsync` nguyên tử).
   - Gom nhóm nhiều cảnh báo thành một hồ sơ điều tra theo 3 mẫu hình: **Cùng khách hàng (`SameCustomer`)**, **Tài khoản nhận chung (`SameDestination` / Money Mule)**, và **Chuỗi dòng tiền (`MoneyTrail` / Layering)**; hỗ trợ gộp thêm hoặc tách cảnh báo kèm lý do bắt buộc.
3. **Phê duyệt hai cấp Maker–Checker & Phong tỏa thực tế:**
   - **Officer (Maker)** lập ghi chú điều tra, đề xuất hành động (`BlockAccount`, `RestrictTransaction`, `Monitor`, `Clear`) và gửi duyệt.
   - **Manager (Checker)** phê duyệt hoặc từ chối (người mở hồ sơ không thể tự duyệt). Khi duyệt `BlockAccount`, tài khoản khách hàng chuyển sang trạng thái `Locked` và mọi giao dịch phát sinh tiếp theo từ tài khoản này bị từ chối tức thì (`HTTP 422`). Manager có quyền mở khóa kèm lý do kiểm toán.
4. **Quản trị & Nhật ký kiểm toán bất biến (Immutable Audit Log):**
   - Admin quản lý người dùng, cấp lại mật khẩu tạm (ép đổi mật khẩu lần đầu), cấu hình tham số rủi ro theo quy trình Maker–Checker.
   - Bảng `AuditLogs` được bảo vệ bằng SQL Server Trigger `TR_AuditLogs_Immutable` ngăn chặn mọi thao tác `UPDATE` và `DELETE`.

---

## 3. Hướng dẫn cài đặt & Khởi chạy nhanh

### Yêu cầu môi trường
- Docker Desktop (hỗ trợ Docker Compose v2)
- *(Tùy chọn để chạy test local)* .NET 8 SDK, Node.js 20+, Python 3.11+

### Các bước chạy hệ thống

```powershell
# 1. Tạo file biến môi trường từ mẫu
Copy-Item .env.example .env

# 2. Khởi dựng toàn bộ các dịch vụ
docker compose up -d --build

# 3. Kiểm tra trạng thái container
docker compose ps