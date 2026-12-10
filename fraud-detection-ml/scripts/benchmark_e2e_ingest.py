import json
import os
import platform
import time
import uuid
import httpx
import numpy as np

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_ROOT = os.path.dirname(BASE_DIR)
ENV_PATH = os.path.join(REPO_ROOT, ".env")
REPORT_PATH = os.path.join(BASE_DIR, "reports", "e2e_ingest_latency.json")

API_URL = os.getenv("INGEST_URL", "http://localhost:5000/api/ingest/transactions")
WARMUP_REQUESTS = 30
BENCHMARK_REQUESTS = 1000


def load_api_key() -> str:
    if os.getenv("INGEST_API_KEY"):
        return os.environ["INGEST_API_KEY"].strip()
    if os.path.exists(ENV_PATH):
        with open(ENV_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith("INGEST_API_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise RuntimeError("Không tìm thấy INGEST_API_KEY trong biến môi trường hoặc tệp .env")


def build_payload(run_id: str, idx: int) -> tuple[dict, bool]:
    """
    80% giao dịch thông thường + 20% giao dịch rút cạn tài khoản (idx % 5 == 0)
    để đo đầy đủ cả luồng ghi Transaction lẫn luồng phát sinh Alert trong SQL Server.
    """
    is_fraud_scenario = (idx % 5 == 0)

    if is_fraud_scenario:
        amount = 2_500_000.0 + (idx % 4) * 500_000.0
        return {
            "externalRef": f"BENCH-{run_id}-{idx:05d}",
            "hour": 2,
            "type": "TRANSFER",
            "amount": amount,
            "source": {
                "accountNumber": f"C_BENCH_SRC_{run_id}_{idx:05d}",
                "holderName": f"Benchmark Fraud Suspect {idx}",
                "balanceBefore": amount,
                "balanceAfter": 0.0,
            },
            "destination": {
                "accountNumber": f"C_BENCH_DST_{run_id}_{idx:05d}",
                "holderName": f"Benchmark Mule Dest {idx}",
                "balanceBefore": 0.0,
                "balanceAfter": 0.0,
            },
        }, True

    tx_type = "TRANSFER" if idx % 2 == 0 else "CASH_OUT"
    amount = 500_000.0 + (idx % 10) * 150_000.0
    bal_before = amount + 2_000_000.0
    return {
        "externalRef": f"BENCH-{run_id}-{idx:05d}",
        "hour": (9 + (idx % 12)),
        "type": tx_type,
        "amount": amount,
        "source": {
            "accountNumber": f"C_BENCH_SRC_{run_id}_{idx:05d}",
            "holderName": f"Benchmark Customer {idx}",
            "balanceBefore": bal_before,
            "balanceAfter": bal_before - amount,
        },
        "destination": {
            "accountNumber": f"C_BENCH_DST_{run_id}_{idx:05d}",
            "holderName": f"Benchmark Receiver {idx}",
            "balanceBefore": 100_000.0,
            "balanceAfter": 100_000.0 + amount,
        },
    }, False


def main():
    api_key = load_api_key()
    run_id = uuid.uuid4().hex[:8].upper()
    headers = {"X-Api-Key": api_key, "Content-Type": "application/json"}

    print(f"Endpoint: {API_URL}")
    print(f"Đang chạy {WARMUP_REQUESTS} lượt warm-up...")

    with httpx.Client(timeout=10.0) as client:
        for i in range(WARMUP_REQUESTS):
            payload, _ = build_payload(run_id, i)
            resp = client.post(API_URL, headers=headers, json=payload)
            if resp.status_code not in (200, 201):
                raise RuntimeError(f"Warm-up thất bại tại lượt {i}: HTTP {resp.status_code} - {resp.text}")

        print(f"Đang đo độ trễ đầu cuối trên {BENCHMARK_REQUESTS} giao dịch (80% thường + 20% rút cạn kích hoạt Alert)...")
        latencies_ms = []
        status_counts: dict[int, int] = {}
        fraud_sent = 0
        alerts_created = 0

        t_start_total = time.perf_counter()
        for i in range(WARMUP_REQUESTS, WARMUP_REQUESTS + BENCHMARK_REQUESTS):
            payload, is_fraud_case = build_payload(run_id, i)
            if is_fraud_case:
                fraud_sent += 1

            t0 = time.perf_counter()
            resp = client.post(API_URL, headers=headers, json=payload)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            latencies_ms.append(elapsed_ms)
            status_counts[resp.status_code] = status_counts.get(resp.status_code, 0) + 1

            if resp.status_code in (200, 201):
                try:
                    body = resp.json()
                    if isinstance(body, dict) and (
                        body.get("alertCreated") is True
                        or body.get("alertId") is not None
                        or body.get("alert") is not None
                    ):
                        alerts_created += 1
                except Exception:
                    pass

        total_sec = time.perf_counter() - t_start_total

    arr = np.array(latencies_ms, dtype=np.float64)
    result = {
        "endpoint": "POST /api/ingest/transactions",
        "requests": BENCHMARK_REQUESTS,
        "workload_mix": {
            "normal_requests": BENCHMARK_REQUESTS - fraud_sent,
            "high_risk_drain_requests": fraud_sent,
            "alerts_created_confirmed": alerts_created,
        },
        "warmup_requests": WARMUP_REQUESTS,
        "status_counts": {str(k): v for k, v in sorted(status_counts.items())},
        "latency_ms": {
            "p50": round(float(np.percentile(arr, 50)), 2),
            "p95": round(float(np.percentile(arr, 95)), 2),
            "p99": round(float(np.percentile(arr, 99)), 2),
            "mean": round(float(np.mean(arr)), 2),
            "min": round(float(np.min(arr)), 2),
            "max": round(float(np.max(arr)), 2),
        },
        "throughput_rps": round(BENCHMARK_REQUESTS / total_sec, 2),
        "environment": {
            "os": platform.platform(),
            "processor": platform.processor(),
            "cpu_count": os.cpu_count(),
            "python_version": platform.python_version(),
        },
    }

    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)

    print("\n================ KẾT QUẢ ĐỘ TRỄ ĐẦU CUỐI (E2E HTTP) ================")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    print(f"\nĐã lưu tại: {REPORT_PATH}")


if __name__ == "__main__":
    main()