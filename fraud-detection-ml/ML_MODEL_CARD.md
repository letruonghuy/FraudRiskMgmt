# ML Model Card — Hệ thống Quản lý Rủi ro Gian lận Giao dịch Ngân hàng (FraudRiskMgmt)

## 1. Thông tin tổng quan (Model Details)

| Thuộc tính | Giá trị |
| :--- | :--- |
| **Tên hệ thống** | Hệ thống quản lý rủi ro gian lận trong giao dịch ngân hàng tích hợp học máy (`FraudRiskMgmt`) |
| **Tệp đóng gói (Artifact)** | `models/random_forest.pkl` (~1.1 MB, nén `compress=3` qua `joblib`) |
| **Phiên bản mô hình** | `1.0.0` |
| **Thời điểm huấn luyện** | `2026-11-20T09:31:01` |
| **Thuật toán chính** | `RandomForestClassifier` (`scikit-learn 1.9.0`) |
| **Chiến lược xử lý mất cân bằng** | Trọng số lớp tự động theo từng cây (`class_weight='balanced_subsample'`) |
| **Siêu tham số tối ưu** | `n_estimators=150`, `max_depth=None`, `min_samples_leaf=1`, `max_features='sqrt'`, `max_samples=0.5`, `random_state=42` |
| **Ngưỡng quyết định mặc định** | `0.32` (tối ưu F1-Score trên tập Validation độc lập) |
| **Dịch vụ suy luận** | FastAPI (`POST /predict`), nhận 8 đặc trưng số học và trả về xác suất rủi ro `risk_score ∈ [0, 1]` |

---

## 2. Mục đích sử dụng & Phạm vi áp dụng (Intended Use & Scope)

### 2.1. Mục đích sử dụng
* Chấm điểm rủi ro gian lận theo thời gian thực cho các giao dịch ngân hàng trực tuyến trước khi chuyển sang bộ quy tắc phân tầng nghiệp vụ (`RiskPolicy`) và quy trình điều tra cảnh báo (`Alert` / `Case`).
* Cung cấp mức độ đóng góp đặc trưng (`feature_importances_`) phục vụ giải thích kết quả dự đoán trên giao diện điều tra viên.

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
  * **Tập kiểm thử độc lập (Test – 20%)**: `554,082` giao dịch (`1,643` ca gian lận, `552,439` giao dịch hợp lệ — chỉ đánh giá một lần cuối cùng).

### 3.2. Danh sách 8 đặc trưng đầu vào & Mức độ quan trọng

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

### 4.2. Hiệu năng trên tập Test độc lập (`554,082` giao dịch, ngưỡng `0.32`)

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

## 5. Hạn chế của dữ liệu mô phỏng & Phép thử chịu nhiễu (Limitations & Stress Test)

Bộ dữ liệu PaySim được sinh từ mô hình mô phỏng giao dịch di động, trong đó nhiều giao dịch gian lận có quy luật rút cạn số dư nguồn (`oldbalanceOrg > 0`, `newbalanceOrig == 0`, `errorBalanceOrig ≈ 0`). Để đánh giá khả năng thích nghi khi số dư thực tế có sai số đồng bộ hoặc nhiễu nghiệp vụ, mô hình được kiểm thử bằng cách nhân nhiễu chuẩn $\mathcal{N}(1, \sigma^2)$ vào `oldbalanceOrg` và `newbalanceDest` trên tập Test:

| Mức nhiễu số dư ($\sigma$) | F1-Score | PR-AUC | Nhận xét kỹ thuật |
| :--- | :---: | :---: | :--- |
| $\sigma = 0\%$ (Dữ liệu chuẩn PaySim) | `0.9976` | `0.9970` | Độ chính xác gần như tuyệt đối nhờ tín hiệu kế toán số dư |
| $\sigma = 1\%$ | `0.6544` | `0.7823` | Nhạy cảm mạnh với sai lệch số dư nhỏ vì `errorBalanceOrig` chiếm `45.18%` trọng số |
| $\sigma = 5\%$ | `0.5301` | `0.5212` | Hiệu năng suy giảm rõ rệt khi biến động số dư bị nhiễu |
| $\sigma = 15\%$ | `0.3671` | `0.2956` | Cần huấn luyện lại trên dữ liệu thực tế hoặc bổ sung đặc trưng hành vi chuỗi thời gian |

**Khuyến nghị triển khai thực tế**: Khi chuyển từ môi trường mô phỏng sang dữ liệu Core Banking thật, cần thu thập thêm đặc trưng hành vi lịch sử theo cửa sổ thời gian (tần suất giao dịch trong 1h/24h, thiết bị mới, vị trí địa lý, độ tuổi tài khoản) để giảm sự phụ thuộc vào biến động số dư tức thời, đồng thời định kỳ hiệu chỉnh lại ngưỡng qua cơ chế cấu hình động của hệ thống.

---

## 6. Tích hợp chính sách rủi ro (`RiskPolicy`) & Dữ liệu mô phỏng (`simulator_source.csv`)

### 6.1. Ma trận phân tầng rủi ro tại Backend (`FraudRiskMgmt.API`)
Xác suất `risk_score` do mô hình trả về được kết hợp với giá trị giao dịch `amount` (mốc `LargeAmount = 1,500,000`, tương ứng phân vị 75% số tiền gian lận) để phân thành 5 mức độ:
* **`Safe`**: `risk_score < 0.32` (Cho qua, không tạo `Alert`).
* **`Low`**: `0.32 <= risk_score < 0.85` và `amount < 1,500,000` (Tạo `Alert` mức thấp).
* **`Medium`**: `0.32 <= risk_score < 0.85` và `amount >= 1,500,000` (Tạo `Alert` mức trung bình).
* **`High`**: `risk_score >= 0.85` và `amount < 1,500,000` (Tạo `Alert` mức cao).
* **`Critical`**: `risk_score >= 0.85` và `amount >= 1,500,000` (Tạo `Alert` mức nghiêm trọng).

### 6.2. Cấu trúc tập dữ liệu kịch bản cho Transaction Simulator (`data/simulator_source.csv`)
Tập dữ liệu phục vụ trình diễn hệ thống gồm **26,645** giao dịch trích từ tập Test độc lập và nhóm giao dịch ngoài luồng ML:
* `normal`: `20,000` giao dịch sạch (`TRANSFER` / `CASH_OUT`).
* `rule_only`: `5,000` giao dịch (`PAYMENT`, `CASH_IN`, `DEBIT`) đi thẳng qua luồng quy tắc.
* `fraud_high`: `1,620` ca gian lận có điểm rủi ro cao (`score >= 0.85`).
* `fraud_mid`: `17` ca gian lận có điểm rủi ro trung bình (`0.32 <= score < 0.85`).
* `missed_fraud`: `6` ca gian lận biên bị mô hình bỏ sót (`score < 0.32`) để kiểm thử tình huống hậu kiểm thủ công.
* `false_positive`: `2` ca sạch bị báo nhầm (`score >= 0.32`) để kiểm thử quy trình đóng cảnh báo `FalsePositive`.
## 7. Ma trận nhầm lẫn trên tập Test độc lập (`554,082` giao dịch, `threshold = 0.32`)

| Thực tế \ Dự đoán | Dự đoán Hợp lệ (`0`) | Dự đoán Gian lận (`1`) | Tổng thực tế |
| :--- | :---: | :---: | :---: |
| **Thực tế Hợp lệ (`isFraud = 0`)** | **552,437** (`TN`) | **2** (`FP`) | **552,439** |
| **Thực tế Gian lận (`isFraud = 1`)** | **6** (`FN`) | **1,637** (`TP`) | **1,643** |
| **Tổng dự đoán** | **552,443** | **1,639** | **554,082** |

* **Ý nghĩa nghiệp vụ**: Trong `554,082` giao dịch chuyển khoản/rút tiền chưa từng thấy, mô hình bắt đúng **1,637 / 1,643** ca gian lận (`Recall = 99.63%`), chỉ bỏ sót **6 ca** (đều là các ca khuyết dữ liệu số dư nguồn `oldbalanceOrg = 0` trong PaySim) và chỉ làm phiền khách hàng hợp lệ đúng **2 lần** (`False Positive Rate = 0.00036%`, `Precision = 99.88%`).

---

## 8. Hướng dẫn tái lập quá trình huấn luyện (Reproducibility)

1. **Môi trường thực thi**: Python `3.11.9` với các thư viện chính: `scikit-learn==1.9.0`, `imbalanced-learn`, `xgboost`, `lightgbm`, `pandas`, `numpy`, `joblib`, `matplotlib`.
2. **Dữ liệu đầu vào**: Đặt tệp gốc từ Kaggle (`Synthetic Financial Datasets For Fraud Detection`) đúng đường dẫn:
   `fraud-detection-ml/data/PS_20174392719_1491204439457_log.csv` (kích thước chuẩn `6,362,620` dòng $\times$ `11` cột, không lưu đè bằng Excel).
3. **Thứ tự thực thi**: Mở `fraud_model_training.ipynb` và chạy tuần tự toàn bộ các cell từ trên xuống dưới (**Run All**) với hạt giống cố định `RANDOM_STATE = 42`.
4. **Tệp đầu ra được sinh tự động**:
   * `models/random_forest.pkl`: Gói mô hình kèm toàn bộ metadata (`features`, `threshold`, `hyperparameters`, `comparison_val`, `metrics_test`).
   * `reports/model_comparison.csv` & `reports/figures/*.png`: Bảng đối chiếu 8 cấu hình mô hình và biểu đồ phục vụ báo cáo.
   * `data/simulator_source.csv`: Tập `26,645` giao dịch phân nhóm kịch bản cho module Transaction Simulator.