# GRID FastAPI Prediction Service

This service exposes the Bengaluru traffic prediction schema expected by the
React/Express app.

## Run locally

From the repository root:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn api.main:app --host 0.0.0.0 --port 8000 --reload
```

Then run the UI in a second terminal:

```bash
npm install
npm run dev
```

The Express server reads `PREDICTION_API_BASE_URL=http://localhost:8000` and
proxies `/api/predict-event-impact` and `/api/predict-batch-json` to FastAPI.

## Model bundle

By default the service searches for:

- `./eventops_model_bundle`
- `../eventops_model_bundle`

Override this with:

```bash
MODEL_BUNDLE_DIR=/absolute/path/to/eventops_model_bundle
```

Expected exported artifacts:

- `priority_model.joblib`
- `closure_model.joblib`
- `long_duration_model.joblib`
- `ttr_model.joblib`
- `ttr_bucket_model.joblib`
- `feature_config.json`
- `threshold_config.json`
- `hotspot_tables.json`
- `historical_event_memory.csv`
- `cluster_profiles.csv`

The notebook integration point is `TrafficImpactPredictor.build_features()` and
`TrafficImpactPredictor._predict_models()` in `api/model_service.py`. Keep
`feature_config.json` aligned with the feature block sent to the estimators.

## Endpoints

`POST /predict-event-impact`

Accepts a single event dictionary and returns:

```json
{
  "success": true,
  "message": "Prediction generated successfully.",
  "data": {
    "event_id": "BATCH_EV_001",
    "event_context": {},
    "impact_predictions": {},
    "network_context": {},
    "similar_event_memory": {},
    "operational_recommendations": {},
    "incident_hazard_context": {},
    "data_quality_context": {},
    "night_shift_context": {},
    "post_event_learning": {},
    "system_trace": {}
  }
}
```

`POST /predict-batch-json`

Accepts:

```json
{
  "events": []
}
```

Returns a bulk wrapper with `total_received`, `total_successful`,
`total_failed`, `predictions`, and `errors`.
