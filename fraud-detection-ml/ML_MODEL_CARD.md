# ML Model Card — Hệ thống Quản lý Rủi ro Gian lận Giao dịch Ngân hàng (FraudRiskMgmt)

## 1. Thông tin tổng quan (Model Details)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên hệ thống** | Hệ thống quản lý rủi ro gian lận trong giao dịch ngân hàng tích hợp học máy (`FraudRiskMgmt`) |
| **Tệp đóng gói triển khai (Production Artifact)** | `models/random_forest.pkl` (~1.1 MB, nén `compress=3` qua `joblib`) |
| **Phiên bản mô hình** | `1.0.0` |
| **Thời điểm huấn luyện** | `2026-11-20T09:31:01` |
| **Thuật toán chính** | `RandomForestClassifier` (`scikit-learn 1.9.0`) |
| **Chiến lược xử lý mất cân bằng** | Trọng số lớp tự động theo từng cây (`class_weight='balanced_subsample'`) |
| **Siêu tham số tối ưu (Production)** | `n_estimators=150`, `max_depth=None`, `min_samples_leaf=1`, `max_features='sqrt'`, `max_samples=0.5`, `random_state=42` |
| **Ngưỡng quyết định vận hành** | `0.32` (tối ưu F1-Score trên tập Validation độc lập) |
| **Dịch vụ suy luận** | FastAPI (`POST /predict`), nhận 8 đặc trưng số học và trả về xác suất rủi ro `risk_score ∈ [0, 1]` |

---

## 2. Mục đích sử dụng & Phạm vi áp dụng (Intended Use & Scope)

### 2.1. Mục đích sử dụng
* Chấm điểm rủi ro gian lận theo thời gian thực cho các giao dịch ngân hàng trực tuyến trước khi chuyển sang bộ quy tắc phân tầng nghiệp vụ (`RiskPolicy`) và quy trình điều tra cảnh báo (`Alert` / `Case`).
* Cung cấp trọng số quan trọng đặc trưng toàn cục (`feature_importances_`) phục vụ tham chiếu giải thích trên giao diện điều tra viên và trang cấu hình quản trị.

### 2.2. Phạm vi loại giao dịch
* **Luồng chấm điểm ML (`TRANSFER`, `CASH_OUT`)**: Toàn bộ `8,213` ca gian lận trong bộ dữ liệu PaySim đều tập trung ở hai loại giao dịch chuyển khoản và rút tiền mặt. Mô hình chỉ huấn luyện và suy luận trên hai loại này.
* **Luồng quy tắc & hậu kiểm (`PAYMENT`, `CASH_IN`, `DEBIT`)**: Không đưa qua mô hình ML (tránh suy luận ngoài phân phối huấn luyện); được lưu trực tiếp ở trạng thái `Safe` (`RiskScore = 0`) và hỗ trợ tạo cảnh báo hậu kiểm thủ công theo ngưỡng giá trị giao dịch (`LargeAmount`).

---

## 3. Dữ liệu huấn luyện & Kỹ thuật đặc trưng (Data & Feature Engineering)

### 3.1. Nguồn dữ liệu & Phân chia tập mẫu
* **Bộ dữ liệu gốc**: PaySim (`PS_20174392719_1491204439457_log.csv`) gồm **6,362,620** giao dịch, trong đó có **8,213** ca gian lận (**0.13%**).
* **Sau khi lọc `TRANSFER` và `CASH_OUT`**: **2,770,409** giao dịch, giữ nguyên **8,213** ca gian lận (**0.30%**).
* **Chiến lược chia dữ liệu (60% / 20% / 20%, phân tầng theo nhãn `isFraud`, `random_state=42`)**:
  * **Tập huấn luyện (Train – 60%)**: `1,662,245` giao dịch.
  * **Tập kiểm định (Validation – 20%)**: `554,082` giao dịch (dùng để so sánh mô hình và chọn ngưỡng tối ưu).
  * **Tập kiểm thử độc lập (Test – 20%)**: `554,082` giao dịch (`1,643` ca gian lận, `552,439` giao dịch hợp lệ — chỉ đánh giá cuối cùng).

### 3.2. Danh sách 8 đặc trưng đầu vào của mô hình triển khai (`random_forest.pkl`)

Đặc trưng `is_merchant` đã được loại bỏ vì sau khi lọc `TRANSFER` và `CASH_OUT`, toàn bộ tài khoản đích đều là khách hàng (`C...`), khiến `is_merchant` luôn bằng `0`.

| Thứ tự | Tên đặc trưng (`FEATURES`) | Công thức / Ý nghĩa nghiệp vụ | Trọng số quan trọng (Gini) |
| :---: | :--- | :--- | :---: |
| 1 | `errorBalanceOrig` | `oldbalanceOrg - newbalanceOrig - amount` (Sai lệch biến động số dư nguồn) | **45.18%** (`0.4518`) |
| 2 | `oldbalanceOrg` | Số dư tài khoản nguồn trước giao dịch | **19.59%** (`0.1959`) |
| 3 | `newbalanceOrig` | Số dư tài khoản nguồn sau giao dịch | **10.74%** (`0.1074`) |
| 4 | `newbalanceDest` | Số dư tài khoản đích sau giao dịch | **7.99%** (`0.0799`) |
| 5 | `amount` | Giá trị giao dịch | **5.13%** (`0.0513`) |
| 6 | `errorBalanceDest` | `newbalanceDest - oldbalanceDest - amount` (Sai lệch biến động số dư đích) | **4.75%** (`0.0475`) |
| 7 | `oldbalanceDest` | Số dư tài khoản đích trước giao dịch | **3.40%** (`0.0340`) |
| 8 | `hour` | `step % 24` — Khung giờ phát sinh giao dịch trong ngày (`0–23`) | **3.23%** (`0.0323`) |

---

## 4. Kết quả thực nghiệm & Đánh giá hiệu năng (Evaluation)

### 4.1. So sánh 4 thuật toán & 2 phương pháp xử lý mất cân bằng (trên tập Validation)

Tất cả mô hình được đánh giá trên tập Validation (`554,082` dòng) tại ngưỡng tối ưu F1 riêng của từng mô hình; riêng SMOTE chỉ áp dụng bên trong pipeline trên tập Train (`sampling_strategy=0.1`) để tránh rò rỉ dữ liệu.

| Mô hình | Xử lý mất cân bằng | Precision | Recall | F1-Score | ROC-AUC | PR-AUC | Ngưỡng tối ưu | Thời gian (s) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Random Forest** | **Trọng số lớp** | **0.9994** | **0.9970** | **0.9982** | **0.9987** | **0.9976** | **0.3794** | 42.4 |
| Random Forest | SMOTE | 0.9982 | 0.9976 | 0.9979 | 0.9990 | 0.9977 | 0.6398 | 51.2 |
| XGBoost | Trọng số lớp | 0.9567 | 0.9677 | 0.9622 | 0.9984 | 0.9938 | 0.9867 | 13.3 |
| XGBoost | SMOTE | 0.9378 | 0.9817 | 0.9593 | 0.9982 | 0.9931 | 0.7205 | 16.1 |
| LightGBM | SMOTE | 0.6038 | 0.9592 | 0.7411 | 0.9787 | 0.5793 | 1.0000 | 10.1 |
| Logistic Regression | SMOTE | 0.7462 | 0.5350 | 0.6232 | 0.9790 | 0.6255 | 0.9474 | 2.2 |
| Logistic Regression | Trọng số lớp | 0.7747 | 0.4480 | 0.5677 | 0.9758 | 0.5493 | 0.9997 | 3.4 |
| LightGBM | Trọng số lớp | 0.0153 | 0.9970 | 0.0302 | 0.9031 | 0.0153 | 1.0000 | 5.5 |

Sau bước tìm kiếm ngẫu nhiên `RandomizedSearchCV` (3-fold Stratified CV trên mẫu `400,000` giao dịch, `PR-AUC CV = 0.9958`) và huấn luyện lại trên toàn bộ `1,662,245` dòng Train, ngưỡng tối ưu trên Validation hội tụ về **`0.3200`**.

### 4.2. Hiệu năng mô hình triển khai (`random_forest.pkl`) trên tập Test (`554,082` giao dịch, ngưỡng `0.32`)

| Chỉ số | Giá trị trên Test | Khoảng tin cậy 95% (500 lần Bootstrap) | Độ ổn định qua 5 Seed (`7, 21, 123, 2024, 31415`) |
| :--- | :---: | :---: | :---: |
| **Precision** | **99.88%** (`0.9988`) | `[0.9970, 1.0000]` | `0.9995 ± 0.0011` |
| **Recall** | **99.63%** (`0.9963`) | `[0.9931, 0.9988]` | `0.9956 ± 0.0008` |
| **F1-Score** | **99.76%** (`0.9976`) | `[0.9957, 0.9991]` | `0.9976 ± 0.0005` |
| **ROC-AUC** | **99.85%** (`0.9985`) | — | — |
| **PR-AUC** | **99.70%** (`0.9970`) | — | `0.9959 ± 0.0005` |

* **Phân tích lỗi trên tập Test (`554,082` giao dịch)**: Tổng cộng chỉ có **8 ca phân loại sai**, gồm **6 ca bỏ sót gian lận (`False Negative`)** và **2 ca báo nhầm (`False Positive`)** trên `552,439` giao dịch hợp lệ.
* **Kiểm thử trên toàn bộ 6,362,620 giao dịch PaySim**: Bắt đúng `8,202 / 8,213` ca gian lận; bỏ sót `11` ca (`0.13%`); báo nhầm `5 / 6,354,407` giao dịch sạch (`0.0001%`).

### 4.3. Kiểm chứng độ vững & Loại trừ rò rỉ dữ liệu (Ablation & Robustness Audits)

1. **Tác động của cặp đặc trưng sai lệch số dư (Ablation Study trên Validation)**:
   * Đủ 8 đặc trưng: `PR-AUC = 0.9938`
   * Bỏ `errorBalanceOrig` và `errorBalanceDest` (còn 6 đặc trưng): `PR-AUC = 0.9457` (giảm `0.0481`)
   * Chỉ giữ `hour + amount`: `PR-AUC = 0.2221`
2. **Kiểm tra chia theo thời gian (Temporal Split: Train 80% bước đầu, Test 20% bước cuối)**:
   * Random Forest đạt `PR-AUC = 1.0000`, `F1 @0.32 = 0.9996` (dù tỷ lệ gian lận ở 20% bước cuối tăng lên `0.77%` so với `0.30%` toàn cục).
3. **Kiểm tra chia theo nhóm tài khoản đích (`GroupShuffleSplit` trên `nameDest`)**:
   * Đạt `PR-AUC = 0.9957`, `F1 @0.32 = 0.9976` — chứng minh mô hình không học vẹt mã tài khoản đích lặp lại.
4. **Kiểm tra xáo trộn nhãn (`Permutation Test`)**:
   * Khi xáo trộn ngẫu nhiên `y_train`, mô hình không thể dự đoán được nhãn thật, loại trừ khả năng rò rỉ dữ liệu từ biến đầu vào.

---

## 5. Phép thử chịu nhiễu số dư & Thí nghiệm mở rộng (Stress Test & Robustness Experiments)

Bộ dữ liệu PaySim được sinh từ mô hình mô phỏng giao dịch di động, trong đó phần lớn ca gian lận tuân theo quy luật rút cạn số dư nguồn (`oldbalanceOrg > 0`, `newbalanceOrig == 0`, `errorBalanceOrig ≈ 0`). Để đánh giá khả năng thích nghi khi số dư đầu vào có sai số đồng bộ trong thực tế, hệ thống thực hiện kiểm thử bằng cách nhân nhiễu chuẩn $\mathcal{N}(1, \sigma^2)$ vào các cột số dư trên tập Test (`554,082` dòng) và lưu toàn bộ kết quả tại `reports/step2_defense_metrics.json`.

### 5.1. Nhóm 1: Mô hình triển khai (`random_forest.pkl`, 8 đặc trưng, `threshold = 0.32`)

Đo trên hai giao thức tiêm nhiễu:
* **Giao thức A (Notebook gốc — tiêm nhiễu lên 2 cột `oldbalanceOrg`, `newbalanceDest`)**:
  * $\sigma = 0\%$: `F1 = 0.9976`, `PR-AUC = 0.9970`
  * $\sigma = 1\%$: `F1 = 0.6544`, `PR-AUC = 0.7823`
  * $\sigma = 5\%$: `F1 = 0.5301`, `PR-AUC = 0.5212`
  * $\sigma = 15\%$: `F1 = 0.3671`, `PR-AUC = 0.2956`
* **Giao thức B (`step2_experiments.py` — tiêm nhiễu đồng thời lên cả 4 cột số dư `oldbalanceOrg`, `newbalanceOrig`, `oldbalanceDest`, `newbalanceDest`, `seed=123`)**:

| Mức nhiễu số dư ($\sigma$) | Precision | Recall | F1-Score | ROC-AUC | PR-AUC |
| :--- | :---: | :---: | :---: | :---: | :---: |
| $\sigma = 0\%$ (Dữ liệu sạch) | `0.9988` | `0.9945` | **`0.9966`** | `0.9985` | `0.9969` |
| $\sigma = 1\%$ (4 cột số dư) | `0.8282` | `0.4900` | **`0.6157`** | `0.9622` | `0.6903` |
| $\sigma = 5\%$ (4 cột số dư) | `0.5016` | `0.4912` | **`0.4963`** | `0.9483` | `0.3817` |

*Nhận xét*: Do đặc trưng kế toán `errorBalanceOrig` chiếm `45.18%` trọng số, khi cả 4 cột số dư cùng chịu nhiễu $\sigma = 1\%$, `Recall` của mô hình chuẩn giảm từ `0.9945` xuống `0.4900` (`F1 = 0.6157`).

### 5.2. Nhóm 2: Mô hình thí nghiệm huấn luyện tăng cường nhiễu (`rf_robust`, 12 đặc trưng, $\sigma_{\text{train}} = 1.5\%$) & Quét ngưỡng

Để kiểm chứng giải pháp khắc phục độ nhạy nhiễu mà không làm xáo trộn artifact triển khai hiện tại, nhóm thực hiện thí nghiệm mở rộng huấn luyện `rf_robust` (`12` đặc trưng gồm `8` đặc trưng gốc + `origDrainRatio`, `isFullDrain`, `destZeroBoth`, `isOddHour`; `max_depth=18`, `n_estimators=150`) trên tập Train trộn dữ liệu sạch và dữ liệu tiêm nhiễu $\sigma = 1.5\%$, sau đó quét ngưỡng `0.20 → 0.90` trên tập Validation trộn (`50%` sạch + `50%` nhiễu $\sigma = 1\%$):

1. **Kết quả quét ngưỡng trên tập Validation trộn (`exp3c_robust_threshold_sweep`)**:
   * Tại ngưỡng mặc định `0.30–0.35`: `Precision` chỉ đạt `0.6314–0.6500` (báo nhầm nhiều trên dữ liệu sạch).
   * Khi tăng ngưỡng từ `0.20` lên `0.90`, `F1-Score` trên Validation tăng đều từ `0.7411` lên **`0.9374`** (`Precision = 0.9670`, `Recall = 0.9096`).
2. **Đối chiếu hiệu năng trên tập Test (Giao thức nhiễu 4 cột số dư)**:

| Cấu hình mô hình | Ngưỡng | F1 ($\sigma = 0\%$) | F1 ($\sigma = 1\%$) | F1 ($\sigma = 5\%$) | PR-AUC ($\sigma = 1\%$) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `rf_12` (Huấn luyện chỉ dữ liệu sạch, `max_depth=18`) | `0.32` | `0.9979` | `0.2256` | `0.2073` | — |
| `random_forest.pkl` (Triển khai hiện tại, `max_samples=0.5`) | `0.32` | **`0.9966`** | `0.6157` | `0.4963` | `0.6903` |
| `rf_robust` (Tăng cường nhiễu $\sigma=1.5\%$, ngưỡng mặc định) | `0.32` | `0.8049` | `0.7589` | `0.6280` | `0.9604` |
| **`rf_robust` (Tăng cường nhiễu $\sigma=1.5\%$, sau chỉnh ngưỡng)** | **`0.90`** | **`0.9951`** | **`0.8686`** | **`0.6051`** | **`0.9604`** |

*Kết luận kỹ thuật*: Việc kết hợp huấn luyện tăng cường nhiễu với hiệu chỉnh ngưỡng lên `0.90` giúp nâng `F1` trong môi trường nhiễu $\sigma = 1\%$ lên **`0.8686`** (`PR-AUC = 0.9604`, vượt trội so với `0.6157` của mô hình triển khai) trong khi vẫn duy trì `F1 = 0.9951` (`Precision = 1.0000`, `Recall = 0.9903`) trên dữ liệu sạch. Trong phiên bản đồ án `v1.0`, hệ thống giữ nguyên `random_forest.pkl` (`0.32`) để đồng bộ kịch bản mô phỏng PaySim và ghi nhận `rf_robust (threshold=0.90)` làm cấu hình khuyến nghị khi tích hợp Core Banking thực tế.

### 5.3. Nhóm 3: Các kết quả thực nghiệm âm (Negative Results) & Giới hạn mô hình

1. **Luật cứng 1 dòng rất mạnh trên PaySim sạch nhưng sụp đổ khi có nhiễu**: Quy tắc `(oldbalanceOrg > 0) & (newbalanceOrig == 0) & (abs(errorBalanceOrig) < 1e-5)` đạt `F1 = 0.9880` trên dữ liệu sạch nhưng giảm về **`0.0000`** ngay ở mức nhiễu $\sigma = 1\%$ do điều kiện so sánh bằng tuyệt đối bị phá vỡ.
2. **Bổ sung 4 đặc trưng hành vi (`origDrainRatio`, `isFullDrain`, `destZeroBoth`, `isOddHour`)**: Không làm thay đổi `F1` trên tập Test sạch (`0.9979` như `8` đặc trưng gốc), nhưng đóng góp `33.90%` tổng trọng số (`origDrainRatio = 21.29%`, `isFullDrain = 6.77%`, `destZeroBoth = 5.41%`, `isOddHour = 0.43%`) trong mô hình chịu nhiễu `rf_robust`.
3. **Tối ưu ngưỡng theo chi phí nghiệp vụ (`exp2_cost_threshold`)**: Với giả định thiệt hại bỏ sót bằng `amount` và chi phí thẩm định mỗi cảnh báo là `50,000 VNĐ`, ngưỡng tối ưu trên Validation đạt `0.42` (giảm `11.65%` chi phí kỳ vọng so với ngưỡng `0.50`, đạt `F1 = 0.9985` trên tập Test sạch).
4. **Kết hợp OR trực tiếp giữa ML và 2 luật tĩnh (`ODD_HOUR_LARGE`, `AMT_SPIKE`)**: Làm giảm mạnh độ chính xác (`F1` giảm từ `0.8049` xuống `0.3475` trên dữ liệu sạch; từ `0.7589` xuống `0.3382` ở nhiễu `1%`) do phát sinh quá nhiều cảnh báo giả (`Precision ≈ 0.20–0.21`), khẳng định vai trò sàng lọc chính của mô hình học máy thay vì cộng gộp luật tĩnh thiếu điều kiện.

---

## 6. Độ trễ suy luận & Tích hợp chính sách rủi ro (`RiskPolicy`)

### 6.1. Độ trễ suy luận của mô hình & Độ trễ đầu cuối hệ thống
* **Độ trễ suy luận thuần trong tiến trình Python (`exp5_realtime_latency`, `500` lượt đơn lẻ, sau `20` lượt warm-up)**:
  * `p50`: **`27.61 ms`** | `p95`: **`29.58 ms`** | `p99`: **`32.10 ms`**
* **Độ trễ HTTP đầu cuối `POST /api/ingest/transactions` (`e2e_ingest_latency.json`, `1.000` yêu cầu tuần tự qua Docker Compose, gồm xác thực API Key, gọi `ml-service`, ghi SQL Server và `200` cảnh báo được tạo)**:
  * `p50`: **`52.01 ms`** | `p95`: **`67.56 ms`** | `p99`: **`79.76 ms`** | Trung bình: **`54.25 ms`** | Thông lượng tuần tự: **`18.42 req/s`** (đạt mục tiêu `< 500 ms`).

### 6.2. Ma trận phân tầng rủi ro tại Backend (`FraudRiskMgmt.API`)
Xác suất `risk_score` do mô hình trả về được kết hợp với giá trị giao dịch `amount` (mốc `LargeAmount = 1,500,000`, tương ứng phân vị 75% số tiền gian lận) để phân thành 5 mức độ:
* **`Safe`**: `risk_score < 0.32` (Cho qua, không tạo `Alert`).
* **`Low`**: `0.32 <= risk_score < 0.85` và `amount < 1,500,000` (Tạo `Alert` mức thấp).
* **`Medium`**: `0.32 <= risk_score < 0.85` và `amount >= 1,500,000` (Tạo `Alert` mức trung bình).
* **`High`**: `risk_score >= 0.85` và `amount < 1,500,000` (Tạo `Alert` mức cao).
* **`Critical`**: `risk_score >= 0.85` và `amount >= 1,500,000` (Tạo `Alert` mức nghiêm trọng).

### 6.3. Cấu trúc tập dữ liệu kịch bản cho Transaction Simulator (`data/simulator_source.csv`)
Tập dữ liệu phục vụ trình diễn hệ thống gồm **26,645** giao dịch trích từ tập Test độc lập và nhóm giao dịch ngoài luồng ML:
* `normal`: `20,000` giao dịch sạch (`TRANSFER` / `CASH_OUT`).
* `rule_only`: `5,000` giao dịch (`PAYMENT`, `CASH_IN`, `DEBIT`) đi thẳng qua luồng quy tắc.
* `fraud_high`: `1,620` ca gian lận có điểm rủi ro cao (`score >= 0.85`).
* `fraud_mid`: `17` ca gian lận có điểm rủi ro trung bình (`0.32 <= score < 0.85`).
* `missed_fraud`: `6` ca gian lận biên bị mô hình bỏ sót (`score < 0.32`) để kiểm thử tình huống hậu kiểm thủ công.
* `false_positive`: `2` ca sạch bị báo nhầm (`score >= 0.32`) để kiểm thử quy trình đóng cảnh báo `FalsePositive`.

---

## 7. Ma trận nhầm lẫn trên tập Test độc lập (`554,082` giao dịch, `threshold = 0.32`)

| Thực tế \ Dự đoán | Dự đoán Hợp lệ (`0`) | Dự đoán Gian lận (`1`) | Tổng thực tế |
| :--- | :---: | :---: | :---: |
| **Thực tế Hợp lệ (`isFraud = 0`)** | **552,437** (`TN`) | **2** (`FP`) | **552,439** |
| **Thực tế Gian lận (`isFraud = 1`)** | **6** (`FN`) | **1,637** (`TP`) | **1,643** |
| **Tổng dự đoán** | **552,443** | **1,639** | **554,082** |

* **Ý nghĩa nghiệp vụ**: Trong `554,082` giao dịch chuyển khoản/rút tiền chưa từng thấy, mô hình bắt đúng **1,637 / 1,643** ca gian lận (`Recall = 99.63%`), chỉ bỏ sót **6 ca** (đều là các ca khuyết dữ liệu số dư nguồn `oldbalanceOrg = 0` trong PaySim) và chỉ làm phiền khách hàng hợp lệ đúng **2 lần** (`False Positive Rate = 0.00036%`, `Precision = 99.88%`).

---

## 8. Hướng dẫn tái lập quá trình huấn luyện & Kiểm thử (Reproducibility)

1. **Môi trường thực thi**: Python `3.11.9` với các thư viện cố định trong `fraud-detection-ml/requirements.txt` (`scikit-learn==1.9.0`, `fastapi`, `uvicorn`, `pydantic`, `joblib`, `pandas`, `numpy`, `pytest`, `httpx`).
2. **Dữ liệu đầu vào**: Đặt tệp gốc từ Kaggle (`Synthetic Financial Datasets For Fraud Detection`) đúng đường dẫn:
   `fraud-detection-ml/data/PS_20174392719_1491204439457_log.csv` (kích thước chuẩn `6,362,620` dòng $\times$ `11` cột, không lưu đè bằng Excel).
3. **Thứ tự thực thi**:
   * Huấn luyện mô hình triển khai: mở `fraud_model_training.ipynb` và chạy tuần tự toàn bộ các cell từ trên xuống dưới (**Run All**) với hạt giống cố định `RANDOM_STATE = 42`.
   * Chạy bộ thí nghiệm phản biện & xuất JSON: từ thư mục `fraud-detection-ml`, chạy `python scripts/step2_experiments.py` (sinh `reports/step2_defense_metrics.json`).
   * Chạy kiểm thử dịch vụ suy luận: từ thư mục `fraud-detection-ml`, chạy `python -m pytest -q tests`.
4. **Tệp đầu ra được sinh tự động**:
   * `models/random_forest.pkl`: Gói mô hình triển khai kèm metadata (`features`, `threshold`, `hyperparameters`, `comparison_val`, `metrics_test`).
   * `reports/model_comparison.csv`, `reports/step2_defense_metrics.json` & `reports/figures/*.png`: Bảng đối chiếu mô hình, kết quả kiểm thử chịu nhiễu/quét ngưỡng và biểu đồ phục vụ báo cáo.
   * `data/simulator_source.csv`: Tập `26,645` giao dịch phân nhóm kịch bản cho module Transaction Simulator[cite: 13, 14].