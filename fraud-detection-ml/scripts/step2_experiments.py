import json
import os
import time
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    average_precision_score,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_PATH = os.path.join(BASE_DIR, "data", "PS_20174392719_1491204439457_log.csv")
MODEL_PATH = os.path.join(BASE_DIR, "models", "random_forest.pkl")
REPORT_DIR = os.path.join(BASE_DIR, "reports")
OUTPUT_JSON = os.path.join(REPORT_DIR, "step2_defense_metrics.json")

BASE_FEATURES = [
    "hour",
    "amount",
    "errorBalanceOrig",
    "errorBalanceDest",
    "oldbalanceOrg",
    "newbalanceOrig",
    "oldbalanceDest",
    "newbalanceDest",
]

EXTENDED_FEATURES = BASE_FEATURES + [
    "origDrainRatio",
    "isFullDrain",
    "destZeroBoth",
    "isOddHour",
]


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame(index=df.index)
    out["hour"] = (df["step"] % 24).astype(np.int32)
    out["amount"] = df["amount"].astype(np.float64)
    out["oldbalanceOrg"] = df["oldbalanceOrg"].astype(np.float64)
    out["newbalanceOrig"] = df["newbalanceOrig"].astype(np.float64)
    out["oldbalanceDest"] = df["oldbalanceDest"].astype(np.float64)
    out["newbalanceDest"] = df["newbalanceDest"].astype(np.float64)

    out["errorBalanceOrig"] = out["oldbalanceOrg"] - out["amount"] - out["newbalanceOrig"]
    out["errorBalanceDest"] = out["oldbalanceDest"] + out["amount"] - out["newbalanceDest"]

    # Đặc trưng hành vi bổ sung để giảm phụ thuộc vào sai lệch số dư tuyệt đối
    out["origDrainRatio"] = np.where(
        out["oldbalanceOrg"] > 0,
        np.clip(out["amount"] / (out["oldbalanceOrg"] + 1e-6), 0.0, 2.0),
        0.0,
    )
    out["isFullDrain"] = (
        (out["oldbalanceOrg"] > 0)
        & (out["newbalanceOrig"] <= 1e-2)
        & (np.abs(out["oldbalanceOrg"] - out["amount"]) <= 1e-2)
    ).astype(np.int8)
    out["destZeroBoth"] = (
        (out["amount"] > 0) & (out["oldbalanceDest"] == 0) & (out["newbalanceDest"] == 0)
    ).astype(np.int8)
    out["isOddHour"] = ((out["hour"] >= 0) & (out["hour"] <= 5)).astype(np.int8)
    return out


def inject_balance_noise(X: pd.DataFrame, sigma: float, seed: int = 42) -> pd.DataFrame:
    if sigma <= 0:
        return X.copy()
    rng = np.random.default_rng(seed)
    noisy = X.copy()
    balance_cols = ["oldbalanceOrg", "newbalanceOrig", "oldbalanceDest", "newbalanceDest"]
    for col in balance_cols:
        noise = rng.normal(loc=1.0, scale=sigma, size=len(noisy))
        noisy[col] = np.maximum(0.0, noisy[col] * noise)

    noisy["errorBalanceOrig"] = noisy["oldbalanceOrg"] - noisy["amount"] - noisy["newbalanceOrig"]
    noisy["errorBalanceDest"] = noisy["oldbalanceDest"] + noisy["amount"] - noisy["newbalanceDest"]
    if "origDrainRatio" in noisy.columns:
        noisy["origDrainRatio"] = np.where(
            noisy["oldbalanceOrg"] > 0,
            np.clip(noisy["amount"] / (noisy["oldbalanceOrg"] + 1e-6), 0.0, 2.0),
            0.0,
        )
        noisy["isFullDrain"] = (
            (noisy["oldbalanceOrg"] > 0)
            & (noisy["newbalanceOrig"] <= 1e-2)
            & (np.abs(noisy["oldbalanceOrg"] - noisy["amount"]) <= 1e-2)
        ).astype(np.int8)
    return noisy


def eval_binary(y_true: np.ndarray, y_prob: np.ndarray, threshold: float) -> dict:
    y_pred = (y_prob >= threshold).astype(int)
    return {
        "threshold": round(float(threshold), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
    }


def find_cost_optimal_threshold(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    amounts: np.ndarray,
    investigation_cost: float = 50_000.0,
) -> tuple[float, dict]:
    """
    Tối ưu ngưỡng theo chi phí nghiệp vụ:
    - Bỏ sót gian lận (FN): thiệt hại bằng giá trị giao dịch (amount)
    - Báo động giả (FP): tốn chi phí thẩm định thủ công của Officer (investigation_cost)
    """
    best_thr = 0.32
    best_cost = float("inf")
    grid = np.round(np.arange(0.10, 0.85, 0.02), 2)

    for thr in grid:
        pred = (y_prob >= thr).astype(int)
        fn_mask = (y_true == 1) & (pred == 0)
        fp_mask = (y_true == 0) & (pred == 1)
        total_cost = float(amounts[fn_mask].sum() + fp_mask.sum() * investigation_cost)
        if total_cost < best_cost:
            best_cost = total_cost
            best_thr = float(thr)

    pred_default = (y_prob >= 0.50).astype(int)
    cost_default = float(
        amounts[(y_true == 1) & (pred_default == 0)].sum()
        + ((y_true == 0) & (pred_default == 1)).sum() * investigation_cost
    )
    saving_pct = round((cost_default - best_cost) / max(cost_default, 1.0) * 100, 2)
    return best_thr, {
        "optimal_threshold": best_thr,
        "cost_at_0_50": round(cost_default, 2),
        "cost_at_optimal": round(best_cost, 2),
        "cost_reduction_pct": saving_pct,
    }


def main():
    print("[1/7] Đang đọc dữ liệu PaySim và chia tập 60/20/20...")
    raw = pd.read_csv(DATA_PATH)
    df = raw[raw["type"].isin(["TRANSFER", "CASH_OUT"])].reset_index(drop=True)
    X_all = build_features(df)
    y_all = df["isFraud"].to_numpy(dtype=np.int32)

    X_train, X_temp, y_train, y_temp = train_test_split(
        X_all, y_all, test_size=0.40, stratify=y_all, random_state=42
    )
    X_val, X_test, y_val, y_test = train_test_split(
        X_temp, y_temp, test_size=0.50, stratify=y_temp, random_state=42
    )
    print(f"      Train: {len(X_train):,} | Val: {len(X_val):,} | Test: {len(X_test):,}")

    # ------------------------------------------------------------------
    # Thí nghiệm 1: Luật 1 dòng vs. RF Baseline (8 đặc trưng) vs. RF Mở rộng (12 đặc trưng)
    # ------------------------------------------------------------------
    print("[2/7] Thí nghiệm 1: So sánh Luật 1 dòng vs. RF (8 features) vs. RF (12 features)...")
    rule_1line_pred = (
        (X_test["oldbalanceOrg"] > 0)
        & (X_test["newbalanceOrig"] == 0)
        & (np.abs(X_test["errorBalanceOrig"]) < 1e-5)
    ).astype(int)
    rule_1line_metrics = {
        "precision": round(float(precision_score(y_test, rule_1line_pred)), 4),
        "recall": round(float(recall_score(y_test, rule_1line_pred)), 4),
        "f1": round(float(f1_score(y_test, rule_1line_pred)), 4),
    }

    rf_8 = RandomForestClassifier(
        n_estimators=150, max_depth=18, min_samples_leaf=2,
        class_weight="balanced_subsample", n_jobs=-1, random_state=42
    )
    rf_8.fit(X_train[BASE_FEATURES], y_train)
    prob_8_test = rf_8.predict_proba(X_test[BASE_FEATURES])[:, 1]
    rf8_metrics = eval_binary(y_test, prob_8_test, threshold=0.32)

    rf_12 = RandomForestClassifier(
        n_estimators=150, max_depth=18, min_samples_leaf=2,
        class_weight="balanced_subsample", n_jobs=-1, random_state=42
    )
    rf_12.fit(X_train[EXTENDED_FEATURES], y_train)
    prob_12_val = rf_12.predict_proba(X_val[EXTENDED_FEATURES])[:, 1]
    prob_12_test = rf_12.predict_proba(X_test[EXTENDED_FEATURES])[:, 1]
    rf12_metrics = eval_binary(y_test, prob_12_test, threshold=0.32)

    # ------------------------------------------------------------------
    # Thí nghiệm 2: Tối ưu ngưỡng theo chi phí nghiệp vụ (Cost-Sensitive Thresholding)
    # ------------------------------------------------------------------
    print("[3/7] Thí nghiệm 2: Tối ưu ngưỡng theo chi phí trên tập Validation...")
    opt_thr, cost_summary = find_cost_optimal_threshold(
        y_val, prob_12_val, X_val["amount"].to_numpy()
    )
    rf12_cost_test = eval_binary(y_test, prob_12_test, threshold=opt_thr)

    # ------------------------------------------------------------------
    # Thí nghiệm 3: Huấn luyện chịu nhiễu (Noise-Augmented Training) & Stress Test
    # ------------------------------------------------------------------
    print("[4/7] Thí nghiệm 3: Huấn luyện mô hình chịu nhiễu (sigma=1.5%) và kiểm thử nhiễu 0%, 1%, 5%...")
    X_train_aug = pd.concat(
        [X_train[EXTENDED_FEATURES], inject_balance_noise(X_train[EXTENDED_FEATURES], sigma=0.015, seed=99)],
        ignore_index=True,
    )
    y_train_aug = np.concatenate([y_train, y_train])

    rf_robust = RandomForestClassifier(
        n_estimators=150, max_depth=18, min_samples_leaf=2,
        class_weight="balanced_subsample", n_jobs=-1, random_state=42
    )
    rf_robust.fit(X_train_aug, y_train_aug)

    noise_stress = []
    for sigma in [0.0, 0.01, 0.05]:
        X_test_noisy = inject_balance_noise(X_test[EXTENDED_FEATURES], sigma=sigma, seed=123)
        p_clean_model = rf_12.predict_proba(X_test_noisy)[:, 1]
        p_robust_model = rf_robust.predict_proba(X_test_noisy)[:, 1]
        noise_stress.append({
            "noise_sigma": f"{int(sigma * 100)}%",
            "rf_clean_f1": round(float(f1_score(y_test, (p_clean_model >= 0.32).astype(int))), 4),
            "rf_robust_f1": round(float(f1_score(y_test, (p_robust_model >= 0.32).astype(int))), 4),
            "rf_robust_pr_auc": round(float(average_precision_score(y_test, p_robust_model)), 4),
        })

    # ------------------------------------------------------------------
    # Thí nghiệm 3b & 3c: Đo mô hình production (random_forest.pkl) & quét ngưỡng mô hình chịu nhiễu
    # ------------------------------------------------------------------
    print("[5/7] Thí nghiệm 3b & 3c: Đo production model trên giao thức 4 cột và quét ngưỡng Validation...")
    pkg = joblib.load(MODEL_PATH)
    prod, feats, thr = pkg["model"], pkg["features"], float(pkg["threshold"])
    prod_noise = []
    for sigma in [0.0, 0.01, 0.05]:
        Xn = inject_balance_noise(X_test[EXTENDED_FEATURES], sigma=sigma, seed=123)
        p = prod.predict_proba(Xn[feats])[:, 1]
        prod_noise.append({
            "noise_sigma": f"{int(sigma * 100)}%",
            **eval_binary(y_test, p, thr),
        })

    X_val_mix = pd.concat(
        [X_val[EXTENDED_FEATURES], inject_balance_noise(X_val[EXTENDED_FEATURES], sigma=0.01, seed=77)],
        ignore_index=True,
    )
    y_val_mix = np.concatenate([y_val, y_val])
    p_val_mix = rf_robust.predict_proba(X_val_mix)[:, 1]

    sweep_rows = []
    best_robust_thr = 0.32
    best_val_f1 = -1.0
    for candidate_thr in np.round(np.arange(0.20, 0.65, 0.05), 2):
        metrics_row = eval_binary(y_val_mix, p_val_mix, float(candidate_thr))
        sweep_rows.append(metrics_row)
        if metrics_row["f1"] > best_val_f1:
            best_val_f1 = metrics_row["f1"]
            best_robust_thr = float(candidate_thr)

    robust_tuned_test = []
    for sigma in [0.0, 0.01, 0.05]:
        Xn = inject_balance_noise(X_test[EXTENDED_FEATURES], sigma=sigma, seed=123)
        p = rf_robust.predict_proba(Xn)[:, 1]
        robust_tuned_test.append({
            "noise_sigma": f"{int(sigma * 100)}%",
            **eval_binary(y_test, p, best_robust_thr),
        })

    # ------------------------------------------------------------------
    # Thí nghiệm 4: So sánh Hybrid (ML + 2 luật ODD_HOUR_LARGE & AMT_SPIKE)
    # ------------------------------------------------------------------
    print("[6/7] Thí nghiệm 4: Đánh giá kiến trúc lai Hybrid (ML + 2 luật hành vi)...")
    large_amt_threshold = 1_500_000.0
    p99_amount = float(np.percentile(X_train["amount"], 99))

    def eval_hybrid(X_eval: pd.DataFrame, y_eval: np.ndarray, ml_prob: np.ndarray) -> dict:
        ml_flag = ml_prob >= 0.32
        rule_odd_hour = (X_eval["isOddHour"] == 1) & (X_eval["amount"] >= large_amt_threshold)
        rule_amt_spike = X_eval["amount"] >= p99_amount
        hybrid_pred = (ml_flag | rule_odd_hour | rule_amt_spike).astype(int)
        return {
            "precision": round(float(precision_score(y_eval, hybrid_pred)), 4),
            "recall": round(float(recall_score(y_eval, hybrid_pred)), 4),
            "f1": round(float(f1_score(y_eval, hybrid_pred)), 4),
        }

    X_test_1pct = inject_balance_noise(X_test[EXTENDED_FEATURES], sigma=0.01, seed=123)
    prob_robust_1pct = rf_robust.predict_proba(X_test_1pct)[:, 1]
    hybrid_comparison = {
        "clean_test": {
            "ml_only": eval_binary(y_test, rf_robust.predict_proba(X_test[EXTENDED_FEATURES])[:, 1], 0.32),
            "hybrid_ml_plus_2rules": eval_hybrid(
                X_test[EXTENDED_FEATURES], y_test, rf_robust.predict_proba(X_test[EXTENDED_FEATURES])[:, 1]
            ),
        },
        "noisy_1pct_test": {
            "rule_1line_f1": round(
                float(
                    f1_score(
                        y_test,
                        (
                            (X_test_1pct["oldbalanceOrg"] > 0)
                            & (X_test_1pct["newbalanceOrig"] == 0)
                            & (np.abs(X_test_1pct["errorBalanceOrig"]) < 1e-5)
                        ).astype(int),
                    )
                ),
                4,
            ),
            "ml_only": eval_binary(y_test, prob_robust_1pct, 0.32),
            "hybrid_ml_plus_2rules": eval_hybrid(X_test_1pct, y_test, prob_robust_1pct),
        },
    }

    # ------------------------------------------------------------------
    # Thí nghiệm 5: Đo độ trễ Real-time Inference (p50, p95, p99)
    # ------------------------------------------------------------------
    print("[7/7] Thí nghiệm 5: Đo độ trễ suy luận real-time trên 500 giao dịch đơn lẻ...")
    prod_model = pkg["model"]
    prod_features = pkg["features"]
    sample_rows = [X_test[prod_features].iloc[[i]] for i in range(500)]

    # Warm-up 20 lượt đầu
    for row in sample_rows[:20]:
        _ = prod_model.predict_proba(row)

    latencies_ms = []
    for row in sample_rows:
        t0 = time.perf_counter()
        _ = prod_model.predict_proba(row)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    latency_metrics = {
        "samples": len(latencies_ms),
        "p50_ms": round(float(np.percentile(latencies_ms, 50)), 2),
        "p95_ms": round(float(np.percentile(latencies_ms, 95)), 2),
        "p99_ms": round(float(np.percentile(latencies_ms, 99)), 2),
        "sla_target_ms": 500,
    }

    # Độ quan trọng đặc trưng của mô hình chịu nhiễu
    importances = dict(
        sorted(
            zip(EXTENDED_FEATURES, [round(float(x), 4) for x in rf_robust.feature_importances_]),
            key=lambda item: item[1],
            reverse=True,
        )
    )

    report = {
        "exp1_features": {
            "rule_1line": rule_1line_metrics,
            "rf_8_base_features": rf8_metrics,
            "rf_12_extended_features": rf12_metrics,
        },
        "exp2_cost_threshold": {
            "validation_cost_analysis": cost_summary,
            "test_metrics_at_optimal_thr": rf12_cost_test,
        },
        "exp3_noise_stress": noise_stress,
        "exp3b_production_model_noise": prod_noise,
        "exp3c_robust_threshold_sweep": {
            "validation_mixed_sweep": sweep_rows,
            "selected_threshold": best_robust_thr,
            "test_at_selected_threshold": robust_tuned_test,
        },
        "exp4_hybrid_ml_rules": hybrid_comparison,
        "exp5_realtime_latency": latency_metrics,
        "robust_model_feature_importances": importances,
    }

    os.makedirs(REPORT_DIR, exist_ok=True)
    with open(OUTPUT_JSON, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)

    print("\n================ KẾT QUẢ BƯỚC 2 ================")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print(f"\nĐã lưu báo cáo chi tiết tại: {OUTPUT_JSON}")


if __name__ == "__main__":
    main()