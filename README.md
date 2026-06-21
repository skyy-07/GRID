# THE GRID — EventOps Twin

**Event-driven congestion prediction and police deployment command center**

THE GRID is a full-stack prototype for **Flipkart Gridlock Round 2**. It is designed to help a Bengaluru-style traffic command center detect, analyze, predict, visualize, and respond to planned and unplanned congestion-causing events.

The system handles incidents such as accidents, vehicle breakdowns, truck overturning, waterlogging, political rallies, construction work, crowd spillovers, festivals, sports events, road blockages, and CCTV-detected abnormal stoppage.

The core idea is simple:

> Convert messy field reports and CCTV signals into structured event JSON, send it to a competition-trained ML Prediction Machine, visualize the result on a map, rank nearby police stations, and prepare rapid human-approved deployment.

---

## 1. Project Identity

**App Name:** THE GRID
**Engine Name:** EventOps Twin
**Mode:** Event-driven congestion prediction and police deployment command center
**Target Users:** Traffic control room, police command center, traffic police officers, field constables
**Primary City Context:** Bengaluru
**Competition Context:** Flipkart Gridlock Round 2

---

## 2. Problem Statement

Traffic congestion in cities is not caused only by regular traffic demand. Many severe breakdowns are caused by localized planned or unplanned events, such as:

* accidents,
* heavy vehicle breakdowns,
* truck overturning,
* oil or fuel leakage,
* road closures,
* waterlogging,
* political rallies,
* religious festivals,
* sports events,
* construction work,
* sudden crowd formation,
* localized obstruction,
* CCTV-detected abnormal stoppage.

These incidents need quick answers:

* What happened?
* Where exactly did it happen?
* How severe is it?
* Will road closure be required?
* How long might clearance take?
* Which police station should respond first?
* How many units should be sent?
* Is backup required?
* What should the field team do first?

THE GRID solves this by connecting prediction, mapping, CCTV evidence, and police deployment into one operational pipeline.

---

## 3. Core Governance Rule

The application follows a strict prediction-source boundary.

> The only source of core traffic/event impact prediction is the competition-trained ML model served through the Prediction Machine.

Gemini is allowed only for:

1. parsing messy incident text into structured input JSON,
2. sanity-reviewing already-returned ML output,
3. flagging logical inconsistencies,
4. suggesting input corrections,
5. explaining results in simple language,
6. formatting command-center summaries.

Gemini must not generate or overwrite:

* priority probability,
* road closure probability,
* predicted clearance time,
* long-duration risk,
* hotspot score,
* network compounding score,
* final impact score,
* impact risk,
* recommended officers,
* barricading level,
* diversion type,
* dispatch requirements.

If Gemini finds something illogical, it must add a separate review object only:

```json
{
  "gemini_sanity_review": {
    "review_status": "pass | warning | needs_human_review",
    "flags": [],
    "suggested_input_corrections": [],
    "operator_message": "",
    "prediction_values_modified": false
  }
}
```

---

## 4. High-Level Architecture

```text
Raw Incident / CCTV / Operator Input
        ↓
Event Intake Layer
        ↓
Gemini Parser OR CCTV Event Composer
        ↓
Structured Event JSON
        ↓
Validation Layer
        ↓
Prediction Machine API
        ↓
Official ML Prediction JSON
        ↓
Gemini Sanity Review
        ↓
Dashboard Rendering
        ↓
MapTiler + Leaflet Visualization
        ↓
Police Station Ranking
        ↓
Minute Dispatch Orchestrator
        ↓
Human Approval
        ↓
Station Alert Simulation
        ↓
Event Lifecycle Tracking
        ↓
Post-Event Feedback
```

---

## 5. Tech Stack

### Frontend

* React
* TypeScript
* Tailwind CSS
* Leaflet.js
* MapTiler map tiles
* Dark command-center UI
* Responsive desktop/tablet/mobile layout

### Backend

* Node.js
* Express.js
* API proxy to Prediction Machine
* Server-side Gemini calls
* Mock police station database
* CCTV triangulation logic
* Dispatch recommendation engine
* Alert simulation state

### Prediction Machine

* Python
* FastAPI
* scikit-learn
* pandas
* NumPy
* joblib model bundle
* trained model pipeline from `The_Model.ipynb`

### AI Usage

* Gemini for parsing and sanity review only
* No Gemini prediction
* No Gemini overwriting ML model outputs

### Maps

* MapTiler
* Leaflet.js
* Severity markers
* Police station markers
* CCTV markers
* Dispatch routes
* Hotspot circles

---

## 6. Prediction Machine

The Prediction Machine is the sole ML prediction source.

It is a Python/FastAPI service that loads the exported model bundle from the training notebook and exposes prediction endpoints.

### Training Pipeline Summary

The ML notebook performs:

1. Dataset upload from the provided competition CSV.
2. Base feature construction.
3. Text and categorical cleaning.
4. TTR calculation:

```text
ttr_minutes = closed_datetime - start_datetime
```

5. Invalid TTR filtering:

   * negative TTR,
   * zero TTR,
   * extreme values above 24 hours.

6. Vehicle grouping:

   * `heavy_goods_vehicle`
   * `bus`
   * `light_commercial_vehicle`
   * `car_taxi`
   * `auto`
   * `others`
   * `unknown`

7. Description-derived hazard flags.

8. Time-window features:

   * `morning_peak`
   * `midday_off_peak`
   * `evening_peak`
   * `night`
   * `early_morning_off_peak`
   * `unknown`

9. Corridor-stratified spatial clustering.

10. Spatial-temporal risk profiling.

11. Concurrent corridor event feature generation.

12. Preprocessing:

* OneHotEncoder,
* StandardScaler,
* TF-IDF,
* TruncatedSVD.

13. Model training:

* `priority_model`
* `closure_model`
* `ttr_model`
* `ttr_bucket_model`
* `long_duration_model`

14. Threshold tuning:

* `closure_threshold`
* `long_duration_threshold`

15. Final prediction through:

```python
predict_event_final(event_dict, event_id="NEW_EVENT_001", top_n_similar=10)
```

---

## 7. Exported Model Bundle

The exported bundle should include:

```text
priority_model.joblib
closure_model.joblib
ttr_model.joblib
ttr_bucket_model.joblib
long_duration_model.joblib
processed_training_data.csv
historical_event_memory.csv
cluster_profiles.csv
temporal_cluster_profiles.csv
hotspot_tables.json
feature_config.json
threshold_config.json
metadata.json
```

The JavaScript frontend does not load these files directly. The frontend calls the Python Prediction Machine using HTTP.

---

## 8. Main Application Modules

### 8.1 Mission Control

Mission Control is the main overview screen.

It shows:

* active event count,
* critical event count,
* stations alerted,
* available police units,
* average predicted clearance,
* CCTV confidence alerts,
* live map preview,
* quick demo buttons.

### 8.2 Event Intake

The operator enters:

* raw incident description,
* location landmark,
* event type,
* event cause,
* latitude,
* longitude,
* corridor,
* police station,
* zone,
* junction,
* vehicle type,
* direction,
* start time.

The operator can also use sample events.

### 8.3 Gemini Parser

Gemini converts messy user-entered text into structured event JSON.

Gemini does not predict traffic impact.

### 8.4 Prediction Dashboard

Displays ML prediction results:

* impact risk,
* final impact score,
* priority probability,
* road closure probability,
* closure recommendation,
* predicted clearance minutes,
* clearance bucket,
* long-duration risk,
* hotspot score,
* network compounding score,
* data confidence,
* historical confidence,
* recommended officers,
* barricading level,
* diversion type.

### 8.5 Gemini Sanity Review

Gemini reviews the Prediction Machine output for logical consistency.

It can flag issues such as:

* missing important fields,
* location mismatch,
* critical hazard but low risk,
* crane required but low clearance time,
* road closure recommended but no barricading recommendation,
* heavy vehicle accident but no recovery requirement.

It does not edit prediction values.

### 8.6 Map Command View

Map view shows:

* incident marker,
* police station markers,
* CCTV cameras,
* hotspot circles,
* severity colors,
* deployment radius,
* primary dispatch route,
* backup station route,
* probable CCTV incident segment.

### 8.7 CCTV Corridor Triangulation

Interactive demo module that compares camera signals between connected crossroads and generates incident JSON.

### 8.8 Police Deployment

Ranks nearby police stations by:

* distance,
* availability,
* same-zone match,
* special capabilities,
* deployment load,
* mobilization time.

### 8.9 Minute Dispatch Orchestrator

Creates a minute-by-minute deployment plan for rapid response.

### 8.10 Critical Events

Shows all active/batch events sorted by severity:

```text
Critical → High → Medium → Low
```

### 8.11 Batch Prediction

Allows uploading multiple events as JSON and running predictions together.

### 8.12 Command JSON

Shows the raw JSON outputs:

* Prediction Machine JSON,
* Gemini sanity review JSON,
* dispatch recommendation JSON,
* CCTV triangulation JSON.

### 8.13 Post-Event Learning

Captures feedback after an event is cleared:

* actual clearance time,
* actual road closure,
* actual priority,
* manpower used,
* recommendation accepted,
* operator comment.

Feedback is stored for prototype/demo. It does not retrain the model automatically.

### 8.14 Governance

Explains the system boundaries and source-of-truth rules.

---

## 9. CCTV Corridor Triangulation

The CCTV feature is designed to be a working demo, not a static visual.

### Concept

Each crossroad has four CCTV directions:

* North
* South
* East
* West

The system compares movement between connected crossroads.

Example:

```text
Crossroad A: Jalahalli Cross
        │
        │ Tumkur Road outbound segment
        │
Crossroad B: Peenya Junction
```

### Supported Scenarios

1. Accident visible at A, B stopped
2. A moving, B stopped
3. A stopped, B stopped
4. Transient jam
5. Camera offline / weak confidence
6. Waterlogging spread
7. Crowd spillover

### Logic

| Camera Pattern                 | Interpretation                                 |
| ------------------------------ | ---------------------------------------------- |
| A shows accident, B stopped    | Verified incident near A, congestion spreading |
| A moving, B stopped            | Probable blockage between A and B              |
| A stopped, B stopped           | Corridor gridlock                              |
| Short stoppage only            | Transient jam                                  |
| Weak evidence / camera offline | Manual verification required                   |

### Confidence Score

```text
+40% visible obstruction
+25% downstream stoppage above threshold
+15% queue length increasing
+10% speed below threshold
+10% multiple cameras agree
```

### CCTV Output

```json
{
  "success": true,
  "source": "cctv_corridor_triangulation",
  "triangulation_status": "probable",
  "probable_segment": "Between Jalahalli Cross and Peenya Junction",
  "affected_direction": "outbound",
  "confidence_score": 0.86,
  "confidence_level": "High",
  "evidence": [
    "Crossroad A traffic moving normally",
    "Crossroad B traffic stopped for 7 minutes",
    "Queue length increasing",
    "Average speed below 5 km/h"
  ],
  "recommended_event_json": {}
}
```

CCTV only verifies location and generates event JSON. Final impact prediction still comes from the Prediction Machine.

---

## 10. Minute Dispatch Orchestrator

The Minute Dispatch Orchestrator prepares rapid police deployment.

It is deterministic and rule-based.

### Dispatch Policy

| Risk     | Action                                                       |
| -------- | ------------------------------------------------------------ |
| Critical | Alert primary + backup station, target dispatch within 5 min |
| High     | Alert primary, backup standby, target dispatch within 8 min  |
| Medium   | Notify primary, target dispatch within 12 min                |
| Low      | Monitor only unless confirmed                                |

### Escalation Rules

* If no acknowledgement in 2 minutes, alert backup.
* If available units are less than recommended units, request backup.
* If night shift alert is true, verify tow/recovery availability.
* If heavy vehicle/crane is required, add heavy recovery unit.
* If oil/fuel leak is present, add spill control.
* If rally/crowd event is detected, add law-and-order unit.
* If waterlogging is detected, add civic response placeholder.

### Alert Lifecycle

```text
Not Alerted
    ↓
Alert Sent
    ↓
Acknowledged
    ↓
Units Dispatched
    ↓
Arrived
    ↓
Clearance Started
    ↓
Cleared
```

---

## 11. Map Command View

The map uses Leaflet.js with MapTiler tiles.

### Map Features

* Bengaluru-centered map
* Active event marker
* Pulsing marker for critical events
* Police station markers
* CCTV camera markers
* Intersection nodes
* Corridor lines
* Probable incident segment line
* Hotspot circles
* Deployment radius
* Dispatch line from station to event
* Backup station line
* Map legend
* Layer controls

### Severity Colors

| Risk     | Color  |
| -------- | ------ |
| Critical | Red    |
| High     | Orange |
| Medium   | Yellow |
| Low      | Green  |
| Unknown  | Gray   |

### Suggested Deployment Radius

| Risk     | Radius |
| -------- | ------ |
| Critical | 1 km   |
| High     | 750 m  |
| Medium   | 500 m  |
| Low      | 250 m  |

---

## 12. Backend API Routes

### Health

```http
GET /api/health
```

Returns app and configuration status.

### Public Config

```http
GET /api/config/public
```

Returns safe frontend config, including MapTiler public configuration.

### Parse Event

```http
POST /api/parse-event
```

Uses Gemini to parse messy text into structured event JSON.
Uses Maptiler to Predict the exact coordinates(start and finish) for the event

### Predict Single Event

```http
POST /api/predict-event-impact
```

Validates event JSON, forwards it to the Prediction Machine, receives the official prediction JSON, and attaches Gemini sanity review separately.

### Review Prediction

```http
POST /api/review-prediction
```

Gemini reviews the model output without changing prediction values.

### Batch Prediction

```http
POST /api/predict-batch-json
```

Forwards multiple events to the Prediction Machine.

### Upload Test Cases

```http
POST /api/upload-test-cases
```

Uploads and validates a batch JSON file.

### Police Stations

```http
GET /api/police-stations
```

Returns mock police station data.

### Dispatch Recommendation

```http
POST /api/dispatch/recommend
```

Runs deterministic station ranking and dispatch planning.

### Dispatch Alert

```http
POST /api/dispatch/alert
```

Simulates station alert state changes.

### CCTV Network

```http
GET /api/cctv/network
```

Returns mock CCTV intersections and cameras.

### CCTV Triangulation

```http
POST /api/cctv/triangulate
```

Runs rule-based CCTV incident localization.

### CCTV Create Event

```http
POST /api/cctv/create-event
```

Creates Prediction Machine-compatible event JSON from CCTV triangulation output.

---

## 13. Input JSON

### Full Single Event Input

```json
{
  "event_id": "TEST_001",
  "event_type": "unplanned",
  "event_cause": "vehicle_breakdown",
  "latitude": 13.0400041,
  "longitude": 77.5180991,
  "endlatitude": 0.0,
  "endlongitude": 0.0,
  "corridor": "Tumkur Road",
  "police_station": "Peenya",
  "zone": "North",
  "junction": "Jalahalli Cross",
  "veh_type": "heavy_vehicle",
  "authenticated": "yes",
  "direction": "outbound",
  "age_of_truck": 12,
  "start_datetime": "2026-06-18T18:30:00Z",
  "description": "Multi-axle truck overturned blocking two lanes. Leaking oil, crane required immediately."
}
```

### Minimum Valid Input

```json
{
  "event_type": "unplanned",
  "event_cause": "vehicle_breakdown",
  "latitude": 13.0400041,
  "longitude": 77.5180991,
  "start_datetime": "2026-06-18T18:30:00Z"
}
```

---

## 14. Output JSON

### Single Event Output

```json
{
  "success": true,
  "message": "Prediction generated successfully",
  "data": {
    "event_id": "TEST_001",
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
  },
  "gemini_sanity_review": {
    "review_status": "pass",
    "flags": [],
    "suggested_input_corrections": [],
    "operator_message": "",
    "prediction_values_modified": false
  }
}
```

---

## 15. Environment Variables

Create a `.env` file.

```env
MAPTILER_API_KEY=your_maptiler_key_here
PREDICTION_API_BASE_URL=http://localhost:8000
GEMINI_API_KEY=your_gemini_api_key_here
NODE_ENV=development
PORT=3000
```

Do not commit real API keys to GitHub.

If a key has already been exposed publicly, regenerate or restrict it before deployment.

---

## 16. Suggested Folder Structure

```text
the-grid-eventops-twin/
  README.md
  package.json
  .env.example

  client/
    src/
      App.tsx
      main.tsx

      types/
        event.ts
        prediction.ts
        dispatch.ts
        cctv.ts

      components/
        RiskBadge.tsx
        IncidentCard.tsx
        MapView.tsx
        PoliceStationCard.tsx
        CCTVCameraCard.tsx
        Timeline.tsx
        JsonViewer.tsx

      pages/
        MissionControl.tsx
        EventIntake.tsx
        GeminiParser.tsx
        PredictionDashboard.tsx
        MapCommandView.tsx
        CCTVTriage.tsx
        PoliceDeployment.tsx
        MinuteDispatch.tsx
        CriticalEvents.tsx
        BatchPrediction.tsx
        CommandJson.tsx
        PostEventLearning.tsx
        FutureScope.tsx
        Governance.tsx

      data/
        sampleEvents.ts
        fallbackPrediction.ts
        mapStyles.ts

  server/
    index.ts

    routes/
      health.ts
      config.ts
      parseEvent.ts
      predict.ts
      reviewPrediction.ts
      batch.ts
      policeStations.ts
      dispatch.ts
      cctv.ts

    services/
      geminiService.ts
      predictionProxy.ts
      dispatchEngine.ts
      cctvTriangulation.ts
      haversine.ts

    mock/
      policeStations.ts
      cctvNetwork.ts

  prediction-machine/
    app.py
    eventops_runtime.py
    requirements.txt

    model_bundle/
      priority_model.joblib
      closure_model.joblib
      ttr_model.joblib
      ttr_bucket_model.joblib
      long_duration_model.joblib
      feature_config.json
      threshold_config.json
      metadata.json
```

---

## 17. How to Run

### 1. Clone Repository

```bash
git clone <repo-url>
cd the-grid-eventops-twin
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Create Environment File

```bash
cp .env.example .env
```

Fill:

```env
MAPTILER_API_KEY=your_maptiler_key_here
PREDICTION_API_BASE_URL=http://localhost:8000
GEMINI_API_KEY=your_gemini_api_key_here
```

### 4. Start Prediction Machine

```bash
cd prediction-machine
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```

### 5. Start Main App

```bash
cd ..
npm run dev
```

### 6. Open

```text
http://localhost:3000
```

---

## 18. Demo Scenarios

### Critical Truck Accident

```json
{
  "event_id": "TEST_001_CRITICAL",
  "event_type": "unplanned",
  "event_cause": "accident",
  "latitude": 13.0400041,
  "longitude": 77.5180991,
  "endlatitude": 0.0,
  "endlongitude": 0.0,
  "corridor": "Tumkur Road",
  "police_station": "Peenya",
  "zone": "North",
  "junction": "Jalahalli Cross",
  "veh_type": "heavy_vehicle",
  "authenticated": "yes",
  "direction": "outbound",
  "age_of_truck": 12,
  "start_datetime": "2026-06-18T02:15:00Z",
  "description": "HGV overturned blocking three lanes. Fire risk from leaking fuel, ambulance and heavy recovery crane required immediately."
}
```

### Silk Board Waterlogging

```json
{
  "event_id": "TEST_002_WATERLOGGING",
  "event_type": "unplanned",
  "event_cause": "waterlogging",
  "latitude": 12.9177,
  "longitude": 77.6238,
  "endlatitude": 0.0,
  "endlongitude": 0.0,
  "corridor": "Outer Ring Road",
  "police_station": "Madiwala",
  "zone": "South-East",
  "junction": "Silk Board Junction",
  "veh_type": "bus",
  "authenticated": "yes",
  "direction": "towards_marathahalli",
  "age_of_truck": -1,
  "start_datetime": "2026-06-18T17:45:00Z",
  "description": "Heavy rain waterlogging near Silk Board Junction on Outer Ring Road towards Marathahalli. BMTC bus stalled near left lane, traffic backing up from HSR side, crowd gathered, barricading and traffic unit required."
}
```

### Majestic Rally

```json
{
  "event_id": "TEST_003_MAJESTIC_RALLY",
  "event_type": "planned",
  "event_cause": "political_rally",
  "latitude": 12.9774,
  "longitude": 77.5708,
  "endlatitude": 0.0,
  "endlongitude": 0.0,
  "corridor": "Majestic",
  "police_station": "Upparpet",
  "zone": "Central",
  "junction": "Anand Rao Circle",
  "veh_type": "bus",
  "authenticated": "yes",
  "direction": "unknown",
  "age_of_truck": -1,
  "start_datetime": "2026-06-18T18:15:00Z",
  "description": "Large political gathering near Majestic bus stand causing crowd spillover towards KG Road and Anand Rao Circle. Bus movement slowed and extra manpower requested."
}
```

### Routine Koramangala Breakdown

```json
{
  "event_id": "TEST_004_ROUTINE",
  "event_type": "unplanned",
  "event_cause": "vehicle_breakdown",
  "latitude": 12.9279,
  "longitude": 77.6271,
  "endlatitude": 0.0,
  "endlongitude": 0.0,
  "corridor": "non_corridor",
  "police_station": "Koramangala",
  "zone": "South-East",
  "junction": "Sony World Signal",
  "veh_type": "private_car",
  "authenticated": "yes",
  "direction": "inbound",
  "age_of_truck": -1,
  "start_datetime": "2026-04-15T13:30:00Z",
  "description": "Private car stalled near Sony World Signal in Koramangala. Vehicle is on the left side, traffic moving slowly, no full lane blockage, no injury or leak."
}
```

---

## 19. Fallback Behavior

### Prediction Machine Unavailable

Show:

```text
Prediction Machine unavailable. Showing demo fallback JSON. This is not an ML prediction.
```

Use fallback JSON only for UI demonstration.

Never ask Gemini to generate fallback predictions.

### MapTiler Missing

Show:

```text
Map configuration missing. Please configure MAPTILER_API_KEY.
```

The app should not crash.

### Gemini Missing

Disable:

* parsing,
* sanity review,
* explanation.

Manual JSON entry and Prediction Machine should still work.

---

## 20. Future Scope

Future production integrations include:

1. live CCTV feed integration,
2. camera health monitoring,
3. automatic queue length estimation,
4. GPS police vehicle tracking,
5. official police dispatch system integration,
6. SMS / WhatsApp / radio dispatch integration,
7. public traffic alert integration,
8. navigation partner diversion alerts,
9. municipal waterlogging response integration,
10. digital twin simulation,
11. authorized feedback-based retraining,
12. model version control,
13. incident replay,
14. after-action reports,
15. predictive police pre-positioning.

---

## 21. Security and Safety Notes

* Do not commit real API keys.
* Keep Gemini API key server-side only.
* Restrict or regenerate exposed MapTiler keys before deployment.
* Do not expose raw model internals publicly.
* Station alerts are simulated in the prototype.
* Real police dispatch requires official authorization and integration.
* Human approval is required before dispatch.
* Post-event feedback does not retrain the model automatically.
* Gemini must not modify Prediction Machine values.

---

## 22. Troubleshooting

### Prediction Machine Not Responding

Check:

* `PREDICTION_API_BASE_URL`
* FastAPI server status
* CORS settings
* `/health` route
* model bundle path

### Map Not Loading

Check:

* `MAPTILER_API_KEY`
* tile URL
* browser console
* network access

### Gemini Parser Not Working

Check:

* `GEMINI_API_KEY`
* server-side API route
* request body
* model quota

### CCTV Demo Not Updating

Check:

* selected scenario state
* camera card variants
* triangulation service
* generated event JSON

### Dispatch Recommendation Missing

Check:

* event latitude/longitude
* police station data
* Haversine calculation
* availability fields

---

## 23. Final Pitch Summary

THE GRID / EventOps Twin is a practical and explainable command-center prototype for event-driven congestion management.

It transforms raw incident reports and CCTV evidence into structured event JSON, sends it to a competition-trained Prediction Machine, receives impact predictions, marks the incident on a MapTiler/Leaflet map, ranks nearby police stations, prepares a minute-level dispatch plan, and tracks the event until closure.

The system follows the pipeline:

```text
Detect → Structure → Predict → Review → Visualize → Dispatch → Track → Learn
```

Its strongest features are:

* dataset-trained ML Prediction Machine,
* Gemini parser and sanity-review boundary,
* CCTV Corridor Triangulation,
* MapTiler-based command map,
* Minute Dispatch Orchestrator,
* human-approved police deployment,
* post-event learning capture,
* future-ready integration design.

THE GRID is designed to show how city traffic incident response can move from delayed manual reporting to rapid, evidence-backed, map-based, police-ready action.
