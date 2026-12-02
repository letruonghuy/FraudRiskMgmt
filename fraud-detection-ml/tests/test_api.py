from fastapi.testclient import TestClient
from api.main import app

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body.get("status") == "ok"


def test_predict_high_risk_transfer():
    payload = {
        "hour": 2,
        "amount": 3500000.0,
        "errorBalanceOrig": 0.0,
        "errorBalanceDest": 3500000.0,
        "oldbalanceOrg": 3500000.0,
        "newbalanceOrig": 0.0,
        "oldbalanceDest": 0.0,
        "newbalanceDest": 0.0,
    }
    res = client.post("/predict", json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert 0.0 <= body["risk_score"] <= 1.0
    assert body["is_fraud"] is True


def test_predict_low_risk_transfer():
    payload = {
        "hour": 14,
        "amount": 120000.0,
        "errorBalanceOrig": 0.0,
        "errorBalanceDest": 0.0,
        "oldbalanceOrg": 5000000.0,
        "newbalanceOrig": 4880000.0,
        "oldbalanceDest": 1000000.0,
        "newbalanceDest": 1120000.0,
    }
    res = client.post("/predict", json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert 0.0 <= body["risk_score"] <= 1.0
    assert body["is_fraud"] is False


def test_predict_rejects_invalid_payload():
    invalid_payload = {
        "hour": 29,
        "amount": -500.0,
        "errorBalanceOrig": 0.0,
        "errorBalanceDest": 0.0,
        "oldbalanceOrg": 1000.0,
        "newbalanceOrig": 1500.0,
        "oldbalanceDest": 0.0,
        "newbalanceDest": 0.0,
    }
    res = client.post("/predict", json=invalid_payload)
    assert res.status_code == 422, res.text