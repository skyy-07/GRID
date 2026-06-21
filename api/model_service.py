from __future__ import annotations

import csv
import json
import math
import os
import re
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .schemas import (
    DataQualityContext,
    EventContext,
    EventInput,
    ImpactPredictions,
    IncidentHazardContext,
    NetworkContext,
    NightShiftContext,
    OperationalRecommendations,
    PostEventLearningSchema,
    PredictionData,
    SimilarEventMemory,
    SystemTrace,
)

try:
    import joblib
except ImportError:  # pragma: no cover
    joblib = None

try:
    import pandas as pd
except ImportError:  # pragma: no cover
    pd = None


BENGALURU_TZ = ZoneInfo("Asia/Kolkata")

MODEL_FILES = {
    "priority": "priority_model.joblib",
    "closure": "closure_model.joblib",
    "long_duration": "long_duration_model.joblib",
    "ttr": "ttr_model.joblib",
    "ttr_bucket": "ttr_bucket_model.joblib",
}

DEFAULT_FEATURES = [
    "event_type",
    "event_cause",
    "corridor",
    "police_station",
    "zone",
    "junction",
    "veh_type",
    "vehicle_group",
    "authenticated",
    "direction",
    "spatial_cluster",
    "time_window",
    "latitude",
    "longitude",
    "age_of_truck",
    "start_hour",
    "start_dayofweek",
    "start_month",
    "is_weekend",
    "is_night",
    "is_morning_peak_proxy",
    "is_evening_peak_proxy",
    "start_hour_sin",
    "start_hour_cos",
    "start_month_sin",
    "start_month_cos",
    "is_monsoon_season",
    "description_len",
    "description_word_count",
    "has_description",
    "event_spread_km",
    "concurrent_corridor_events",
    "has_desc_crane",
    "has_desc_tow",
    "has_desc_ambulance",
    "has_desc_fire",
    "has_desc_water",
    "has_desc_tree",
    "has_desc_protest",
    "description_clean",
]

FEEDBACK_FIELDS = [
    "actual_clearance_minutes",
    "actual_road_closure",
    "actual_priority",
    "actual_manpower_used",
    "recommendation_accepted",
    "operator_comment",
]


class TrafficImpactPredictor:
    """Notebook-model inference boundary for the Bengaluru traffic schema."""

    def __init__(self, bundle_dir: str | Path | None = None) -> None:
        self.repo_root = Path(__file__).resolve().parents[1]
        self.bundle_dir = self._resolve_bundle_dir(bundle_dir)
        self.feature_config = {"all_features": DEFAULT_FEATURES}
        self.threshold_config = {
            "closure_threshold": 0.47,
            "min_ttr_minutes": 1,
            "max_ttr_minutes": 1440,
        }
        self.hotspots: dict[str, dict[str, Any]] = {}
        self.historical_rows: list[dict[str, str]] = []
        self.cluster_rows: list[dict[str, str]] = []
        self.models: dict[str, Any] = {}
        self.load_error: str | None = None
        self._load_bundle()

    def status(self) -> dict[str, Any]:
        return {
            "bundle_dir": str(self.bundle_dir),
            "bundle_exists": self.bundle_dir.exists(),
            "model_ready": bool(self.models),
            "models_loaded": sorted(self.models),
            "load_error": self.load_error,
        }

    def build_batch_context(self, events: list[EventInput]) -> dict[str, Any]:
        return {"corridor_counts": Counter(self._norm(event.corridor) for event in events)}

    def predict_one(self, event: EventInput, batch_context: dict[str, Any] | None = None) -> PredictionData:
        started = time.perf_counter()
        features = self.build_features(event, batch_context)
        fallback = self._fallback_scores(event)
        model_scores: dict[str, Any] | None = None
        pipeline = "heuristic_fallback_v1"

        if self.models and pd is not None:
            try:
                model_scores = self._predict_models(features)
                pipeline = "external_notebook_inference_v1"
            except Exception as exc:
                self.load_error = f"model inference failed: {exc}"
                pipeline = "heuristic_fallback_after_model_error_v1"

        return self._to_prediction(
            event=event,
            features=features,
            scores={**fallback, **(model_scores or {})},
            pipeline=pipeline,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
        )

    def build_features(self, event: EventInput, batch_context: dict[str, Any] | None = None) -> dict[str, Any]:
        local_dt = self._local_dt(event.start_datetime)
        hour = local_dt.hour
        month = local_dt.month
        desc = self._clean(event.description)
        corridor_count = (batch_context or {}).get("corridor_counts", {}).get(self._norm(event.corridor), 1)
        values = {
            "event_type": self._norm(event.event_type),
            "event_cause": self._norm(event.event_cause),
            "corridor": self._norm(event.corridor),
            "police_station": self._norm(event.police_station),
            "zone": self._norm(event.zone),
            "junction": self._norm(event.junction),
            "veh_type": self._norm(event.veh_type),
            "vehicle_group": self._vehicle_group(event.veh_type),
            "authenticated": self._norm(event.authenticated),
            "direction": self._norm(event.direction),
            "spatial_cluster": self._nearest_cluster(event),
            "time_window": self._time_window(hour),
            "latitude": float(event.latitude),
            "longitude": float(event.longitude),
            "age_of_truck": self._float(event.age_of_truck, -1),
            "start_hour": hour,
            "start_dayofweek": local_dt.weekday(),
            "start_month": month,
            "is_weekend": int(local_dt.weekday() >= 5),
            "is_night": int(hour >= 22 or hour < 6),
            "is_morning_peak_proxy": int(7 <= hour <= 10),
            "is_evening_peak_proxy": int(17 <= hour <= 20),
            "start_hour_sin": math.sin(2 * math.pi * hour / 24),
            "start_hour_cos": math.cos(2 * math.pi * hour / 24),
            "start_month_sin": math.sin(2 * math.pi * month / 12),
            "start_month_cos": math.cos(2 * math.pi * month / 12),
            "is_monsoon_season": int(month in {6, 7, 8, 9}),
            "description_len": len(desc),
            "description_word_count": len(desc.split()),
            "has_description": int(bool(desc)),
            "event_spread_km": self._spread_km(event),
            "concurrent_corridor_events": max(0, int(corridor_count) - 1),
            "has_desc_crane": int(self._has(desc, "crane", "recovery")),
            "has_desc_tow": int(self._has(desc, "tow", "towing", "mechanic")),
            "has_desc_ambulance": int(self._has(desc, "ambulance", "injury", "injured")),
            "has_desc_fire": int(self._has(desc, "fire", "fuel", "oil", "leak")),
            "has_desc_water": int(self._has(desc, "water", "flood", "rain", "waterlogging")),
            "has_desc_tree": int(self._has(desc, "tree", "branch")),
            "has_desc_protest": int(self._has(desc, "protest", "rally", "procession")),
            "description_clean": desc,
        }
        return {name: values.get(name, "unknown") for name in self.feature_config.get("all_features", DEFAULT_FEATURES)}

    def _load_bundle(self) -> None:
        if not self.bundle_dir.exists():
            self.load_error = f"model bundle directory not found: {self.bundle_dir}"
            return

        self.feature_config = self._read_json("feature_config.json", self.feature_config)
        self.threshold_config = self._read_json("threshold_config.json", self.threshold_config)
        hotspot_tables = self._read_json("hotspot_tables.json", {})
        self.hotspots = {
            self._norm(row.get("corridor")): row
            for row in hotspot_tables.get("corridor", [])
            if isinstance(row, dict)
        }
        self.historical_rows = self._read_csv("historical_event_memory.csv")
        self.cluster_rows = self._read_csv("cluster_profiles.csv")

        if joblib is None or pd is None:
            missing = ", ".join(name for name, module in {"joblib": joblib, "pandas": pd}.items() if module is None)
            self.load_error = f"install ML dependencies to load models: {missing}"
            return

        errors = []
        for key, filename in MODEL_FILES.items():
            path = self.bundle_dir / filename
            if not path.exists():
                errors.append(f"{filename} missing")
                continue
            try:
                self.models[key] = joblib.load(path)
            except Exception as exc:
                errors.append(f"{filename}: {exc}")
        self.load_error = "; ".join(errors) if errors else None

    def _predict_models(self, features: dict[str, Any]) -> dict[str, Any]:
        frame = pd.DataFrame([features], columns=self.feature_config.get("all_features", DEFAULT_FEATURES))
        scores: dict[str, Any] = {}
        if "priority" in self.models:
            scores["priority_probability"] = self._probability(self.models["priority"], frame)
        if "closure" in self.models:
            scores["road_closure_probability"] = self._probability(self.models["closure"], frame)
        if "long_duration" in self.models:
            scores["long_duration_probability"] = self._probability(self.models["long_duration"], frame)
        if "ttr" in self.models:
            scores["predicted_clearance_minutes"] = self._clip_minutes(float(self.models["ttr"].predict(frame)[0]))
        if "ttr_bucket" in self.models:
            scores["clearance_bucket"] = self._bucket(str(self.models["ttr_bucket"].predict(frame)[0]))
        return scores

    def _to_prediction(
        self,
        event: EventInput,
        features: dict[str, Any],
        scores: dict[str, Any],
        pipeline: str,
        latency_ms: int,
    ) -> PredictionData:
        priority = self._clamp(self._float(scores.get("priority_probability"), 0.5), 0, 1)
        closure_prob = self._clamp(self._float(scores.get("road_closure_probability"), 0.3), 0, 1)
        long_prob = self._clamp(self._float(scores.get("long_duration_probability"), 0.35), 0, 1)
        minutes = self._clip_minutes(self._float(scores.get("predicted_clearance_minutes"), 45))
        hotspot = max(self._hotspot_score(event), self._float(scores.get("hotspot_score"), 0))
        closure_recommended = closure_prob >= self._float(self.threshold_config.get("closure_threshold"), 0.47)

        if pipeline.startswith("external"):
            final_score = self._clamp(10 * (0.36 * priority + 0.28 * closure_prob + 0.22 * long_prob + 0.14 * hotspot / 10), 0, 10)
        else:
            final_score = self._clamp(self._float(scores.get("final_impact_score"), 5), 0, 10)

        network_score = self._network_score(event, features, final_score, hotspot, closure_recommended)
        risk = self._risk(final_score, minutes, closure_recommended)
        long_risk = self._long_risk(long_prob, minutes)
        hazards = self._hazards(event)
        memory = self._memory(event, minutes)

        return PredictionData(
            event_id=event.event_id or f"EV_{int(time.time() * 1000) % 1000000}",
            event_context=EventContext(
                raw_cause=self._norm(event.event_cause),
                authenticated=self._norm(event.authenticated),
                direction=self._norm(event.direction),
                corridor=event.corridor,
                junction=event.junction,
                latitude=float(event.latitude),
                longitude=float(event.longitude),
                lat=float(event.latitude),
                lng=float(event.longitude),
                endlatitude=event.endlatitude,
                endlongitude=event.endlongitude,
                police_station=event.police_station,
                zone=event.zone,
                veh_type=event.veh_type,
            ),
            impact_predictions=ImpactPredictions(
                impact_risk=risk,
                final_impact_score=round(final_score, 1),
                priority_probability=round(priority, 3),
                road_closure_probability=round(closure_prob, 3),
                closure_recommended=closure_recommended,
                predicted_clearance_minutes=minutes,
                clearance_bucket=scores.get("clearance_bucket") or self._bucket(minutes),
                long_duration_risk=long_risk,
                hotspot_score=round(hotspot, 1),
                network_compounding_score=round(network_score, 1),
            ),
            network_context=NetworkContext(
                affected_junctions=[event.junction or "unknown", "Secondary Ring Bypass Link", "Outer Tangent Diverter"],
                bottleneck_index=round(self._clamp(network_score * 1.05, 0, 10), 1),
            ),
            similar_event_memory=memory,
            operational_recommendations=self._recommendations(event, risk, final_score, minutes, closure_recommended, hazards),
            incident_hazard_context=IncidentHazardContext(**hazards),
            data_quality_context=DataQualityContext(
                data_confidence=self._data_confidence(event),
                historical_confidence_score=self._historical_confidence(memory),
            ),
            night_shift_context=NightShiftContext(night_shift_alert=bool(features.get("is_night"))),
            post_event_learning=PostEventLearningSchema(feedback_fields=FEEDBACK_FIELDS),
            system_trace=SystemTrace(pipeline=pipeline, execution_latency_ms=latency_ms),
        )

    def _fallback_scores(self, event: EventInput) -> dict[str, Any]:
        cause = self._norm(event.event_cause).replace(" ", "_")
        desc = self._clean(event.description)
        heavy = self._vehicle_group(event.veh_type) in {"heavy_goods_vehicle", "bus"}
        scores = {
            "final_impact_score": 5.2,
            "priority_probability": 0.65,
            "road_closure_probability": 0.35,
            "long_duration_probability": 0.42,
            "predicted_clearance_minutes": 45,
            "hotspot_score": 4.5,
        }
        if cause == "accident" or self._has(desc, "accident", "overturned", "crash"):
            scores.update(
                final_impact_score=9.4 if heavy else 7.8,
                priority_probability=0.95 if heavy else 0.82,
                road_closure_probability=0.88 if heavy else 0.55,
                long_duration_probability=0.90 if heavy else 0.70,
                predicted_clearance_minutes=180 if heavy else 80,
                hotspot_score=9.1 if heavy else 7.2,
            )
        elif cause in {"rally", "protest"} or self._has(desc, "protest", "rally", "procession"):
            scores.update(final_impact_score=8.1, priority_probability=0.88, road_closure_probability=0.72, long_duration_probability=0.76, predicted_clearance_minutes=150, hotspot_score=8.5)
        elif cause in {"waterlogging", "water_logging"} or self._has(desc, "water", "flood", "rain"):
            scores.update(final_impact_score=7.5, priority_probability=0.75, road_closure_probability=0.60, long_duration_probability=0.70, predicted_clearance_minutes=120, hotspot_score=8.0)
        elif cause in {"construction", "metro_work"} or self._has(desc, "construction", "metro"):
            scores.update(final_impact_score=5.8, priority_probability=0.50, road_closure_probability=0.20, long_duration_probability=0.62, predicted_clearance_minutes=240, hotspot_score=6.0)
        elif cause == "vehicle_breakdown" or self._has(desc, "breakdown", "puncture", "starting problem"):
            scores.update(
                final_impact_score=7.1 if heavy else 2.9,
                priority_probability=0.78 if heavy else 0.30,
                road_closure_probability=0.45 if heavy else 0.10,
                long_duration_probability=0.68 if heavy else 0.18,
                predicted_clearance_minutes=90 if heavy else 25,
                hotspot_score=6.8 if heavy else 2.4,
            )
        elif cause == "unknown" and not desc:
            scores.update(final_impact_score=2.7, priority_probability=0.25, road_closure_probability=0.12, long_duration_probability=0.20, predicted_clearance_minutes=30, hotspot_score=3.5)
        return scores

    def _recommendations(self, event: EventInput, risk: str, score: float, minutes: int, closure: bool, hazards: dict[str, bool]) -> OperationalRecommendations:
        manpower = {"critical": 12, "high": 6, "medium": 3, "low": 1}[risk]
        if hazards["crane_required"]:
            manpower = max(manpower, 5)
        if hazards["fire_risk"] or hazards["ambulance_required"]:
            manpower = max(manpower, 6)
        barricading = "Heavy" if closure or risk == "critical" else "Medium" if risk == "high" else "Light" if risk == "medium" else "Minimal"
        corridor = event.corridor if self._norm(event.corridor) != "unknown" else "the affected corridor"
        junction = event.junction if self._norm(event.junction) != "unknown" else "the incident point"
        diversion = f"Divert heavy vehicles away from {corridor}" if closure or score >= 7 else f"Use local lane filtering around {junction}" if minutes > 45 else "No major diversion; maintain live patrol monitoring"
        units = []
        if hazards["crane_required"]:
            units.append("heavy recovery crane")
        if hazards["ambulance_required"]:
            units.append("ambulance")
        if hazards["fire_risk"]:
            units.append("fire safety tender")
        if not units:
            units.append("traffic patrol vehicle")
        dispatch = f"Send {', '.join(units)} to {junction}. Deploy {manpower} traffic officers for detour routing and clearance support."
        return OperationalRecommendations(
            manpower_recommendation=manpower,
            barricading_recommendation=barricading,
            diversion_recommendation=diversion,
            dispatch_requirements=dispatch,
        )

    def _memory(self, event: EventInput, fallback_minutes: int) -> SimilarEventMemory:
        cause = self._norm(event.event_cause)
        corridor = self._norm(event.corridor)
        vehicle_group = self._vehicle_group(event.veh_type)
        matches = []
        for row in self.historical_rows:
            score = int(self._norm(row.get("event_cause")) == cause) * 2
            score += int(self._norm(row.get("corridor")) == corridor) * 2
            score += int(self._norm(row.get("vehicle_group")) == vehicle_group)
            if score >= 3:
                matches.append(row)
        clearances = [self._float(row.get("ttr_minutes"), math.nan) for row in matches[:25]]
        clearances = [value for value in clearances if not math.isnan(value) and value > 0]
        avg = int(round(sum(clearances) / len(clearances))) if clearances else max(0, fallback_minutes - 5)
        shown = min(len(matches), 12)
        return SimilarEventMemory(matched_historical_cases=shown, historical_average_clearance=avg, confidence_match=f"{min(95, 60 + shown * 5)}%")

    def _hazards(self, event: EventInput) -> dict[str, bool]:
        desc = self._clean(event.description)
        cause = self._norm(event.event_cause)
        vehicle_group = self._vehicle_group(event.veh_type)
        return {
            "fire_risk": self._has(desc, "oil", "fuel", "fire", "leak", "flammable"),
            "crane_required": self._has(desc, "crane", "overturned", "recovery", "stuck") or vehicle_group in {"heavy_goods_vehicle", "bus"} and cause in {"accident", "vehicle_breakdown"},
            "ambulance_required": self._has(desc, "ambulance", "injury", "injured", "casualty") or cause == "accident" and self._has(desc, "crash", "collision", "overturned"),
        }

    def _resolve_bundle_dir(self, bundle_dir: str | Path | None) -> Path:
        configured = bundle_dir or os.getenv("MODEL_BUNDLE_DIR")
        if configured:
            return Path(configured).expanduser().resolve()
        for candidate in [self.repo_root / "eventops_model_bundle", self.repo_root.parent / "eventops_model_bundle"]:
            if candidate.exists():
                return candidate.resolve()
        return (self.repo_root / "eventops_model_bundle").resolve()

    def _read_json(self, filename: str, default: dict[str, Any]) -> dict[str, Any]:
        try:
            with (self.bundle_dir / filename).open("r", encoding="utf-8") as fh:
                return json.load(fh)
        except FileNotFoundError:
            return default

    def _read_csv(self, filename: str) -> list[dict[str, str]]:
        path = self.bundle_dir / filename
        if not path.exists():
            return []
        with path.open("r", encoding="utf-8", newline="") as fh:
            return list(csv.DictReader(fh))

    def _probability(self, model: Any, frame: Any) -> float:
        if hasattr(model, "predict_proba"):
            probabilities = model.predict_proba(frame)[0]
            classes = getattr(model, "classes_", None)
            if classes is not None:
                for idx, label in enumerate(classes):
                    if str(label).lower() in {"1", "true", "yes", "high"}:
                        return float(probabilities[idx])
            return float(probabilities[-1])
        prediction = model.predict(frame)[0]
        if isinstance(prediction, str):
            return 1.0 if prediction.lower() in {"1", "true", "yes", "high"} else 0.0
        return self._clamp(float(prediction), 0, 1)

    def _nearest_cluster(self, event: EventInput) -> str:
        corridor = self._norm(event.corridor)
        best_cluster = ""
        best_distance = float("inf")
        for row in self.cluster_rows:
            if self._norm(row.get("cluster_corridor") or row.get("most_common_corridor")) != corridor:
                continue
            lat = self._float(row.get("centroid_latitude"), math.nan)
            lng = self._float(row.get("centroid_longitude"), math.nan)
            if math.isnan(lat) or math.isnan(lng):
                continue
            distance = self._haversine(event.latitude, event.longitude, lat, lng)
            if distance < best_distance:
                best_distance = distance
                best_cluster = row.get("spatial_cluster", "")
        return best_cluster if best_cluster and best_distance <= 8 else f"{self._slug(corridor)}_runtime_cluster"

    def _local_dt(self, value: datetime) -> datetime:
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(BENGALURU_TZ)

    def _time_window(self, hour: int) -> str:
        if 7 <= hour <= 11:
            return "morning_peak"
        if 17 <= hour <= 21:
            return "evening_peak"
        if hour >= 22 or hour <= 5:
            return "night"
        return "early_morning_off_peak" if hour == 6 else "afternoon_off_peak"

    def _vehicle_group(self, value: str | None) -> str:
        text = self._norm(value)
        if any(token in text for token in ["heavy", "truck", "hgv", "lorry", "trailer", "container"]):
            return "heavy_goods_vehicle"
        if "bus" in text or "bmtc" in text:
            return "bus"
        if "lcv" in text or "light_commercial" in text:
            return "light_commercial_vehicle"
        if any(token in text for token in ["car", "taxi", "sedan", "private"]):
            return "car_taxi"
        if any(token in text for token in ["bike", "scooter", "two_wheeler", "motorcycle"]):
            return "two_wheeler"
        if "auto" in text:
            return "auto_rickshaw"
        return "unknown" if text == "unknown" else "others"

    def _hotspot_score(self, event: EventInput) -> float:
        row = self.hotspots.get(self._norm(event.corridor))
        if not row:
            return 3.0 if self._norm(event.corridor) == "unknown" else 4.0
        raw = self._float(row.get("hotspot_score"), 0.25)
        closure = self._float(row.get("closure_ratio"), 0)
        frequency = self._float(row.get("frequency_score"), 0)
        return self._clamp(raw * 15 + closure * 4 + frequency, 0, 10)

    def _network_score(self, event: EventInput, features: dict[str, Any], final_score: float, hotspot: float, closure: bool) -> float:
        score = hotspot * 0.55 + final_score * 0.25
        score += 1.0 if features.get("time_window") in {"morning_peak", "evening_peak"} else 0.0
        score += 0.8 if closure else 0.0
        score += 0.5 if self._norm(event.corridor) not in {"unknown", "non_corridor"} else 0.0
        return self._clamp(score, 0, 10)

    def _risk(self, score: float, minutes: int, closure: bool) -> str:
        if score >= 8.5 or minutes >= 180 and closure:
            return "critical"
        if score >= 7.0 or minutes >= 90:
            return "high"
        if score >= 4.0 or minutes >= 45:
            return "medium"
        return "low"

    def _long_risk(self, probability: float, minutes: int) -> str:
        if probability >= 0.85 or minutes >= 180:
            return "critical"
        if probability >= 0.60 or minutes >= 90:
            return "high"
        if probability >= 0.35 or minutes >= 45:
            return "medium"
        return "low"

    def _bucket(self, value: int | str) -> str:
        if isinstance(value, str):
            text = value.lower().replace("minutes", "mins").replace("min", "mins")
            if "over" in text or "120+" in text:
                return "Over 120 mins"
            if "60" in text and "120" in text:
                return "60-120 mins"
            if "30" in text and "60" in text:
                return "30-60 mins"
            if "under" in text or "0-30" in text:
                return "Under 30 mins"
            try:
                value = int(float(text))
            except ValueError:
                return "Under 30 mins"
        minutes = int(value)
        if minutes > 120:
            return "Over 120 mins"
        if minutes > 60:
            return "60-120 mins"
        if minutes > 30:
            return "30-60 mins"
        return "Under 30 mins"

    def _data_confidence(self, event: EventInput) -> int:
        score = 100
        for value, penalty in [(event.corridor, 10), (event.police_station, 8), (event.zone, 6), (event.junction, 6), (event.veh_type, 6), (event.direction, 4)]:
            if self._norm(value) == "unknown":
                score -= penalty
        if self._norm(event.authenticated) != "yes":
            score -= 15
        if not event.description:
            score -= 12
        return int(self._clamp(score, 0, 100))

    def _historical_confidence(self, memory: SimilarEventMemory) -> int:
        return int(self._clamp(int(memory.confidence_match.rstrip("%")) + (5 if self.models else 0), 0, 100))

    def _spread_km(self, event: EventInput) -> float:
        if not event.endlatitude or not event.endlongitude:
            return 0.0
        if abs(event.endlatitude) < 0.0001 and abs(event.endlongitude) < 0.0001:
            return 0.0
        return round(self._haversine(event.latitude, event.longitude, event.endlatitude, event.endlongitude), 3)

    def _haversine(self, lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        radius = 6371.0
        dlat = math.radians(lat2 - lat1)
        dlon = math.radians(lon2 - lon1)
        a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
        return radius * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))

    def _clip_minutes(self, value: float) -> int:
        if math.isnan(float(value)):
            value = 45
        return int(round(self._clamp(float(value), self._float(self.threshold_config.get("min_ttr_minutes"), 1), self._float(self.threshold_config.get("max_ttr_minutes"), 1440))))

    def _float(self, value: Any, default: float) -> float:
        try:
            if value is None or value == "":
                return default
            number = float(value)
            return default if math.isnan(number) else number
        except (TypeError, ValueError):
            return default

    def _clamp(self, value: float, minimum: float, maximum: float) -> float:
        return max(minimum, min(maximum, value))

    def _norm(self, value: Any) -> str:
        text = "" if value is None else str(value).strip().lower()
        return re.sub(r"\s+", " ", text) if text else "unknown"

    def _slug(self, value: str) -> str:
        return re.sub(r"[^a-z0-9]+", "_", self._norm(value)).strip("_") or "unknown"

    def _clean(self, value: str | None) -> str:
        return re.sub(r"\s+", " ", str(value or "").strip().lower())

    def _has(self, text: str, *keywords: str) -> bool:
        return any(keyword in text for keyword in keywords)
