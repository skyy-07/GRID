export interface SingleEventInput {
  event_id: string;
  event_type: "planned" | "unplanned";
  event_cause: string;
  latitude: number;
  longitude: number;
  endlatitude?: number;
  endlongitude?: number;
  corridor: string;
  police_station: string;
  zone: string;
  junction: string;
  veh_type: string;
  authenticated: "yes" | "no";
  direction: string;
  age_of_truck?: number;
  start_datetime: string;
  description: string;
  maptiler_geocoded?: boolean;
  maptiler_geocoded_query?: string;
}

export interface ImpactPredictions {
  impact_risk: "critical" | "high" | "medium" | "low";
  final_impact_score: number;
  priority_probability: number;
  road_closure_probability: number;
  closure_recommended: boolean;
  predicted_clearance_minutes: number;
  clearance_bucket: string;
  long_duration_risk: "critical" | "high" | "medium" | "low";
  hotspot_score: number;
  network_compounding_score: number;
}

export interface NetworkContext {
  affected_junctions: string[];
  bottleneck_index: number;
}

export interface OperationalRecommendations {
  manpower_recommendation: number;
  barricading_recommendation: string;
  diversion_recommendation: string;
  dispatch_requirements: string;
}

export interface DataQualityContext {
  data_confidence: number;
  historical_confidence_score: number;
}

export interface NightShiftContext {
  night_shift_alert: boolean;
}

export interface PostEventLearningSchema {
  feedback_fields: string[];
}

export interface PredictionData {
  event_id: string;
  event_context?: Record<string, any>;
  impact_predictions: ImpactPredictions;
  network_context?: NetworkContext;
  similar_event_memory?: Record<string, any>;
  operational_recommendations: OperationalRecommendations;
  incident_hazard_context?: Record<string, any>;
  data_quality_context: DataQualityContext;
  night_shift_context: NightShiftContext;
  post_event_learning: PostEventLearningSchema;
  system_trace?: Record<string, any>;
}

export interface PredictionMachineResponse {
  success: boolean;
  message: string;
  data: PredictionData;
  dashboard_runtime?: {
    prediction_source: string;
    parsed_at: string;
  };
}

export interface BatchPredictionInput {
  events: SingleEventInput[];
}

export interface BatchPredictionResponse {
  success: boolean;
  generated_at: string;
  pipeline_used: string;
  total_received: number;
  total_successful: number;
  total_failed: number;
  predictions: PredictionData[];
  errors: any[];
}

export interface PoliceStation {
  station_id: string;
  station_name: string;
  zone: string;
  latitude: number;
  longitude: number;
  total_units: number;
  available_units: number;
  deployed_units: number;
  traffic_personnel_available: number;
  law_order_personnel_available: number;
  special_capabilities: string[];
}

export interface DispatchRecommendation {
  station_id: string;
  station_name: string;
  distance_km: number;
  available_units: number;
  recommended_dispatch_units: number;
  alert_status: "Pending HQ Approval" | "Not Alerted" | "Alert Sent" | "Acknowledged" | "Units Dispatched" | "Arrived";
  reason: string;
}

export interface DispatchResponse {
  human_approval_required: boolean;
  nearest_stations: DispatchRecommendation[];
  recommended_message: string;
}

export interface PostEventFeedback {
  event_id: string;
  actual_clearance_minutes: number;
  actual_road_closure: boolean;
  actual_priority: string;
  actual_manpower_used: number;
  recommendation_accepted: boolean;
  operator_comment: string;
  timestamp: string;
  status?: string;
  resolved?: boolean;
}
