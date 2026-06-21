from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


RiskLevel = Literal["critical", "high", "medium", "low"]


def _empty_to_unknown(value: Any) -> str:
    if value is None:
        return "unknown"
    text = str(value).strip()
    return text if text else "unknown"


class EventInput(BaseModel):
    """Incoming Bengaluru traffic event.

    Extra keys are accepted because the frontend and notebook can evolve with
    optional operational features without breaking this API.
    """

    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)

    event_id: str | None = None
    event_type: str = Field(..., min_length=1)
    event_cause: str = Field(..., min_length=1)
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    endlatitude: float | None = Field(default=0.0, ge=-90, le=90)
    endlongitude: float | None = Field(default=0.0, ge=-180, le=180)
    corridor: str = "unknown"
    police_station: str = "unknown"
    zone: str = "unknown"
    junction: str = "unknown"
    veh_type: str = "unknown"
    authenticated: str = "no"
    direction: str = "unknown"
    age_of_truck: int | float | None = -1
    start_datetime: datetime
    description: str = ""
    maptiler_geocoded: bool | None = None
    maptiler_geocoded_query: str | None = None

    @field_validator(
        "event_type",
        "event_cause",
        "corridor",
        "police_station",
        "zone",
        "junction",
        "veh_type",
        "authenticated",
        "direction",
        mode="before",
    )
    @classmethod
    def normalize_required_text(cls, value: Any) -> str:
        return _empty_to_unknown(value)

    @field_validator("description", mode="before")
    @classmethod
    def normalize_description(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value).strip()


class BatchPredictionInput(BaseModel):
    events: list[EventInput] = Field(..., min_length=1)


class EventContext(BaseModel):
    raw_cause: str
    authenticated: str
    direction: str
    corridor: str
    junction: str
    latitude: float
    longitude: float
    lat: float
    lng: float
    endlatitude: float | None = None
    endlongitude: float | None = None
    police_station: str
    zone: str
    veh_type: str


class ImpactPredictions(BaseModel):
    impact_risk: RiskLevel
    final_impact_score: float = Field(..., ge=0, le=10)
    priority_probability: float = Field(..., ge=0, le=1)
    road_closure_probability: float = Field(..., ge=0, le=1)
    closure_recommended: bool
    predicted_clearance_minutes: int = Field(..., ge=0)
    clearance_bucket: str
    long_duration_risk: RiskLevel
    hotspot_score: float = Field(..., ge=0, le=10)
    network_compounding_score: float = Field(..., ge=0, le=10)


class NetworkContext(BaseModel):
    affected_junctions: list[str]
    bottleneck_index: float = Field(..., ge=0, le=10)


class SimilarEventMemory(BaseModel):
    matched_historical_cases: int = Field(..., ge=0)
    historical_average_clearance: int = Field(..., ge=0)
    confidence_match: str


class OperationalRecommendations(BaseModel):
    manpower_recommendation: int = Field(..., ge=0)
    barricading_recommendation: str
    diversion_recommendation: str
    dispatch_requirements: str


class IncidentHazardContext(BaseModel):
    fire_risk: bool
    crane_required: bool
    ambulance_required: bool


class DataQualityContext(BaseModel):
    data_confidence: int = Field(..., ge=0, le=100)
    historical_confidence_score: int = Field(..., ge=0, le=100)


class NightShiftContext(BaseModel):
    night_shift_alert: bool


class PostEventLearningSchema(BaseModel):
    feedback_fields: list[str]


class SystemTrace(BaseModel):
    pipeline: str
    execution_latency_ms: int = Field(..., ge=0)


class PredictionData(BaseModel):
    event_id: str
    event_context: EventContext
    impact_predictions: ImpactPredictions
    network_context: NetworkContext
    similar_event_memory: SimilarEventMemory
    operational_recommendations: OperationalRecommendations
    incident_hazard_context: IncidentHazardContext
    data_quality_context: DataQualityContext
    night_shift_context: NightShiftContext
    post_event_learning: PostEventLearningSchema
    system_trace: SystemTrace


class DashboardRuntime(BaseModel):
    prediction_source: str
    parsed_at: datetime


class PredictionMachineResponse(BaseModel):
    success: bool
    message: str
    data: PredictionData
    dashboard_runtime: DashboardRuntime | None = None


class BatchPredictionError(BaseModel):
    index: int
    event_id: str | None = None
    message: str


class BatchPredictionResponse(BaseModel):
    success: bool
    generated_at: datetime
    pipeline_used: str
    total_received: int = Field(..., ge=0)
    total_successful: int = Field(..., ge=0)
    total_failed: int = Field(..., ge=0)
    predictions: list[PredictionData]
    errors: list[BatchPredictionError]
