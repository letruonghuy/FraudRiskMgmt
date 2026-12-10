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
| **`backend-api`** | ASP.NET Core 8, EF Core 8 | `5000` | API trung tâm, phân quyền RBAC/JWT, quy trình Alert/Case, Maker-Checker, AuditLog |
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
   - **Manager (Checker)** phê duyệt hoặc từ chối (người mở hồ sơ không thể tự duyệt). Khi duyệt `BlockAccount`, tài khoản khách hàng chuyển sang trạng thái `Locked` và mọi giao dịch phát sinh tiếp theo từ tài khoản này bị từ chối tức thì (`HTTP 422`) kèm nhật ký kiểm toán `TransactionBlocked`. Manager có quyền mở khóa kèm lý do kiểm toán.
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
```

### Địa chỉ truy cập & Tài khoản mặc định (môi trường Development)

* **Cổng nghiệp vụ nhân viên (`frontend`):** `http://localhost:3000`
* **Ứng dụng giả lập Core Banking (`bank-simulator`):** `http://localhost:3001`
* **Swagger API (`backend-api`):** `http://localhost:5000/swagger`

| Vai trò | Email đăng nhập | Mật khẩu mặc định | Quyền hạn chính |
| :--- | :--- | :--- | :--- |
| **Officer (Maker)** | `officer@bank.com` | `123456789` | Nhận cảnh báo, điều tra, gom nhóm hồ sơ, gửi đề xuất hành động |
| **Manager (Checker)** | `manager@bank.com` | `Manager@123` | Phân công cảnh báo, phê duyệt/từ chối hồ sơ, mở khóa tài khoản khách hàng |
| **Admin** | `admin@bank.vn` | `Admin@123` | Quản lý người dùng, cấp lại mật khẩu, cấu hình tham số rủi ro |

---

## 4. Kiểm thử tự động & Hiệu năng

### Chạy bộ kiểm thử tự động (42 tests)

```powershell
# 1. Backend API (33 xUnit tests)
dotnet test backend/FraudRiskMgmt.API/FraudRiskMgmt.Tests

# 2. Frontend Web (ESLint + 5 Vitest tests + Production Build)
npm --prefix frontend run lint
npm --prefix frontend test -- --run
npm --prefix frontend run build

# 3. ML Service (4 pytest tests — chạy trong môi trường ảo đã cài requirements.txt)
cd fraud-detection-ml
python -m pytest -q tests
cd ..
```

### Chỉ số mô hình & Hiệu năng hệ thống

* **Mô hình triển khai (`random_forest.pkl` trên tập Test 554.082 giao dịch, ngưỡng `0.32`):** `Precision = 0.9988`, `Recall = 0.9963`, `F1-Score = 0.9976`, `PR-AUC = 0.9970` (chi tiết đầy đủ tại `fraud-detection-ml/ML_MODEL_CARD.md`).
* **Hiệu năng độ trễ:**
  * Độ trễ suy luận thuần của mô hình ML (trong tiến trình Python, `500` mẫu đơn lẻ): **`p50 = 27.61 ms`**, `p95 = 29.58 ms`, `p99 = 32.10 ms`.
  * Độ trễ HTTP đầu cuối `POST /api/ingest/transactions` (Docker multi-service + FastAPI ML + SQL Server, `1.000` yêu cầu tuần tự, gồm `200` giao dịch rủi ro tạo cảnh báo): **`p50 = 52.01 ms`**, **`p95 = 67.56 ms`**, **`p99 = 79.76 ms`**, trung bình `54.25 ms`, thông lượng `18.42 req/s` (kết quả lưu tại `fraud-detection-ml/reports/e2e_ingest_latency.json`).

---

## 5. Kịch bản trình diễn (Demo Walkthrough)

1. **Phát sinh giao dịch (`bank-simulator` — `http://localhost:3001`):** Gửi các nhóm kịch bản (`fraud_high`, `fraud_mid`, `normal`, `rule_only`, `missed_fraud`, `false_positive`).
2. **Phân công & Điều tra (`frontend` — `http://localhost:3000`):** Đăng nhập `manager@bank.com` để phân công cảnh báo cho Officer; chuyển sang `officer@bank.com` để mở hồ sơ điều tra (hoặc gộp nhiều cảnh báo cùng tài khoản đích), ghi chú và đề xuất **Khóa tài khoản (`BlockAccount`)**.
3. **Phê duyệt Maker–Checker & Chặn giao dịch thực tế:** Đăng nhập `manager@bank.com` phê duyệt đề xuất; quay lại `bank-simulator` gửi tiếp giao dịch từ tài khoản vừa khóa để kiểm chứng phản hồi chặn tức thì (`HTTP 422`) và kiểm tra vết `TransactionBlocked` trong **Nhật ký kiểm toán**.
4. **Mở khóa tài khoản:** Vào trang **Tài khoản khách hàng** (`/customers`) bằng quyền `Manager` để mở khóa tài khoản kèm lý do xác minh.