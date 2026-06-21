from __future__ import annotations

import os
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .model_service import TrafficImpactPredictor
from .schemas import (
    BatchPredictionError,
    BatchPredictionInput,
    BatchPredictionResponse,
    DashboardRuntime,
    EventInput,
    PredictionMachineResponse,
)

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    load_dotenv = None

if load_dotenv:
    load_dotenv()


def _cors_origins() -> list[str]:
    raw = os.getenv("CORS_ALLOWED_ORIGINS", "*")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


app = FastAPI(
    title="GRID Bengaluru Traffic Prediction API",
    version="1.0.0",
    description="FastAPI service for notebook-backed Bengaluru traffic impact predictions.",
)

origins = _cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials="*" not in origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

predictor = TrafficImpactPredictor()


@app.get("/")
def root() -> dict[str, str]:
    return {"service": "GRID Bengaluru Traffic Prediction API", "status": "ok"}


@app.get("/health")
@app.get("/api/health")
def health() -> dict[str, object]:
    return {"status": "ok", "model": predictor.status()}


@app.post("/predict-event-impact", response_model=PredictionMachineResponse)
def predict_event_impact(event: EventInput) -> PredictionMachineResponse:
    prediction = predictor.predict_one(event)
    source = (
        "Competition-Trained ML Bundle"
        if prediction.system_trace.pipeline == "external_notebook_inference_v1"
        else "Deterministic Fallback"
    )
    return PredictionMachineResponse(
        success=True,
        message="Prediction generated successfully.",
        data=prediction,
        dashboard_runtime=DashboardRuntime(
            prediction_source=source,
            parsed_at=datetime.now(timezone.utc),
        ),
    )


@app.post("/predict-batch-json", response_model=BatchPredictionResponse)
def predict_batch_json(payload: BatchPredictionInput) -> BatchPredictionResponse:
    generated_at = datetime.now(timezone.utc)
    batch_context = predictor.build_batch_context(payload.events)
    predictions = []
    errors: list[BatchPredictionError] = []

    for index, event in enumerate(payload.events):
        try:
            predictions.append(predictor.predict_one(event, batch_context=batch_context))
        except Exception as exc:
            errors.append(
                BatchPredictionError(
                    index=index,
                    event_id=event.event_id,
                    message=str(exc),
                )
            )

    pipelines = {prediction.system_trace.pipeline for prediction in predictions}
    pipeline_used = pipelines.pop() if len(pipelines) == 1 else "mixed_prediction_pipeline"

    return BatchPredictionResponse(
        success=not errors,
        generated_at=generated_at,
        pipeline_used=pipeline_used,
        total_received=len(payload.events),
        total_successful=len(predictions),
        total_failed=len(errors),
        predictions=predictions,
        errors=errors,
    )
