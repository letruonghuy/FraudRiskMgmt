# BÁO CÁO RÀ SOÁT KỸ THUẬT & BẢO MẬT (AUDIT REPORT) — FraudRiskMgmt

**Ngày rà soát:** 2026-12-01  
**Phạm vi:** Backend (ASP.NET Core 8), Frontend (React 19 + Vite), ML Pipeline & Service (Python + FastAPI + scikit-learn), Bank Simulator, SQL Server & Docker Compose.  
**Mục tiêu:** Đưa hệ thống lên bản **FINAL** trong 1 tuần, chạy demo trọn vẹn qua `docker compose up` và sẵn sàng bảo vệ trước hội đồng.

> **Cập nhật số liệu v1.0-final (2026-12-09):** Bộ kiểm thử tự động đạt **42/42**, gồm **33 xUnit Backend**, **5 Vitest Frontend** và **4 pytest ML Service**. Benchmark E2E `POST /api/ingest/transactions` (1.000 yêu cầu, 200 cảnh báo) ghi nhận `p50 = 55,63 ms`, `p95 = 66,85 ms`, `p99 = 117,49 ms`, thông lượng `18,03 req/s`. Các số liệu 28 xUnit/5 Vitest và các nhận định thiếu test bên dưới là ảnh chụp lịch sử tại ngày rà soát 2026-12-01, không phải kết quả v1.0-final.

---

## 1. Tóm tắt điều hành (Executive Summary)

Tại ngày rà soát **2026-12-01**, hệ thống đã hoàn thiện tốt luồng cốt lõi **Ingest → ML Scoring → Alert → Case (Merge 3 pattern) → Maker-Checker → AuditLog (bất biến bằng SQL Trigger)** và pass 28/28 xUnit tests cùng 5/5 Vitest tests. Các rủi ro bảo mật, khoảng cách nghiệp vụ và khuyến nghị dưới đây phản ánh trạng thái tại thời điểm đó; số liệu kiểm thử v1.0-final được cập nhật riêng ở ghi chú trên.

### Điểm sẵn sàng FINAL (thang 10)
| Mảng | Điểm | Nhận xét ngắn |
| :--- | :---: | :--- |
| **Kiến trúc (A)** | **6.5 / 10** | Có phân tách `Service`, nhưng `CaseController` (1.344 dòng) & `AdminRiskConfigController` (717 dòng) quá lớn; gọi ML đồng bộ không có retry/circuit breaker/fallback. |
| **Nghiệp vụ (B)** | **5.0 / 10** | Maker-Checker, Merge 3 pattern và Self-assign làm tốt, nhưng thiếu 6-rule hybrid engine, Notification/Job 2h, Auto-lock, AT RISK SLA, và khóa Customer thực tế. |
| **Bảo mật (C)** | **4.0 / 10** | JWT `OnTokenValidated` + `AuditLog` trigger + `ApiKey` constant-time rất tốt, nhưng **chết ở `Login` không verify password**, lộ `VITE_API_KEY`, ML port mở công khai, có CVE gói thư viện. |
| **Cơ sở dữ liệu (D)** | **6.5 / 10** | Có `RowVersion`, `ExternalRef` unique index, `AuditLogs` trigger/index; nhưng tiền tệ dùng `double` (`float`), thiếu index truy vấn nóng, thiếu unique index `Alerts(TransactionId)`. |
| **ML Pipeline & Service (E)** | **7.5 / 10** | Notebook kiểm chứng rất bài bản (ablation, temporal split, `GroupShuffleSplit`, permutation, stress test); nhưng FastAPI thiếu Top 3 giải thích theo giao dịch, thiếu `requirements.txt` & validation. |
| **Frontend (F)** | **7.5 / 10** | ESLint/Vitest/Build sạch, UI nhất quán; nhưng polling 3s thiếu `AbortController`, `mlExplain.js` hardcode ngưỡng `0.32`, thiếu `AT RISK` SLA, `banner.png` 1.72 MB. |
| **Kiểm thử (G)** | **6.0 / 10 (01/12)** | Tại thời điểm rà soát: 28 xUnit + 5 Vitest; thiếu test cho `AuthController.Login`, FastAPI và `AlertController`. V1.0-final cập nhật đạt 42/42 (33 xUnit + 5 Vitest + 4 pytest). |
| **Vận hành & Demo (H)** | **6.0 / 10** | Có `docker-compose.yml` và `.env.example`, nhưng thiếu `Manager` seed cho demo Maker-Checker, thiếu root `README.md`, thiếu healthcheck `backend-api`, chưa kiểm chứng `docker compose up` sạch. |

### 5 Rủi ro lớn nhất
1. **🔴 [SEC-01]** `AuthController.Login` **không gọi `_passwordService.VerifyPassword`** — bất kỳ ai biết email đều đăng nhập được với mật khẩu bất kỳ.
2. **🔴 [BIZ-01]** **Thiếu hoàn toàn Hybrid Rule Engine (6 rules)** — giao dịch `PAYMENT`/`CASH_IN`/`DEBIT` luôn thành `Safe` (`0`), `Alert` không có `Source`/`RuleCodes`.
3. **🔴 [ARCH-01]** **ML Service là Single Point of Failure đồng bộ** — khi ML chết/timeout, `IngestAsync` ném `503` và **mất/không lưu giao dịch**, không fallback về rule-only.
4. **🔴 [OPS-01]** **Thiếu tài khoản `Manager` mặc định khi seed** — demo `docker compose up` từ DB rỗng không có `Manager` để duyệt Maker-Checker ngay.
5. **🟠 [ML-01]** **Chưa có Top 3 yếu tố giải thích theo từng giao dịch** — `api/main.py` chỉ trả `risk_score` và `is_fraud`, UI đang hiển thị trọng số Gini toàn cục tĩnh.

---

## 2. Bảng đối chiếu nghiệp vụ (Mục B)

| Quy tắc nghiệp vụ (Bối cảnh) | File / Dòng cài đặt | Trạng thái | Ghi chú chi tiết |
| :--- | :--- | :---: | :--- |
| Giám sát hậu kiểm (post-transaction), ML là đầu vào, người quyết định cuối | `Services/IngestService.cs:49-134`, `Controllers/CaseController.cs:500-675` | **ĐÚNG** | Giao dịch gửi qua `/api/ingest/transactions`, không chặn real-time; Officer/Manager xử lý Alert/Case. |
| ML chạy gần real-time 3-5s sau khi giao dịch được lưu (background job/queue) | `Services/IngestService.cs:49-134` | **SAI / KHÁC** | Gọi ML **đồng bộ** trước khi lưu `Transactions` vào DB. Không có background queue/job. |
| ML chỉ chấm `TRANSFER` & `CASH_OUT`; ngưỡng `0.32` | `Services/IngestService.cs:20,49`, `Services/RiskPolicy.cs:11,61` | **ĐÚNG** | `MlTypes = { "TRANSFER", "CASH_OUT" }`, mặc định `AlertThreshold = 0.32`. |
| ML trả Top 3 yếu tố giải thích cho giao dịch | `fraud-detection-ml/api/main.py:63-70`, `frontend/src/pages/mlExplain.js:17-26` | **THIẾU** | FastAPI không trả Top 3 yếu tố; UI & `AdminRiskConfigController.cs:703-710` dùng `feature_importances_` toàn cục cố định. |
| Hybrid Rule Engine 6 rule (`AMT_SPIKE`, `ODD_HOUR_LARGE`, `BURST`, `STRUCTURING`, `PASS_THROUGH`, `NEW_PAYEE_LARGE`) chạy trên mọi loại GD | `Services/IngestService.cs:48-78`, `Controllers/TransactionController.cs:102-110`, `appsettings.json` | **THIẾU** | Không có bất kỳ rule nào trong 6 rule trên; `PAYMENT`/`CASH_IN`/`DEBIT` mặc định `Safe` (`0`). |
| Alert lưu `Source` (ML/Rule/Both) + mã rule; nâng 1 mức khi `2+` rule | `Models/Alert.cs:6-27`, `Services/RiskPolicy.cs:69-76` | **THIẾU** | `Alert` không có cột `Source` hay `RuleCodes`; `RiskPolicy.ClassifyWithOptions` chỉ xét `score` và `amount`. |
| Độ nghiêm trọng `Low / Medium / High / Critical` nhất quán giữa tài liệu & code | `Services/RiskPolicy.cs:69-76`, `ML_MODEL_CARD.md:122-128` | **ĐÚNG** | Cả code và `ML_MODEL_CARD.md` đều dùng `0.32` (Low/Medium theo `LargeAmount = 1,500,000`) và `0.85` (High/Critical). Không có mâu thuẫn `50%`. |
| SLA: Critical 4h, High 24h, Medium 48h, Low 72h; hiển thị `ON TIME / AT RISK / OVERDUE` | `frontend/src/pages/alertShared.jsx:68-76` | **THIẾU MỘT PHẦN** | Có mốc `4/24/48/72h` và `Quá hạn` (`overdue`) ở Frontend, nhưng **thiếu `AT RISK`**, không tính/lưu ở Backend. |
| 1 giao dịch → 1 alert | `Services/IngestService.cs:168-183` | **ĐÚNG (CODE) / THIẾU (DB)** | Code có kiểm tra `existingAlert`, nhưng DB chưa có `UNIQUE INDEX` trên `Alerts(TransactionId)`. |
| Officer tự nhận Alert (self-assign) chống race condition | `Controllers/AlertController.cs:225-263` | **ĐÚNG** | Dùng `ExecuteUpdateAsync` với điều kiện `Status == New && AssignedTo == null`. |
| Job 2h chưa ai nhận → thông báo Manager + Notification in-app | Toàn bộ `backend/` & `frontend/` | **THIẾU** | Không có `IHostedService`/`BackgroundService`, không có bảng/API/UI Notification. |
| Officer mở Case thủ công; tối đa 1 Case mở cho mỗi khách hàng (unique filtered index DB) | `Controllers/CaseController.cs:274-305`, `Data/AppDbContext.cs` | **THIẾU** | Không kiểm tra 1 open case/customer ở code lẫn DB; hệ thống hiện cho phép mở nhiều Case và gộp theo `SameDestination`/`MoneyTrail`. |
| Quyết định khóa phải qua Maker-Checker; người tạo không thể tự duyệt | `Controllers/CaseController.cs:500-514, 601-615`, `Controllers/AdminRiskConfigController.cs:348-370` | **ĐÚNG (DUYỆT) / THIẾU (THỰC THI)** | Backend chặn `OpenedBy == userId` & `PendingRequestedByUserId == actorId` (403). Tuy nhiên duyệt `BlockAccount` chưa cập nhật trạng thái khóa của `Customer`. |
| Auto-lock (blacklist, stolen device, `>=10` CRITICAL / 5 phút, compromised) | Toàn bộ `backend/` | **THIẾU** | Không có model/logic Auto-lock. |
| Mọi hành động thay đổi trạng thái ghi Audit Log; Audit Log bất biến | `Services/AuditLogService.cs`, `Migrations/20261125161426_AddAuditLogImmutabilityAndIndexes.cs:50-59` | **ĐÚNG (PHẦN LỚN)** | Có SQL trigger `TR_AuditLogs_Immutable` chặn `UPDATE/DELETE`. Thiếu log khi `IngestService` tự động tạo Alert. |

---

## 3. Danh sách phát hiện (Findings)

### 🔴 CRITICAL

#### [SEC-01] `AuthController.Login` không kiểm tra mật khẩu
- **Mức độ:** 🔴 CRITICAL
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Controllers/AuthController.cs:49-83`
- **Mô tả & bằng chứng:** Phương thức `Login` chỉ tìm `user` theo email, kiểm tra `IsActive`/`DeletedAt`, rồi cập nhật `LastLoginAt` và phát hành JWT token mà **không hề gọi `_passwordService.VerifyPassword`**:
```csharp
var user = await _appDbContext.Users
    .FirstOrDefaultAsync(u => u.Email.ToLower() == normalizedEmail);
if (user == null) { ... return Unauthorized(...); }
if (!user.IsActive || user.DeletedAt != null) { ... return Unauthorized(...); }

user.LastLoginAt = DateTime.UtcNow;
await _appDbContext.SaveChangesAsync();
```
- **Tác động thực tế:** Bất kỳ ai biết email (`admin@bank.vn`, `officer@bank.com`, v.v.) đều có thể đăng nhập toàn quyền với bất kỳ chuỗi mật khẩu nào. Nếu bị phát hiện khi bảo vệ, đây là lỗi loại trực tiếp phần bảo mật.
- **Cách khắc phục đề xuất:** Bổ sung kiểm tra mật khẩu ngay sau khi kiểm tra `user == null`, đồng thời ghi `AuditLog` khi sai mật khẩu:
```csharp
if (user == null || !_passwordService.VerifyPassword(user, request.Password, user.PasswordHash))
{
    _logger.LogWarning("Login thất bại cho email: {Email}", shownEmail);
    await _auditLogService.LogAsync(
        userId: user?.UserId,
        action: "LoginFailed",
        entityType: "User",
        entityId: user?.UserId ?? 0,
        reason: user == null ? "Email không tồn tại" : "Sai mật khẩu",
        details: $"Email thử đăng nhập: {shownEmail}");
    return Unauthorized(ApiResponse<object>.Fail("Email hoặc mật khẩu không đúng"));
}
```
- **Công sức ước tính:** S (< 1h)
- **Cách kiểm tra đã sửa xong:** Viết integration test gọi `POST /api/Auth/login` với mật khẩu sai → kỳ vọng `401 Unauthorized`; mật khẩu đúng → `200 OK`.

---

#### [BIZ-01] Thiếu hoàn toàn Hybrid Rule Engine (6 rules) và metadata nguồn cảnh báo trên `Alert`
- **Mức độ:** 🔴 CRITICAL (so với đặc tả bối cảnh)
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Services/IngestService.cs:48-78`, `Controllers/TransactionController.cs:102-110`, `Models/Alert.cs:6-27`
- **Mô tả & bằng chứng:** Trong `IngestService.cs`, chỉ các giao dịch `TRANSFER`/`CASH_OUT` được chấm điểm qua ML; các loại còn lại (`PAYMENT`, `CASH_IN`, `DEBIT`) bị bỏ qua với `score = null` và `level = RiskLevels.Safe`:
```csharp
double? score = null;
var level = RiskLevels.Safe;
if (MlTypes.Contains(req.Type))
{
    // chỉ gọi MLService.PredictAsync
    level = _policy.Classify(score.Value, req.Amount);
}
```
Không có 6 rule (`AMT_SPIKE`, `ODD_HOUR_LARGE`, `BURST`, `STRUCTURING`, `PASS_THROUGH`, `NEW_PAYEE_LARGE`), không có cơ chế nâng 1 mức khi `>= 2` rule, và `Alert` không có cột `Source` / `RuleCodes`.
- **Tác động thực tế:** Mọi giao dịch `PAYMENT`/`CASH_IN`/`DEBIT` gian lận đều lọt qua với mức `Safe` nếu không có người đẩy thủ công; hệ thống thực chất là **ML-only** chứ chưa phải **Hybrid Scoring**.
- **Cách khắc phục đề xuất:** (1) Nếu giữ mục tiêu Hybrid cho FINAL: cài đặt `IRuleEngine` với 6 rule đọc ngưỡng từ `appsettings.json` (hoặc `RiskPolicyConfig`), chạy trên mọi loại GD, tính `FinalLevel = max(MlLevel, RuleLevel)` (+1 bậc nếu `triggeredRules.Count >= 2`), thêm cột `Source` & `RuleCodes` vào `Alert`. (2) Nếu không đủ 1 tuần để làm đủ 6 rule có test đầy đủ: thống nhất lại phạm vi báo cáo/slide là *"ML-driven + Post-review Manual Escalation"* hoặc chỉ cài 2–3 rule đơn giản không phụ thuộc lịch sử phức tạp (`ODD_HOUR_LARGE`, `AMT_SPIKE`) và ghi rõ giới hạn.
- **Công sức ước tính:** L (> 4h) cho đủ 6 rule + migration + test.
- **Cách kiểm tra đã sửa xong:** Chạy unit test cho từng rule trong 6 rule, kiểm tra `PAYMENT` vi phạm rule vẫn tạo `Alert` với `Source = "Rule"` và `2+` rule nâng severity.

---

#### [ARCH-01] Gọi ML Service đồng bộ không có Retry / Circuit Breaker / Fallback — mất giao dịch khi ML lỗi
- **Mức độ:** 🔴 CRITICAL
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Services/IngestService.cs:51-76`, `Services/MLService.cs:43-47`
- **Mô tả & bằng chứng:** `IngestAsync` gọi `_ml.PredictAsync(...)` **trước** khi mở transaction lưu `Transactions`. Nếu ML Service timeout hoặc lỗi mạng, `IngestAsync` ném `MlUnavailableException` (`IngestController.cs:28-31` trả `503`):
```csharp
catch (Exception ex)
{
    _logger.LogError(ex, "Gọi dịch vụ ML thất bại cho {Ref}", req.ExternalRef);
    throw new MlUnavailableException("Dịch vụ chấm điểm tạm thời không khả dụng", ex);
}
```
Ngoài ra, `Program.cs:155` đăng ký `AddHttpClient<MLService>()` với timeout mặc định 100s và không có retry/circuit breaker.
- **Tác động thực tế:** Khi `ml-service` bị chậm hoặc restart giữa buổi demo, giao dịch ngân hàng bị từ chối (`503`), không được lưu với trạng thái "chưa chấm điểm" và không fallback sang rule-only.
- **Cách khắc phục đề xuất:** Đặt timeout ngắn cho `HttpClient` (ví dụ `5s` trong `Program.cs`), thêm retry nhẹ hoặc fallback: khi ML lỗi, vẫn lưu `Transactions` với `RiskLevel = "Unscored"` (hoặc chạy rule-only nếu có Rule Engine) thay vì làm rơi giao dịch, hoặc đánh dấu `Scored = false` để job/retry chấm bù.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Tắt container `ml-service`, gửi giao dịch từ `bank-simulator` → giao dịch vẫn lưu vào DB (không mất dữ liệu), có trạng thái chờ chấm điểm hoặc chấm theo rule.

---

#### [OPS-01] Thiếu tài khoản `Manager` mặc định khi seed — tắc luồng demo Maker-Checker
- **Mức độ:** 🔴 CRITICAL (cho Demo)
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Program.cs:250-251`
- **Mô tả & bằng chứng:** `Program.cs` chỉ seed 1 `Officer` và 1 `Admin`, không có `Manager`:
```csharp
SeedUser("officer@bank.com", "Nguyễn Văn Officer", UserRole.Officer, officerPassword);
SeedUser("admin@bank.vn", "Quản trị viên hệ thống", UserRole.Admin, adminPassword);
```
- **Tác động thực tế:** Khi chạy `docker compose up` trên DB sạch để demo trước hội đồng, không có tài khoản `Manager` để đăng nhập xem Dashboard KPI hoặc phê duyệt Case Proposal (Maker-Checker), buộc Admin phải tạo tay rồi đổi mật khẩu tạm.
- **Cách khắc phục đề xuất:** Bổ sung `Seed:ManagerPassword` (fallback `Manager@123` ở Development) và `SeedUser("manager@bank.com", "Trần Thị Manager", UserRole.Manager, managerPassword);`.
- **Công sức ước tính:** S (< 1h)
- **Cách kiểm tra đã sửa xong:** Xóa volume `sqlserver_data`, chạy `docker compose up`, đăng nhập bằng `manager@bank.com` vào `/dashboard`.

---

### 🟠 HIGH

#### [BIZ-02] Duyệt `BlockAccount` trong Maker-Checker không thực sự khóa khách hàng; thiếu Auto-lock
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Models/Customer.cs:5-13`, `Controllers/CaseController.cs:551-561`
- **Mô tả & bằng chứng:** `Customer` chỉ có `CustomerId`, `FullName`, `AccountNumber`, `CreatedAt`, `DeletedAt` — không có `IsLocked`/`Status`/`LockedReason`. Khi Manager gọi `ApproveProposal` (`CaseController.cs:555-560`) cho đề xuất `BlockAccount` hoặc `RestrictTransaction`, code chỉ đổi `caseItem.Status = CaseStatuses.Approved` và đóng `Alert`, không cập nhật trạng thái tài khoản khách hàng. Đồng thời không có logic Auto-lock (`>= 10 CRITICAL / 5 phút`, blacklist, thiết bị bị đánh cắp).
- **Tác động thực tế:** Chức năng "Prevent / Disrupt" cốt lõi của hệ thống (khóa tài khoản sau phê duyệt Maker-Checker) mới chỉ dừng ở trạng thái hồ sơ, chưa phản ánh lên thực thể `Customer`.
- **Cách khắc phục đề xuất:** Thêm cột `Status` (`Active`/`Restricted`/`Locked`), `LockedAt`, `LockReason` vào `Customer` + migration; khi `ApproveProposal` duyệt `BlockAccount` thì cập nhật `Customer.Status = "Locked"` và ghi `AuditLog`. Với Auto-lock, giải thích rõ trong báo cáo hoặc bổ sung cơ chế khóa tạm thời có audit + quy trình Manager mở khóa để giữ triết lý *"con người ra quyết định cuối cùng"*.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Manager duyệt proposal `BlockAccount` → kiểm tra DB bảng `Customers` thấy `Status = 'Locked'` và có bản ghi `AuditLogs`.

---

#### [BIZ-03] Thiếu Job 2h chưa nhận Alert, Notification in-app và trạng thái SLA `AT RISK`
- **Mức độ:** 🟠 HIGH
- **Vị trí:** Toàn bộ `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/` (không có `IHostedService`) và `frontend/src/pages/alertShared.jsx:68-76`
- **Mô tả & bằng chứng:**
  - Không có `BackgroundService` nào quét các Alert ở trạng thái `New` quá 2 giờ để tạo thông báo cho Manager.
  - Không có bảng `Notifications`, controller `/api/notifications`, hay chuông thông báo ở `frontend/src/components/Header.jsx`.
  - SLA ở `alertShared.jsx:70-75` chỉ tính 2 trạng thái (`Quá hạn` vs bình thường), thiếu ngưỡng `AT RISK` (ví dụ đã tiêu tốn ≥ 75% thời gian SLA):
```javascript
const SLA_HOURS = { Critical: 4, High: 24, Medium: 48, Low: 72, Safe: 72 };
export const getBacklog = (alert, now) => {
  ...
  return { hours, overdue: hours > (SLA_HOURS[alert.riskLevel] ?? 168) };
};
```
- **Tác động thực tế:** Hội đồng hỏi về SLA 3 mức (`ON TIME / AT RISK / OVERDUE`) hoặc cơ chế cảnh báo Alert bị treo quá 2h sẽ không có giao diện/API chứng minh.
- **Cách khắc phục đề xuất:** Thêm `AT RISK` (≥ 75% `SLA_HOURS`) vào `alertShared.jsx` (rất nhanh, rủi ro thấp). Nếu cần Notification in-app: thêm bảng `Notifications` + `UnassignedAlertMonitorService : BackgroundService` chạy mỗi 5 phút kiểm tra `Status == "New" && CreatedAt <= UtcNow.AddHours(-2)` (kèm cờ `Escalated2hAt` để tránh gửi trùng) + bell icon polling ở `Header.jsx`.
- **Công sức ước tính:** S (< 1h) cho `AT RISK` SLA; M (1-4h) cho Notification + Job 2h.
- **Cách kiểm tra đã sửa xong:** Tạo Alert với `CreatedAt` lùi 3 giờ → UI hiển thị badge `AT RISK` (với High/Medium) hoặc `OVERDUE` (với Critical), và Manager nhận được 1 notification duy nhất.

---

#### [BIZ-04] Không có ràng buộc "tối đa 1 Case mở cho mỗi khách hàng" ở DB và Code
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Controllers/CaseController.cs:274-305`, `Data/AppDbContext.cs:45-58`
- **Mô tả & bằng chứng:** `CreatedCase` tạo thẳng `new Cases { CustomerId = alert.Transaction.CustomerId, ... }` mà không kiểm tra xem khách hàng đó có Case đang mở (`Open`, `Investigating`, `Rework`, `PendingApproval`) hay chưa, và `AppDbContext` không có unique filtered index.
- **Tác động thực tế:** 2 Officer mở Case từ 2 Alert khác nhau của cùng 1 khách hàng cùng lúc sẽ tạo ra 2 Case mở song song cho cùng 1 khách hàng, gây xung đột quyết định khóa/mở. *(Lưu ý: hệ thống hiện còn có tính năng `MergeAlertsIntoCase` với `SameDestination` và `MoneyTrail` — cần làm rõ với hội đồng xem ràng buộc "1 open case/customer" áp dụng cho `SameCustomer` hay toàn bộ).*
- **Cách khắc phục đề xuất:** Thêm unique filtered index trong `AppDbContext` cho `Cases(CustomerId)` với filter `Status IN ('Open','Investigating','Rework','PendingApproval') AND DeletedAt IS NULL` (hoặc `AND MergePattern = 'SameCustomer'`) và bắt `DbUpdateException` trả `409 Conflict` trong `CaseController`.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Gửi 2 request `POST /api/Case` đồng thời cho 2 Alert của cùng 1 khách hàng → 1 thành công (`201`), 1 trả `409 Conflict`.

---

#### [ML-01] Thiếu Top 3 yếu tố giải thích theo từng giao dịch tại ML Service & UI
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `fraud-detection-ml/api/main.py:63-70`, `frontend/src/pages/mlExplain.js:17-26`
- **Mô tả & bằng chứng:** `api/main.py` chỉ trả về `{"risk_score": risk_score, "is_fraud": ...}`. Trong khi đó `mlExplain.js` và `AdminRiskConfigController.cs:703-710` hardcode `FEATURE_META` từ `feature_importances_` toàn cục (Gini) và ngưỡng `threshold: 0.32`.
- **Tác động thực tế:** Hai giao dịch hoàn toàn khác nhau đều hiển thị cùng một thứ tự trọng số giải thích; nếu Admin đổi `AlertThreshold` trong trang Risk Config thì `mlExplain.js` vẫn hiển thị `0.32`.
- **Cách khắc phục đề xuất:** (1) Không gọi là SHAP nếu chưa dùng `shap.TreeExplainer`; dùng `TreeExplainer` (hoặc tính độ lệch chuẩn hóa / treeinterpreter trên `RandomForestClassifier` cho 1 dòng, mất ~2–5ms) trong `POST /predict` để trả `top_factors` (top 3 feature + đóng góp) và lưu JSON vào `Alert`/`Transactions`. (2) Lấy `AlertThreshold` động từ API thay vì hardcode `0.32` ở `mlExplain.js`.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Gọi `POST /predict` với 2 giao dịch khác nhau → `top_factors` trả về 3 yếu tố phản ánh đúng đặc trưng gây rủi ro của từng giao dịch.

---

#### [SEC-02] Lỗ hổng bảo mật nội bộ ML Service, lộ `VITE_API_KEY` ở Simulator, và CVE thư viện
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `docker-compose.yml:22-23,67`, `fraud-detection-ml/api/main.py:44-70`, `bank-simulator/src/api.js:2,15`
- **Mô tả & bằng chứng:**
  - `ml-service` mở port `8000:8000` ra host và không có API key nội bộ; bất kỳ ai gọi thẳng `http://localhost:8000/predict` đều truy cập được, `PredictPayload` không validate cận giá trị (`amount > 0`, `0 <= hour <= 23`).
  - `bank-simulator` nhúng `VITE_API_KEY` vào JS bundle (`bank-simulator/Dockerfile:10`), người dùng mở DevTools sẽ thấy key ingest.
  - Kết quả quét CVE:
    - `dotnet list package --vulnerable --include-transitive`: `System.IdentityModel.Tokens.Jwt 7.0.3` & `Microsoft.IdentityModel.JsonWebTokens 7.0.3` (**Moderate**, GHSA-59j7-ghrg-fj52); project Test dính thêm `SQLitePCLRaw.lib.e_sqlite3 2.1.6` (**High**), `System.Net.Http 4.3.0` (**High**), `System.Text.RegularExpressions 4.3.0` (**High**).
    - `npm --prefix frontend audit --omit=dev`: **3 High vulnerabilities** trên `follow-redirects` (1.16.0–1.16.1) và `react-router` / `react-router-dom` (7.0.0–7.18.4: DoS route-manifest & Prototype Pollution).
- **Tác động thực tế:** Dễ bị tấn công DoS/ô nhiễm dữ liệu hoặc khai thác CVE đã biết nếu deploy public.
- **Cách khắc phục đề xuất:**
  1. Bỏ expose port `8000:8000` ở `docker-compose.yml` (hoặc chỉ giữ trong mạng nội bộ Docker) và thêm header `X-Internal-Key` giữa Backend ↔ ML Service + validate `Field(gt=0)` / `Field(ge=0, le=23)` trong `PredictPayload`.
  2. Chạy `npm --prefix frontend audit fix` và nâng cấp `System.IdentityModel.Tokens.Jwt` lên bản vá mới nhất (8.x hoặc 7.7+).
  3. Giải thích rõ trong báo cáo: `bank-simulator` là công cụ mô phỏng thay cho Core Banking nội bộ trong môi trường demo.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Chạy lại `npm audit` và `dotnet list package --vulnerable` không còn High/Moderate CVE; gọi `POST /predict` không có `X-Internal-Key` trả `401/403`.

---

#### [DB-01] Kiểu `double` (`float`) cho tiền tệ, thiếu Index truy vấn nóng và Unique Index `Alerts(TransactionId)`
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.API/Models/Transactions.cs:9-13`, `Data/AppDbContext.cs:22-111`, `Controllers/DashboardController.cs:40-89`
- **Mô tả & bằng chứng:**
  - `Amount`, `OldBalanceOrg`, `NewBalanceOrig`, `OldBalanceDest`, `NewBalanceDest` dùng `double` (SQL `float`) thay vì `decimal(18,2)` — có thể gây sai số làm tròn dấu phẩy động trong tài chính.
  - Chưa có index trên `Transactions(TransactionTime)`, `Transactions(CustomerId)`, `Alerts(Status, AssignedTo, CreatedAt)`, và chưa có unique index `Alerts(TransactionId)` (khi `DeletedAt IS NULL`) để bảo vệ quy tắc `1 GD → 1 Alert` ở tầng DB.
  - `DashboardController.cs:40-89` thực hiện ~11 query đếm/group tuần tự trên `Transactions`, `Alerts`, `Cases` mỗi lần tải trang.
- **Tác động thực tế:** Khi replay dữ liệu lớn (PaySim / hàng trăm nghìn dòng), Dashboard chậm và có nguy cơ sai số tiền tệ hoặc trùng Alert khi có race condition.
- **Cách khắc phục đề xuất:** Thêm migration tạo các index nóng + unique filtered index `IX_Alerts_TransactionId_Active` (`DeletedAt IS NULL`). Đổi `double` sang `decimal(18,2)` nếu kịp regression test (hoặc ghi nhận rõ lý do tương thích float64 với scikit-learn nếu giữ `double`). Gộp các query `CountAsync` trên cùng bảng trong `DashboardController` thành 1 query `GroupBy(_ => 1)`.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Chạy migration trên DB sạch, kiểm tra `sys.indexes` trong SQL Server và đo thời gian `GET /api/Dashboard`.

---

#### [TEST-01] Thiếu test cho `AuthController.Login`, `AlertController` và toàn bộ ML Service
- **Mức độ:** 🟠 HIGH
- **Vị trí:** `backend/FraudRiskMgmt.API/FraudRiskMgmt.Tests/`, `fraud-detection-ml/`
- **Mô tả & bằng chứng (ảnh chụp ngày 2026-12-01):** Khi rà soát có 28 xUnit tests (`IngestServiceTests`, `PasswordRulesTests`, `RiskPolicyTests`, `WorkflowAndIntegrationTests`) và 5 Vitest tests; khi đó chưa có test cho đăng nhập sai mật khẩu, `AlertController` hoặc FastAPI. Bộ kiểm thử v1.0-final ngày 2026-12-09 đạt 42/42 gồm 33 xUnit, 5 Vitest và 4 pytest; các lỗ hổng cụ thể nêu trong finding này cần được đánh giá theo bộ test mới trước khi kết luận đã khắc phục.
- **Tác động thực tế:** Rủi ro hồi quy cao khi sửa code trong tuần cuối.
- **Cách khắc phục đề xuất:** Bổ sung tối thiểu:
  - `Auth_Login_WrongPassword_Returns401`
  - `Alert_Accept_Concurrent_OnlyOneSucceeds`
  - `Alert_Close_HighRiskCleared_Returns400`
  - `Case_ApproveProposal_SameMaker_Returns403`
  - `pytest` cho `ML /health` và `/predict` (valid payload + invalid `hour=99` → 422).
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** Chạy `dotnet test`, `npm test`, `pytest` đều pass 100%.

---

### 🟡 MEDIUM

#### [ARCH-02] Fat Controllers (`CaseController` 1.344 dòng, `AdminRiskConfigController` 717 dòng) & trùng lặp luồng `TransactionController.Predict`
- **Mức độ:** 🟡 MEDIUM
- **Vị trí:** `Controllers/CaseController.cs` (1.344 dòng), `Controllers/AdminRiskConfigController.cs` (717 dòng), `Controllers/TransactionController.cs:40-159`
- **Mô tả & bằng chứng:** Logic DFS MoneyTrail, nghiệp vụ Maker-Checker, thống kê SQL, đọc CSV đều nằm trực tiếp trong Controller. Ngoài ra `TransactionController.Predict` lặp lại logic chấm điểm ML + lưu `Transactions`/`Alert` của `IngestService` (nhưng lại không tạo `Customer` mới).
- **Tác động thực tế:** Khó bảo trì, dễ sót lỗi như bug nhỏ tại `CaseController.cs:472`:
```csharp
Notes = c.InvestigationNotes
    .OrderByDescending(n => n.CreatedAt)
    .Select(n => new CaseDetailNote
    {
        InvestigationNoteId = n.InvestigationNoteId,
        AuthorId = n.AuthorId,
        AuthorName = c.OpenedByUser.FullName, // BUG: lấy tên người mở Case thay vì n.Author.FullName
```
- **Cách khắc phục đề xuất:** Sửa ngay `n.Author.FullName` tại `CaseController.cs:472`. (Không nên refactor tách toàn bộ `CaseController` trong tuần cuối để tránh rủi ro hồi quy; chỉ ghi nhận làm điểm cải tiến).
- **Công sức ước tính:** S (< 1h) cho fix line 472; L (> 4h) nếu tách Service.
- **Cách kiểm tra đã sửa xong:** Kiểm tra `GET /api/Case/{id}` trả đúng tên tác giả ghi chú.

---

#### [SEC-03] Lịch sử Git từng chứa chuỗi cấu hình nhạy cảm & Docker chạy `root` / thiếu `HEALTHCHECK`
- **Mức độ:** 🟡 MEDIUM
- **Vị trí:** Git commit `b39eb05` trở về trước (`appsettings.json`), `backend/FraudRiskMgmt.API/Dockerfile`, `fraud-detection-ml/Dockerfile`, `docker-compose.yml:35`
- **Mô tả & bằng chứng:**
  - `git log -p` cho thấy trước commit `b39eb05`, `appsettings.json` từng commit `SecretKey: "FraudRiskMgmt_SuperSecret_Key_2026_Min32Chars!"` và `DefaultConnection`.
  - `docker-compose.yml:35` đặt `ASPNETCORE_ENVIRONMENT: "Development"` (mở Swagger UI).
  - Các `Dockerfile` đều chạy dưới quyền `root` và thiếu `HEALTHCHECK` ở `backend-api` (khiến `frontend` và `bank-simulator` có thể start trước khi API migrate xong DB).
  - `fraud-detection-ml/Dockerfile:5` cài gói trực tiếp không qua `requirements.txt` cố định phiên bản (`fastapi`, `uvicorn`, `pydantic`, `joblib`, `pandas` chưa pin version).
- **Tác động thực tế:** Nếu dùng lại key cũ ở production sẽ bị lộ từ git history; `docker compose up` có thể gặp lỗi khởi động chớp nhoáng nếu `backend-api` chưa sẵn sàng.
- **Cách khắc phục đề xuất:** Tạo `fraud-detection-ml/requirements.txt` pin đủ version; thêm `HEALTHCHECK` cho `backend-api` (kèm endpoint `/health`) và `depends_on: backend-api: condition: service_healthy`; dùng key mới trong `.env`.
- **Công sức ước tính:** M (1-4h)
- **Cách kiểm tra đã sửa xong:** `docker compose ps` hiển thị `(healthy)` cho `sqlserver`, `ml-service`, `backend-api`.

---

#### [FE-01] Polling 3s thiếu `AbortController`, hardcode `0.32` ở `mlExplain.js`, bundle `banner.png` 1.72 MB
- **Mức độ:** 🟡 MEDIUM
- **Vị trí:** `frontend/src/pages/AlertListPage.jsx:20,100-120`, `frontend/src/pages/mlExplain.js:4-5`, `frontend/src/assets/banner.png`
- **Mô tả & bằng chứng:**
  - `AlertListPage.jsx` gọi API mỗi 3s (`POLL_INTERVAL_MS = 3000`) dựa vào `requestSeqRef` nhưng không truyền `AbortController.signal` cho Axios khi unmount.
  - `mlExplain.js` hardcode `threshold: 0.32` dù Admin có thể đổi `AlertThreshold` động.
  - `vite build` cảnh báo chunk `index-RY405K2P.js` đạt `551.66 kB` (> 500 kB) và `banner-BpqqVk1c.png` nặng `1,724.57 kB`.
  - `AuthContext.jsx:55` lưu JWT trong `localStorage` (chấp nhận được cho đồ án nhưng cần lưu ý chống XSS tuyệt đối; hiện chưa phát hiện `dangerouslySetInnerHTML` trong `frontend/src`).
- **Tác động thực tế:** Tốn băng thông khi tải trang Login lần đầu (`1.72 MB` ảnh), hiển thị ngưỡng `0.32` sai lệch nếu Admin thay đổi cấu hình.
- **Cách khắc phục đề xuất:** Nén `banner.png` (chuyển sang `.webp` ~100–200 KB), thêm `React.lazy` cho các trang Admin/Dashboard, truyền `signal` vào Axios ở `AlertListPage`.
- **Công sức ước tính:** S (< 1h)
- **Cách kiểm tra đã sửa xong:** Chạy `npm --prefix frontend run build` không còn cảnh báo chunk > 500 kB.

---

#### [ML-02] Độ nhạy cực cao với sai lệch số dư (`errorBalanceOrig` 45.18%) & sai khác nhỏ ở `model_comparison.csv`
- **Mức độ:** 🟡 MEDIUM
- **Vị trí:** `fraud-detection-ml/ML_MODEL_CARD.md:66,75,109-114`, `reports/model_comparison.csv:2`
- **Mô tả & bằng chứng:** `ML_MODEL_CARD.md` đã tự chứng minh trung thực: khi thêm nhiễu chuẩn $\sigma = 1\%$ vào số dư, F1 tụt từ `0.9976` xuống `0.6544` vì `errorBalanceOrig` chiếm `45.18%` Gini importance. Ngoài ra `model_comparison.csv` ghi ngưỡng `0.379446` (trước tuning), còn model cuối sau `RandomizedSearchCV` dùng ngưỡng `0.32` (dễ gây hiểu nhầm nếu hội đồng mở file CSV đối chiếu).
- **Tác động thực tế:** Hội đồng có thể chất vấn tại sao F1 quá cao (`0.9976`) và vì sao CSV ghi `0.3794` nhưng hệ thống dùng `0.32`.
- **Cách khắc phục đề xuất:** Ghi chú rõ trong Slide/Báo cáo (và/hoặc cột chú thích trong UI) rằng `0.3794` là ngưỡng của cấu hình mặc định trong bước so sánh 4 thuật toán, còn `0.32` là ngưỡng tối ưu trên tập Validation sau `RandomizedSearchCV` của model Random Forest cuối cùng.
- **Công sức ước tính:** S (< 1h)
- **Cách kiểm tra đã sửa xong:** Đối chiếu số liệu giữa `ML_MODEL_CARD.md`, `AdminRiskConfigPage` và Slide hoàn toàn khớp.

---

### 🟢 LOW

#### [DOC-01] Thiếu `README.md` ở thư mục gốc & còn code comment thừa, 4 warning CS8602
- **Mức độ:** 🟢 LOW
- **Vị trí:** Thư mục gốc (chưa có `README.md`), `AlertController.cs:344-437`, `api/main.py:1-28`, `PrivateRoute.jsx:1-16`, `CaseController.cs:459,914,926,1331` (CS8602)
- **Mô tả & bằng chứng:** Thiếu hướng dẫn chạy `docker compose up`, tài khoản demo từng role, và sơ đồ kiến trúc ở root; còn vài đoạn code comment cũ và 4 compiler warning `CS8602` khi build Release.
- **Cách khắc phục đề xuất:** Dọn code comment thừa, sửa 4 warning CS8602, viết `README.md` chuẩn bị cho nộp đồ án.
- **Công sức ước tính:** S (< 1h)
- **Cách kiểm tra đã sửa xong:** `dotnet build -c Release` có `0 Warning(s)`, `README.md` có đủ hướng dẫn Docker & tài khoản demo.

---

## 4. Ma trận phân quyền Backend (Endpoint × Role)

| Controller | Endpoint | Roles được phép (`[Authorize]`) | Kiểm tra sở hữu / IDOR | Đánh giá |
| :--- | :--- | :--- | :--- | :---: |
| `AuthController` | `POST /api/Auth/login` | `AllowAnonymous` + `RateLimit("LoginLimiter")` | **LỖI: Không verify password** | 🔴 |
| `AuthController` | `POST /api/Auth/change-password` | Authenticated (`[Authorize]`) | Lấy `userId` từ JWT claims | ✅ |
| `IngestController` | `POST /api/ingest/transactions`, `.../escalate` | `[AllowAnonymous]` + `[ApiKey]` | Constant-time compare `X-Api-Key` | ✅ |
| `TransactionController` | `POST /api/Transaction/predict` | `Officer` | Không có check customer ownership (Officer dùng để test) | ⚠️ Trùng `Ingest` |
| `AlertController` | `GET /api/Alert`, `GET /api/Alert/{id}` | `Officer, Manager` | `ApplyOfficerVisibility`: Officer chỉ thấy của mình + `New` | ✅ |
| `AlertController` | `PUT /api/Alert/{id}/assign` | `Manager` | Check `OfficerId` hợp lệ | ✅ |
| `AlertController` | `PUT /api/Alert/{id}/accept`, `.../close` | `Officer` | `Accept`: atomic `AssignedTo == null`; `Close`: `AssignedTo == userId` | ✅ |
| `CaseController` | `GET /api/Case`, `GET /api/Case/{id}` | `Officer, Manager` | Officer chỉ thấy `OpenedBy == userId`; Manager thấy hết | ✅ |
| `CaseController` | `POST /api/Case`, `merge-preview`, `merge`, `.../alerts`, `.../investigate`, `.../notes`, `.../proposals`, `.../submit-for-approval` | `Officer` | Kiểm tra `alert.AssignedTo == userId` & `caseItem.OpenedBy == userId` | ✅ |
| `CaseController` | `PUT /api/Case/{id}/proposals/{pid}/approve`, `.../reject` | `Manager` | Chặn `caseItem.OpenedBy == userId` (`Forbid()`) | ✅ |
| `DashboardController` | `GET /api/Dashboard` | `Manager` | Chỉ Manager | ✅ |
| `UserController` | `GET /api/User/officers` | `Manager` | Chỉ Manager | ✅ |
| `AdminUsersController` | `GET/POST/PUT /api/admin/users/*` | `Admin` | Chặn tự khóa / tự đổi role / khóa Admin cuối cùng | ✅ |
| `AdminRiskConfigController` | `GET/POST /api/admin/risk-config/*` | `Admin` | Maker-Checker: chặn tự duyệt/tự từ chối (`403`) | ✅ |
| `AdminAuditLogsController` | `GET /api/admin/audit-logs`, `.../export` | `Admin` | CSV injection escaped | ✅ |

---

## 5. Những điều đang làm tốt (Giữ nguyên, không sửa nhầm)

1. **JWT Revocation tức thì (`Program.cs:35-72`)**: `OnTokenValidated` đối chiếu DB (`IsActive`, `DeletedAt`, `Role`, `SecurityStamp`, `MustChangePassword`) ở mọi request — khóa tài khoản hoặc đổi quyền là token cũ vô hiệu hóa ngay lập tức.
2. **Audit Log bất biến (`Migrations/20261125161426_AddAuditLogImmutabilityAndIndexes.cs:50-59`)**: Có SQL Server Trigger `TR_AuditLogs_Immutable` (`INSTEAD OF UPDATE, DELETE`) bảo vệ toàn vẹn dấu vết kiểm toán ngay cả ở tầng DB.
3. **Chống Race Condition khi nhận Alert & cập nhật Case/Policy**: `AcceptAlert` dùng `ExecuteUpdateAsync` nguyên tử; `Case`, `Alert`, `RiskPolicyConfig` đều có `[Timestamp] RowVersion` xử lý `DbUpdateConcurrencyException`.
4. **Maker-Checker trên `RiskPolicyConfig` (`AdminRiskConfigController.cs`)**: Có đủ luồng `propose → simulate → approve/reject/cancel`, chống tự duyệt (`403`), diff JSON vào Audit Log và invalidate `IMemoryCache`.
5. **Độ trung thực & chiều sâu của ML Notebook (`fraud_model_training.ipynb` & `ML_MODEL_CARD.md`)**: Chia 60/20/20 trước khi SMOTE, chọn ngưỡng trên Validation, làm đủ Ablation, Temporal Split, `GroupShuffleSplit`, Permutation Test, Bootstrap CI và Noise Stress Test.

---

## 6. Lộ trình 1 tuần đến bản FINAL (Ưu tiên: Mức độ × Công sức)

- **Ngày 1–2 (Blocker & Security):**
  - Sửa `[SEC-01]` (`AuthController.Login` verify password) + viết test bắt buộc.
  - Sửa `[OPS-01]` (seed tài khoản `Manager` mặc định).
  - Sửa `[SEC-02]` (ẩn port 8000 ML service ra ngoài hoặc thêm `X-Internal-Key`, Pydantic validation, `npm audit fix`, nâng `System.IdentityModel.Tokens.Jwt`).
  - Sửa `[ARCH-02]` bug nhỏ `n.Author.FullName` tại `CaseController.cs:472`.
- **Ngày 3–4 (Nghiệp vụ cốt lõi & Resilience):**
  - Sửa `[ARCH-01]` (timeout 5s + fallback lưu giao dịch `Unscored` / rule-only khi ML chết).
  - Sửa `[BIZ-02]` (thêm trạng thái `Locked` cho `Customer` khi Manager duyệt `BlockAccount`).
  - Sửa `[BIZ-03]` (thêm trạng thái `AT RISK` SLA trên UI; cân nhắc thêm Notification + Job 2h nếu đủ thời gian).
  - Sửa `[ML-01]` (trả Top 3 yếu tố theo từng giao dịch từ `api/main.py` hoặc đồng bộ ngưỡng động).
  - Sửa `[DB-01]` (thêm index nóng & unique index `Alerts(TransactionId)` + gộp query Dashboard).
- **Ngày 5 (Test, Docker & Cleanup):**
  - Bổ sung unit/integration test (`[TEST-01]`), tạo `requirements.txt` & `HEALTHCHECK` cho `backend-api` (`[SEC-03]`).
  - Nén `banner.png`, dọn dead code, xử lý 4 warning `CS8602`, viết `README.md` (`[FE-01]`, `[DOC-01]`).
- **Ngày 6 — 🚩 MỐC FREEZE CODE (Cuối ngày 6):**
  - Chạy toàn bộ `verify.ps1` + `docker compose up --build` từ volume sạch + test kịch bản demo E2E (Simulator → ML → Alert → Self-assign → Case → Maker-Checker → Lock Customer → Audit Log).
  - **Sau mốc Freeze Code: TUYỆT ĐỐI không thêm tính năng, chỉ sửa lỗi blocker nếu phát sinh khi test demo.**
- **Ngày 7 (Buffer & Chuyển sang Word/Slide):**
  - Chốt tag/commit FINAL, chụp ảnh màn hình phục vụ viết báo cáo Word và Slide bảo vệ.

---

## 7. Danh sách CẦN XÁC MINH

1. **`docker compose up` từ máy sạch:** Chưa chạy thực tế Docker daemon trong phiên rà soát này.
   - *Lệnh kiểm tra:* `Copy-Item .env.example .env; docker compose up --build -d; docker compose ps; docker compose logs backend-api`
2. **File `docs/` hoặc tài liệu Word khóa luận:** Chưa thấy file báo cáo Word/PDF trong repo để đối chiếu xem bạn đang mô tả Hybrid 6 rule hay chỉ ML + hậu kiểm thủ công.
3. **Hiệu năng SQL Server với dữ liệu lớn:** Các test backend hiện chạy trên SQLite In-Memory (`28/28 passed`), chưa đo query plan thực tế trên SQL Server với 100k+ dòng `Transactions`.

---

## 8. Bộ câu hỏi phản biện hội đồng & Gợi ý trả lời

1. **Hội đồng:** *"Vì sao chọn ngưỡng `0.32` mà không dùng `0.50` mặc định, và vì sao `model_comparison.csv` lại ghi `0.3794`?"*
   - **Điểm yếu hiện tại:** Hai con số dễ gây nhầm lẫn nếu không giải thích rõ.
   - **Cách trả lời:** PaySim mất cân bằng nặng (chỉ 0.30% gian lận trong `TRANSFER`/`CASH_OUT`). Ngưỡng `0.50` mặc định không tối ưu cho F1. Trong bước so sánh sơ bộ 4 thuật toán (`model_comparison.csv`), Random Forest mặc định đạt ngưỡng `0.3794`; sau khi tuning `RandomizedSearchCV` trên Validation, ngưỡng tối ưu F1 hội tụ về `0.3200`. Toàn bộ việc chọn ngưỡng thực hiện trên tập Validation độc lập, không chạm tập Test.
2. **Hội đồng:** *"F1 `0.9976` và ROC-AUC `0.9985` có phải do data leakage từ `oldbalance`/`newbalance` không?"*
   - **Điểm yếu hiện tại:** Nếu trả lời chung chung sẽ bị bắt bẻ ngay vì PaySim nổi tiếng về `errorBalanceOrig`.
   - **Cách trả lời:** Thừa nhận thẳng thắn PaySim là dữ liệu mô phỏng có tín hiệu kế toán số dư rất sạch (`errorBalanceOrig` chiếm 45.18% trọng số). Nhóm đã chứng minh không leak nhãn bằng 4 phép kiểm chứng trong notebook: Ablation Study (bỏ `errorBalance*` PR-AUC vẫn đạt `0.9457`), Temporal Split (train 80% đầu, test 20% cuối), `GroupShuffleSplit` theo `nameDest`, và Stress Test nhiễu số dư ($\sigma=1\%, 5\%, 15\%$) để chỉ rõ giới hạn khi đưa ra Core Banking thật.
3. **Hội đồng:** *"Hệ thống nói tích hợp Hybrid 6 rule và Auto-lock, vậy 6 rule đó nằm ở file nào, và Auto-lock có mâu thuẫn với triết lý 'con người ra quyết định cuối' không?"*
   - **Điểm yếu hiện tại:** Code hiện tại **chưa cài** 6 rule và Auto-lock.
   - **Cách trả lời:** Trước khi bảo vệ, cần **quyết định dứt khoát**: hoặc cài đặt (hoặc bổ sung Rule Engine tối giản) trong tuần này, hoặc chỉnh lại Slide/Word đúng với kiến trúc thật hiện tại (*ML cho `TRANSFER`/`CASH_OUT` + Hậu kiểm thủ công theo ngưỡng `LargeAmount` cho các loại GD khác + Maker-Checker phê duyệt khóa*). Nếu có Auto-lock, giải thích đó là *tạm khóa phòng ngừa khẩn cấp (Disrupt)* và vẫn cần Manager rà soát mở khóa/xác nhận.
4. **Hội đồng:** *"Tại sao dùng hậu kiểm (post-transaction) mà không chặn giao dịch real-time?"*
   - **Cách trả lời:** Trong ngân hàng thực tế, việc chặn nhầm (False Positive) ngay lúc thanh toán gây gián đoạn trải nghiệm khách hàng nghiêm trọng và đòi hỏi SLA < 50ms ở Core Banking. Hệ thống định vị là **Risk Management Platform** (không phải Payment Gateway inline blocker), cho phép giao dịch hoàn tất, chấm điểm bất đồng bộ gần real-time để đội ngũ AML/Fraud điều tra, gom nhóm (Money Mule / Layering) và quyết định khóa qua Maker-Checker.
5. **Hội đồng:** *"Nếu ML Service chết hoặc có 2 Officer cùng nhận 1 Alert thì hệ thống xử lý thế nào?"*
   - **Cách trả lời:** (Sau khi sửa `[ARCH-01]`) Hệ thống có timeout ngắn và fallback lưu giao dịch an toàn không làm mất dữ liệu. Với race condition, `AcceptAlert` dùng `ExecuteUpdateAsync` nguyên tử ở DB (`Status == New && AssignedTo == null`), còn `Case`/`Alert`/`RiskPolicy` dùng `RowVersion` (Optimistic Concurrency).
