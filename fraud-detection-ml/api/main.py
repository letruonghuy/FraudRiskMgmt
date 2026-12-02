from fastapi import FastAPI
from pydantic import BaseModel, Field
import joblib
import pandas as pd
import os

app = FastAPI(title="FraudRiskMgmt ML Service")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
model_package = joblib.load(os.path.join(BASE_DIR, "models", "random_forest.pkl"))

rf_model = model_package["model"]
FEATURES = model_package["features"]
THRESHOLD = float(model_package["threshold"])


class PredictPayload(BaseModel):
    hour: int = Field(..., ge=0, le=23)
    amount: float = Field(..., ge=0)
    errorBalanceOrig: float
    errorBalanceDest: float
    oldbalanceOrg: float = Field(..., ge=0)
    newbalanceOrig: float = Field(..., ge=0)
    oldbalanceDest: float = Field(..., ge=0)
    newbalanceDest: float = Field(..., ge=0)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model_name": model_package.get("model_name"),
        "version": model_package.get("version"),
        "threshold": THRESHOLD,
    }


@app.post("/predict")
def predict(payload: PredictPayload):
    df = pd.DataFrame([payload.model_dump()])[FEATURES]
    risk_score = float(rf_model.predict_proba(df)[:, 1][0])
    return {
        "risk_score": risk_score,
        "is_fraud": risk_score >= THRESHOLD,
    }