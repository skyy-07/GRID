import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { PoliceStation, PredictionData } from "../types";
import { Cloud, CloudRain, CloudSun, Sun, CloudLightning, CloudDrizzle, Wind, Droplets, Thermometer, RefreshCw, Maximize2, Minimize2 } from "lucide-react";

// Pre-defined high-fidelity geographical polylines representing Bengaluru's key traffic corridors
const CORRIDOR_POLYLINES: Record<string, L.LatLngTuple[]> = {
  "Tumkur Road": [
    [13.0294, 77.5358], // Gorguntepalya
    [13.0331, 77.5190], // Peenya Metro
    [13.0402, 77.5165], // Jalahalli Cross
    [13.0441, 77.5133], // T Dasarahalli Metro
    [13.0483, 77.5050]  // 8th Mile Junction
  ],
  "Outer Ring Road": [
    [13.0358, 77.5978], // Hebbal Flyover
    [13.0353, 77.6189], // Nagawara Underpass
    [13.0345, 77.6258], // Veerannapalya
    [13.0245, 77.6415], // Hennur Junction
    [13.0180, 77.6475], // Kalyan Nagar
    [13.0118, 77.6508], // Banaswadi Underpass
    [13.0125, 77.6740], // Ramamurthy Nagar Bridge
    [13.0035, 77.6830], // Kasturi Nagar Junction
    [13.0078, 77.6952]  // KR Puram Hanging Bridge
  ],
  "Hosur Road": [
    [12.9172, 77.6225], // Silk Board
    [12.9028, 77.6231], // Bommanahalli Junction
    [12.8965, 77.6265], // Garvebhavipalya
    [12.8898, 77.6318], // Kudlu Gate
    [12.8792, 77.6405], // Singasandra
    [12.8682, 77.6521], // Hosa Road Junction
    [12.8482, 77.6801]  // Electronic City Toll Entry
  ],
  "Hosur Elevated Express": [
    [12.9172, 77.6225], // Silk Board CSB Flyover
    [12.9028, 77.6231], // Bommanahalli Elevated
    [12.8965, 77.6265], // Garvebhavipalya
    [12.8898, 77.6318], // Kudlu Gate Elevated
    [12.8792, 77.6405], // Singasandra Elevated
    [12.8682, 77.6521], // Hosa Road Elevated
    [12.8482, 77.6801]  // Electronic City Toll Exit
  ],
  "Koramangala Corridor": [
    [12.9340, 77.6245], // Sony World Signal Post
    [12.9318, 77.6185], // Koramangala Water Tank / 5th Block
    [12.9348, 77.6119], // Koramangala Forum Mall
    [12.9332, 77.6105]  // Koramangala Police Station Junction
  ],
  "ITPL Road": [
    [13.0078, 77.6952], // KR Puram Hanging Bridge
    [12.9925, 77.6948], // Mahadevapura
    [12.9950, 77.6965], // Decathlon/Phoenix Marketcity
    [12.9891, 77.7125], // Hoodi Junction
    [12.9782, 77.7185], // Graphite India Junction
    [12.9775, 77.7285], // ITPL Main Entrance
    [12.9692, 77.7501]  // Whitefield Main Circle
  ]
};

const getCorridorPolyline = (corridorName?: string): L.LatLngTuple[] | null => {
  if (!corridorName) return null;
  const normalized = corridorName.trim().toLowerCase();
  for (const [key, value] of Object.entries(CORRIDOR_POLYLINES)) {
    if (key.toLowerCase() === normalized) {
      return value;
    }
  }
  return null;
};

const OVERPASS_API_URL = "https://overpass-api.de/api/interpreter";
const OSRM_ROUTE_API_URL = "https://router.project-osrm.org/route/v1/driving";
const ROAD_LOOKUP_RADIUS_METERS = 220;
const ROAD_RENDER_HALF_LENGTH_METERS = 420;

type OsmRoadWay = {
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
};

type ClosestRoadSegment = {
  index: number;
  distanceMeters: number;
  projectedPoint: L.LatLngTuple;
};

const roadGeometryCache = new Map<string, Promise<L.LatLngTuple[] | null>>();

const isValidMapCoordinate = (lat?: number, lng?: number): boolean => {
  return typeof lat === "number" && typeof lng === "number" && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0;
};

const roadLookupCacheKey = (
  lat: number,
  lng: number,
  corridorName: string,
  endLat?: number,
  endLng?: number
): string => {
  return [
    lat.toFixed(5),
    lng.toFixed(5),
    (corridorName || "unknown").trim().toLowerCase(),
    typeof endLat === "number" ? endLat.toFixed(5) : "",
    typeof endLng === "number" ? endLng.toFixed(5) : ""
  ].join("|");
};

const toMeters = (lat: number, lng: number, originLat: number, originLng: number) => {
  const earthRadius = 6371000;
  const x = (lng - originLng) * Math.PI / 180 * earthRadius * Math.cos(originLat * Math.PI / 180);
  const y = (lat - originLat) * Math.PI / 180 * earthRadius;
  return { x, y };
};

const fromMeters = (x: number, y: number, originLat: number, originLng: number): L.LatLngTuple => {
  const earthRadius = 6371000;
  const lat = originLat + (y / earthRadius) * 180 / Math.PI;
  const lng = originLng + (x / (earthRadius * Math.cos(originLat * Math.PI / 180))) * 180 / Math.PI;
  return [lat, lng];
};

const distanceMeters = (a: L.LatLngTuple, b: L.LatLngTuple): number => {
  return L.latLng(a[0], a[1]).distanceTo(L.latLng(b[0], b[1]));
};

const interpolatePoint = (from: L.LatLngTuple, to: L.LatLngTuple, ratio: number): L.LatLngTuple => {
  return [
    from[0] + (to[0] - from[0]) * ratio,
    from[1] + (to[1] - from[1]) * ratio
  ];
};

const findClosestRoadSegment = (points: L.LatLngTuple[], lat: number, lng: number): ClosestRoadSegment | null => {
  if (points.length < 2) return null;

  const incident = toMeters(lat, lng, lat, lng);
  let closest: ClosestRoadSegment | null = null;

  for (let index = 0; index < points.length - 1; index++) {
    const start = toMeters(points[index][0], points[index][1], lat, lng);
    const end = toMeters(points[index + 1][0], points[index + 1][1], lat, lng);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const segmentLengthSquared = dx * dx + dy * dy;
    if (segmentLengthSquared === 0) continue;

    const projectionRatio = Math.max(0, Math.min(1, ((incident.x - start.x) * dx + (incident.y - start.y) * dy) / segmentLengthSquared));
    const projectedX = start.x + projectionRatio * dx;
    const projectedY = start.y + projectionRatio * dy;
    const distance = Math.sqrt((incident.x - projectedX) ** 2 + (incident.y - projectedY) ** 2);

    if (!closest || distance < closest.distanceMeters) {
      closest = {
        index,
        distanceMeters: distance,
        projectedPoint: fromMeters(projectedX, projectedY, lat, lng)
      };
    }
  }

  return closest;
};

const collectRoadSide = (
  points: L.LatLngTuple[],
  startIndex: number,
  projectedPoint: L.LatLngTuple,
  direction: -1 | 1,
  targetMeters: number
): L.LatLngTuple[] => {
  const collected: L.LatLngTuple[] = [];
  let remaining = targetMeters;
  let current = projectedPoint;
  let nextIndex = direction === -1 ? startIndex : startIndex + 1;

  while (remaining > 0 && nextIndex >= 0 && nextIndex < points.length) {
    const next = points[nextIndex];
    const segmentDistance = distanceMeters(current, next);

    if (segmentDistance >= remaining) {
      collected.push(interpolatePoint(current, next, remaining / segmentDistance));
      break;
    }

    collected.push(next);
    remaining -= segmentDistance;
    current = next;
    nextIndex += direction;
  }

  return collected;
};

const extractRoadSegmentAroundIncident = (
  points: L.LatLngTuple[],
  closest: ClosestRoadSegment,
  halfLengthMeters: number = ROAD_RENDER_HALF_LENGTH_METERS
): L.LatLngTuple[] => {
  const backward = collectRoadSide(points, closest.index, closest.projectedPoint, -1, halfLengthMeters).reverse();
  const forward = collectRoadSide(points, closest.index, closest.projectedPoint, 1, halfLengthMeters);
  const segment = [...backward, closest.projectedPoint, ...forward];
  return segment.length >= 2 ? segment : points.slice(0, 2);
};

const corridorSearchTokens = (corridorName?: string): string[] => {
  const normalized = (corridorName || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(road|rd|main|corridor|non|unknown)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return [];
  return normalized.split(" ").filter(token => token.length >= 3);
};

const roadNameMatchScore = (way: OsmRoadWay, corridorName?: string): number => {
  const tokens = corridorSearchTokens(corridorName);
  if (tokens.length === 0) return 0;

  const roadName = `${way.tags?.name || ""} ${way.tags?.ref || ""}`.toLowerCase();
  if (!roadName.trim()) return 0;

  return tokens.reduce((score, token) => score + (roadName.includes(token) ? 1 : 0), 0);
};

const highwayPriorityPenalty = (highway?: string): number => {
  const priority: Record<string, number> = {
    motorway: -35,
    trunk: -30,
    primary: -25,
    secondary: -18,
    tertiary: -10,
    residential: 0,
    unclassified: 4,
    service: 18,
    living_street: 20
  };
  return priority[highway || ""] ?? 8;
};

const fetchNearbyOsmRoads = async (lat: number, lng: number, radiusMeters: number): Promise<OsmRoadWay[]> => {
  const query = `
    [out:json][timeout:8];
    way(around:${radiusMeters},${lat},${lng})
      ["highway"]
      ["highway"!~"footway|path|cycleway|steps|pedestrian|track|bridleway|corridor|elevator|platform"];
    out tags geom;
  `;

  const response = await fetch(`${OVERPASS_API_URL}?data=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(`Overpass returned ${response.status}`);

  const data = await response.json();
  return (data.elements || []).filter((element: OsmRoadWay) => Array.isArray(element.geometry) && element.geometry.length >= 2);
};

const getNearestOsmRoadSegment = async (
  lat: number,
  lng: number,
  corridorName: string
): Promise<L.LatLngTuple[] | null> => {
  try {
    const roadWays = [
      ...(await fetchNearbyOsmRoads(lat, lng, ROAD_LOOKUP_RADIUS_METERS)),
      ...(await fetchNearbyOsmRoads(lat, lng, ROAD_LOOKUP_RADIUS_METERS * 2))
    ];

    let best: { way: OsmRoadWay; points: L.LatLngTuple[]; closest: ClosestRoadSegment; score: number } | null = null;
    const seenWayIds = new Set<number>();

    for (const way of roadWays) {
      if (seenWayIds.has(way.id)) continue;
      seenWayIds.add(way.id);

      const points = (way.geometry || []).map(point => [point.lat, point.lon] as L.LatLngTuple);
      const closest = findClosestRoadSegment(points, lat, lng);
      if (!closest) continue;

      const score = closest.distanceMeters + highwayPriorityPenalty(way.tags?.highway) - roadNameMatchScore(way, corridorName) * 80;
      if (!best || score < best.score) {
        best = { way, points, closest, score };
      }
    }

    if (!best || best.closest.distanceMeters > ROAD_LOOKUP_RADIUS_METERS * 2) return null;
    return extractRoadSegmentAroundIncident(best.points, best.closest);
  } catch (err) {
    console.warn("Road geometry lookup failed; falling back to local corridor data:", err);
    return null;
  }
};

const getOsrmRoutePath = async (
  lat: number,
  lng: number,
  endLat?: number,
  endLng?: number
): Promise<L.LatLngTuple[] | null> => {
  if (!isValidMapCoordinate(endLat, endLng)) return null;

  const destinationLat = Number(endLat);
  const destinationLng = Number(endLng);
  if (lat === destinationLat && lng === destinationLng) return null;

  try {
    const response = await fetch(`${OSRM_ROUTE_API_URL}/${lng},${lat};${destinationLng},${destinationLat}?overview=full&geometries=geojson`);
    if (!response.ok) throw new Error(`OSRM returned ${response.status}`);

    const data = await response.json();
    const coordinates = data.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null;

    return coordinates.map(([routeLng, routeLat]: [number, number]) => [routeLat, routeLng] as L.LatLngTuple);
  } catch (err) {
    console.warn("OSRM route lookup failed; falling back to nearest OSM road geometry:", err);
    return null;
  }
};

const resolveEventCorridorPath = async (
  lat: number,
  lng: number,
  corridorName: string,
  endLat?: number,
  endLng?: number
): Promise<L.LatLngTuple[] | null> => {
  const routedPath = await getOsrmRoutePath(lat, lng, endLat, endLng);
  if (routedPath) return routedPath;

  const osmRoadSegment = await getNearestOsmRoadSegment(lat, lng, corridorName);
  if (osmRoadSegment) return osmRoadSegment;

  const predefined = getCorridorPolyline(corridorName);
  return predefined && predefined.length >= 2 ? predefined : null;
};

const getEventCorridorPath = async (
  lat: number,
  lng: number,
  corridorName: string,
  endLat?: number,
  endLng?: number
): Promise<L.LatLngTuple[] | null> => {
  const cacheKey = roadLookupCacheKey(lat, lng, corridorName, endLat, endLng);
  if (!roadGeometryCache.has(cacheKey)) {
    roadGeometryCache.set(cacheKey, resolveEventCorridorPath(lat, lng, corridorName, endLat, endLng));
  }
  return roadGeometryCache.get(cacheKey)!;
};

const getIncidentIconSvg = (cause: string, color: string): string => {
  const norm = (cause || "").toLowerCase();
  if (norm.includes("breakdown") || norm.includes("vehicle") || norm.includes("car")) {
    // Wrench / towing truck symbol for breakdown
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="animate-pulse">
        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
      </svg>
    `;
  } else if (norm.includes("accident") || norm.includes("crash") || norm.includes("collision") || norm.includes("pileup") || norm.includes("hit")) {
    // High impact explosion/collision burst symbol
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
        <circle cx="12" cy="12" r="3" fill="${color}" />
      </svg>
    `;
  } else if (norm.includes("rally") || norm.includes("protest") || norm.includes("procession") || norm.includes("march") || norm.includes("strike") || norm.includes("gathering")) {
    // Megaphone symbol for demonstration/rally
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
        <path d="m22 8-6 4 6 4V8Z" fill="${color}" fill-opacity="0.2" />
        <path d="M16 12H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12" />
        <path d="M22 6v12" />
      </svg>
    `;
  } else if (norm.includes("water") || norm.includes("flooding") || norm.includes("rain") || norm.includes("lake") || norm.includes("logging")) {
    // Water wave + cloud level for waterlogging
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2 12c3 1 3-1 6 0s3 1 6 0 3-1 6 0" />
        <path d="M2 16c3 1 3-1 6 0s3 1 6 0 3-1 6 0" />
        <path d="M2 20c3 1 3-1 6 0s3 1 6 0 3-1 6 0" />
        <path d="M12 2v6M9 5l3-3 3 3" />
      </svg>
    `;
  } else if (norm.includes("construction") || norm.includes("metro") || norm.includes("digging")) {
    // Construction worker helmet/barrier shovel
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2 22h20" />
        <path d="m14 14-5 5H5v-4l5-5" />
        <path d="m12.5 12.5 4-4" />
        <path d="m19 5-3 3" />
      </svg>
    `;
  } else if (norm.includes("festival") || norm.includes("holiday") || norm.includes("religious") || norm.includes("procession")) {
    // Temple / flag pattern
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
        <line x1="4" y1="22" x2="4" y2="15" />
      </svg>
    `;
  } else if (norm.includes("blockage") || norm.includes("barricade") || norm.includes("closure")) {
    // Warning barrier sign
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="11" width="18" height="10" rx="2" />
        <path d="m5 11 4-6h6l4 6" />
        <circle cx="12" cy="16" r="1.5" fill="${color}" />
      </svg>
    `;
  } else {
    // Generic high-visibility warning hazard triangle
    return `
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="m12 5-8 14h16L12 5Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    `;
  }
};

const createIncidentLeafletIcon = (cause: string, risk: string, isSelected: boolean = false): L.DivIcon => {
  const normRisk = (risk || "medium").toLowerCase();
  const color = normRisk === "critical" ? "#ef4444" : normRisk === "high" ? "#f97316" : normRisk === "medium" ? "#eab308" : "#22c55e";

  const svgContent = getIncidentIconSvg(cause, color);

  const markerHtml = `
    <div class="relative flex items-center justify-center" style="transform: translate(0, -16px); pointer-events: auto;">
      <!-- Pulsing high-visibility glow zone -->
      <div class="absolute rounded-full opacity-60 animate-ping" style="
        background-color: ${color};
        width: 34px;
        height: 34px;
        animation-duration: ${normRisk === "critical" ? "0.9s" : "1.8s"};
      "></div>

      <!-- Primary Core Badge -->
      <div class="relative z-10 flex h-9.5 w-9.5 items-center justify-center rounded-full border-2 transition-all duration-300" style="
        border-color: ${isSelected ? '#f59e0b' : '#ffffff'};
        background-color: #090d16;
        box-shadow: ${isSelected ? `0 0 14px ${color}, 0 0 4px #fbbf24` : `0 4px 8px rgba(0,0,0,0.4)`};
        transform: ${isSelected ? 'scale(1.15)' : 'scale(1.0)'};
        width: 38px;
        height: 38px;
      ">
        ${svgContent}
      </div>

      <!-- Anchor needle point -->
      <div class="absolute z-0 w-3 h-3 rotate-45 border-r-2 border-b-2" style="
        bottom: -5px;
        border-color: ${isSelected ? '#f59e0b' : '#ffffff'};
        background-color: #090d16;
        box-shadow: 2px 2px 2px rgba(0,0,0,0.3);
      "></div>
    </div>
  `;

  return L.divIcon({
    html: markerHtml,
    className: `custom-incident-marker-${normRisk}`,
    iconSize: [38, 38],
    iconAnchor: [19, 19]
  });
};

const getWeatherIconAndText = (code: number) => {
  if (code === 0) return { text: "Clear Sky", type: "clear" };
  if ([1, 2, 3].includes(code)) return { text: "Partly Cloudy", type: "cloudy" };
  if ([45, 48].includes(code)) return { text: "Foggy Conditions", type: "fog" };
  if ([51, 53, 55].includes(code)) return { text: "Light Drizzle", type: "drizzle" };
  if ([61, 63, 65].includes(code)) return { text: "Heavy Rain", type: "rain" };
  if ([80, 81, 82].includes(code)) return { text: "Rain Showers", type: "showers" };
  if ([95, 96, 99].includes(code)) return { text: "Thunderstorm", type: "thunderstorm" };
  return { text: "Overcast", type: "cloudy" };
};

interface MapCommandViewProps {
  activeEvent: PredictionData | null;
  batchEvents: PredictionData[];
  policeStations: PoliceStation[];
  mapTilerKey: string;
  selectedStationId?: string;
  onSelectStation?: (stationId: string) => void;
  layers: {
    activeEvent: boolean;
    policeStations: boolean;
    hotspots: boolean;
    criticalEvents: boolean;
    suggestedRadius: boolean;
  };
}

export default function MapCommandView({
  activeEvent,
  batchEvents,
  policeStations,
  mapTilerKey,
  selectedStationId,
  onSelectStation,
  layers
}: MapCommandViewProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (map) {
      setTimeout(() => {
        map.invalidateSize();
      }, 150);
    }
  }, [isFullscreen]);

  const [weather, setWeather] = useState<{
    temp: number;
    apparentTemp: number;
    humidity: number;
    rain: number;
    windSpeed: number;
    code: number;
    text: string;
    isLive: boolean;
    loading: boolean;
  }>({
    temp: 26.8,
    apparentTemp: 28.1,
    humidity: 78,
    rain: 0.0,
    windSpeed: 14.5,
    code: 2,
    text: "Partly Cloudy",
    isLive: false,
    loading: false,
  });

  const fetchLiveWeather = async () => {
    setWeather(prev => ({ ...prev, loading: true }));
    try {
      const res = await fetch("https://api.open-meteo.com/v1/forecast?latitude=12.9716&longitude=77.5946&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m");
      if (!res.ok) throw new Error("Weather API failed");
      const data = await res.json();
      const current = data.current;
      if (current) {
        const info = getWeatherIconAndText(current.weather_code);
        setWeather({
          temp: current.temperature_2m,
          apparentTemp: current.apparent_temperature || current.temperature_2m,
          humidity: current.relative_humidity_2m || 78,
          rain: current.rain || 0,
          windSpeed: current.wind_speed_10m || 14.5,
          code: current.weather_code,
          text: info.text,
          isLive: true,
          loading: false,
        });
      } else {
        throw new Error("No current data");
      }
    } catch (err) {
      console.error("Using fallback weather info due to exception:", err);
      const currentHour = new Date().getHours();
      const isNight = currentHour < 6 || currentHour > 18;
      const baseTemp = isNight ? 22.4 : 28.5;
      const baseHumidity = isNight ? 82 : 62;
      setWeather({
        temp: baseTemp,
        apparentTemp: baseTemp + 1.2,
        humidity: baseHumidity,
        rain: 0.0,
        windSpeed: 12.0,
        code: 2,
        text: "Partly Cloudy",
        isLive: false,
        loading: false,
      });
    }
  };

  useEffect(() => {
    fetchLiveWeather();
  }, []);

  const renderWeatherIcon = (code: number) => {
    if (code === 0) return <Sun className="w-5 h-5 text-amber-500 animate-pulse" />;
    if ([1, 2, 3].includes(code)) return <CloudSun className="w-5 h-5 text-zinc-300" />;
    if ([45, 48].includes(code)) return <Cloud className="w-5 h-5 text-zinc-400" />;
    if ([51, 53, 55].includes(code)) return <CloudDrizzle className="w-5 h-5 text-blue-400" />;
    if ([61, 63, 65, 80, 81, 82].includes(code)) return <CloudRain className="w-5 h-5 text-blue-500 animate-bounce" />;
    if ([95, 96, 99].includes(code)) return <CloudLightning className="w-5 h-5 text-purple-400 animate-bounce" />;
    return <Cloud className="w-5 h-5 text-zinc-300" />;
  };

  // Clear existing marker logic & re-init on change
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      // Coordinate center of Bengaluru
      const defaultLat = 12.9716;
      const defaultLng = 77.5946;

      const map = L.map(mapContainerRef.current, {
        center: [defaultLat, defaultLng],
        zoom: 12,
        zoomControl: true,
        attributionControl: false
      });

      // Show map in highly detailed and beautifully legible Standard OpenStreetMap Light Theme
      const lightOsmUrl = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

      L.tileLayer(lightOsmUrl, {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map);

      mapInstanceRef.current = map;
      markerGroupRef.current = L.layerGroup().addTo(map);
    }
  }, [mapTilerKey]);

  // Handle marker plotting based on options & state
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markerGroup = markerGroupRef.current;
    if (!map || !markerGroup) return;

    let cancelled = false;

    const renderMapActionLayers = async () => {
      // Clean previous markers
      markerGroup.clearLayers();

      const bounds: L.LatLngTuple[] = [];

    // 1. Plot Active Event if valid & enabled
    if (layers.activeEvent && activeEvent) {
      const lat = Number(activeEvent.event_context?.latitude || (activeEvent as any).latitude || activeEvent.system_trace?.latitude || 12.9716);
      const lng = Number(activeEvent.event_context?.longitude || (activeEvent as any).longitude || activeEvent.system_trace?.longitude || 77.5946);
      const risk = (activeEvent.impact_predictions?.impact_risk || "medium").toLowerCase();

      const color = risk === "critical" ? "#ef4444" : risk === "high" ? "#f97316" : risk === "medium" ? "#eab308" : "#22c55e";

      if (!isNaN(lat) && !isNaN(lng)) {
        bounds.push([lat, lng]);

        // Draw animated/pulsing hotspot circle if critical/high and option active
        if (layers.hotspots && (risk === "critical" || risk === "high")) {
          const hotspotCircle = L.circle([lat, lng], {
            color: color,
            fillColor: color,
            fillOpacity: 0.12,
            radius: 800, // 800m core spot
            weight: 1
          });
          hotspotCircle.addTo(markerGroup);
        }

        // Draw physical closed-road polyline if closure is recommended
        const activeClosureRecommended = activeEvent.impact_predictions?.closure_recommended === true ||
                                         (activeEvent.impact_predictions?.road_closure_probability && activeEvent.impact_predictions.road_closure_probability > 0.4);

        if (activeClosureRecommended) {
          const corridorName = activeEvent.event_context?.corridor || activeEvent.event_context?.affected_corridor || "";
          const polylinePoints = await getEventCorridorPath(lat, lng, corridorName);
          if (cancelled) return;

          if (polylinePoints && polylinePoints.length >= 2) {
            // High contrast outline to make it pop on dark theme
            L.polyline(polylinePoints, {
              color: "#020617",
              weight: 8,
              opacity: 0.9
            }).addTo(markerGroup);

            // Bright crimson flashing dashed physical route
            const routeLine = L.polyline(polylinePoints, {
              color: "#ef4444",
              weight: 4,
              opacity: 1.0,
              dashArray: "10, 10"
            }).addTo(markerGroup);

            // Bind clear persistent tooltip for road closure
            routeLine.bindTooltip(`🚫 ROAD CLOSED: ${corridorName || "Active Lane Segment"}`, {
              permanent: true,
              direction: "center",
              className: "border-0 shadow-lg text-red-400 font-extrabold bg-slate-950/95 border border-red-500/50 px-2 py-1 rounded text-[10px] font-mono animate-pulse tracking-wide"
            });

            // Put tactical physical barriers at the start and end of the closed segment
            if (polylinePoints.length >= 2) {
              const startPoint = polylinePoints[0];
              const endPoint = polylinePoints[polylinePoints.length - 1];

              const barrierHtml = `
                <div class="bg-amber-500 border-2 border-red-600 text-slate-950 font-black px-1.5 py-0.5 rounded text-[9px] font-mono shadow-md animate-bounce whitespace-nowrap uppercase tracking-wider leading-none">
                  🚧 BLOCK
                </div>
              `;
              const barrierIcon = L.divIcon({
                html: barrierHtml,
                className: "custom-barrier-marker",
                iconSize: [48, 16],
                iconAnchor: [24, 8]
              });

              L.marker(startPoint, { icon: barrierIcon }).addTo(markerGroup);
              L.marker(endPoint, { icon: barrierIcon }).addTo(markerGroup);
            }

            // Include closed road coordinates in viewport bounds
            polylinePoints.forEach(pt => bounds.push(pt));
          }
        }

        // Suggested deployment radius
        if (layers.suggestedRadius) {
          const suggestionCircle = L.circle([lat, lng], {
            color: "#60a5fa",
            fillColor: "#3b82f6",
            fillOpacity: 0.03,
            radius: 2500, // 2.5km dispatch radius
            weight: 1.5,
            dashArray: "4, 6"
          });
          suggestionCircle.addTo(markerGroup);
        }

        const corridorName = activeEvent.event_context?.corridor || activeEvent.event_context?.affected_corridor || "";
        const endLat = activeEvent.event_context?.endlatitude || (activeEvent as any).endlatitude;
        const endLng = activeEvent.event_context?.endlongitude || (activeEvent as any).endlongitude;
        const pathPoints = await getEventCorridorPath(lat, lng, corridorName, endLat, endLng);
        if (cancelled) return;

        const popupContent = `
          <div class="text-xs space-y-1.5 leading-relaxed overflow-hidden py-1 text-slate-900 font-sans">
            <div class="flex items-center justify-between border-b border-slate-200 pb-1 mb-1">
              <span class="font-bold text-slate-900 text-sm tracking-wide uppercase">${activeEvent.event_id}</span>
              <span class="px-2 py-0.5 text-[10px] font-bold tracking-wider rounded uppercase text-white" style="background-color: ${color}">${risk}</span>
            </div>
            <p class="text-slate-800 font-medium"><strong class="text-slate-500 font-semibold">Cause:</strong> ${activeEvent.event_context?.raw_cause?.toUpperCase() || "UNKNOWN"}</p>
            <p class="text-slate-800 font-medium"><strong class="text-slate-500 font-semibold">Location:</strong> ${activeEvent.event_context?.junction || "N/A"} (${corridorName || "N/A"})</p>
            <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Est. Clearance:</strong> ${activeEvent.impact_predictions?.predicted_clearance_minutes || 0} mins</p>
            <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Manpower Rec:</strong> ${activeEvent.operational_recommendations?.manpower_recommendation || 0} officers</p>
            <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Barricades:</strong> ${activeEvent.operational_recommendations?.barricading_recommendation || "N/A"}</p>
            <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Diversions:</strong> ${activeEvent.operational_recommendations?.diversion_recommendation || "N/A"}</p>
            ${activeClosureRecommended ? '<p class="text-red-600 font-bold border-t border-slate-200 pt-1 mt-1 flex items-center gap-1">⚠️ HARD ROAD CLOSURE RECOMMENDED</p>' : ''}
          </div>
        `;

        // 1. Double layer high-craft Polyline representation snapped to actual road geometry
        if (pathPoints && pathPoints.length >= 2) {
          L.polyline(pathPoints, {
            color: color,
            weight: 12,
            opacity: 0.35
          }).addTo(markerGroup);

          const mainPolyline = L.polyline(pathPoints, {
            color: color,
            weight: 5,
            opacity: 0.95,
            dashArray: risk === "critical" || risk === "high" ? "8, 8" : undefined
          }).addTo(markerGroup);

          // Bind interactive popups and tooltip on the Polyline
          mainPolyline.bindPopup(popupContent).openPopup();

          mainPolyline.bindTooltip(`⚠️ ACTIVE CORRIDOR: ${corridorName || "Lane segment"} (${risk.toUpperCase()})`, {
            sticky: true,
            className: "text-[10px] font-mono bg-slate-950/95 text-slate-100 border border-slate-700/50 px-2 py-0.5 rounded leading-none shadow-md font-bold"
          });
        }

        // 1.1 Add the centerpiece custom high-visibility SVG pin at latitude/longitude epicenter
        const activeCause = activeEvent.event_context?.raw_cause || (activeEvent as any).event_cause || "unknown";
        const activeMarkerIcon = createIncidentLeafletIcon(activeCause, risk, true);
        L.marker([lat, lng], { icon: activeMarkerIcon })
          .addTo(markerGroup)
          .bindPopup(popupContent);

        // Add coordinate endpoints of the road-aligned segment to bounds so map frames them too
        if (pathPoints && pathPoints.length >= 2) {
          pathPoints.forEach(pt => bounds.push(pt));
        }
      }
    }

    // 2. Plot Batch Events if active & enabled
    if (layers.criticalEvents && batchEvents && batchEvents.length > 0) {
      for (const ev of batchEvents) {
        // Skip default active if already plotted with activeEvent
        if (activeEvent && ev.event_id === activeEvent.event_id && layers.activeEvent) continue;

        const lat = Number(ev.event_context?.latitude || (ev as any).latitude || ev.system_trace?.latitude || 12.9716);
        const lng = Number(ev.event_context?.longitude || (ev as any).longitude || ev.system_trace?.longitude || 77.5946);
        const risk = (ev.impact_predictions?.impact_risk || "medium").toLowerCase();
        const color = risk === "critical" ? "#ef4444" : risk === "high" ? "#f97316" : risk === "medium" ? "#eab308" : "#22c55e";

        if (!isNaN(lat) && !isNaN(lng)) {
          bounds.push([lat, lng]);

          if (layers.hotspots && (risk === "critical" || risk === "high")) {
            L.circle([lat, lng], {
              color: color,
              fillColor: color,
              fillOpacity: 0.08,
              radius: 600,
              weight: 0.5
            }).addTo(markerGroup);
          }

          // Check road closure for batch items
          const batchClosureRecommended = ev.impact_predictions?.closure_recommended === true ||
                                           (ev.impact_predictions?.road_closure_probability && ev.impact_predictions.road_closure_probability > 0.4);

          if (batchClosureRecommended) {
            const corridorName = ev.event_context?.corridor || ev.event_context?.affected_corridor || "";
            const polylinePoints = await getEventCorridorPath(lat, lng, corridorName);
            if (cancelled) return;

            if (polylinePoints && polylinePoints.length >= 2) {
              // High contrast outline
              L.polyline(polylinePoints, {
                color: "#ffffff",
                weight: 8,
                opacity: 0.95
              }).addTo(markerGroup);

              // Orange-red dashed closure line
              L.polyline(polylinePoints, {
                color: "#e11d48",
                weight: 4,
                opacity: 0.95,
                dashArray: "8, 8"
              }).addTo(markerGroup);

              if (polylinePoints.length >= 2) {
                const startPoint = polylinePoints[0];
                const endPoint = polylinePoints[polylinePoints.length - 1];

                const barrierHtml = `
                  <div class="bg-amber-500 border border-red-700 text-slate-950 font-bold px-1.5 py-0.5 rounded text-[8px] font-mono shadow-sm scale-90 whitespace-nowrap">
                    🚧 CLOSED
                  </div>
                `;
                const barrierIcon = L.divIcon({
                  html: barrierHtml,
                  className: "custom-barrier-marker-small",
                  iconSize: [40, 14],
                  iconAnchor: [20, 7]
                });

                L.marker(startPoint, { icon: barrierIcon }).addTo(markerGroup);
                L.marker(endPoint, { icon: barrierIcon }).addTo(markerGroup);
              }

              polylinePoints.forEach(pt => bounds.push(pt));
            }
          }

          // Draw the Polyline path for batch events
          const batchCorridorName = ev.event_context?.corridor || ev.event_context?.affected_corridor || "";
          const batchEndLat = ev.event_context?.endlatitude || (ev as any).endlatitude;
          const batchEndLng = ev.event_context?.endlongitude || (ev as any).endlongitude;
          const batchPathPoints = await getEventCorridorPath(lat, lng, batchCorridorName, batchEndLat, batchEndLng);
          if (cancelled) return;

          const popupContent = `
            <div class="text-xs space-y-1 leading-relaxed text-slate-900 font-sans">
              <div class="flex items-center justify-between border-b border-slate-200 pb-1 mb-1">
                <span class="font-bold text-slate-900 uppercase">${ev.event_id}</span>
                <span class="px-1.5 py-0.5 text-[9px] font-bold rounded uppercase text-white" style="background-color: ${color}">${risk}</span>
              </div>
              <p class="text-slate-800 font-medium"><strong class="text-slate-500 font-semibold">Cause:</strong> ${ev.event_context?.raw_cause?.toUpperCase() || 'UNKNOWN'}</p>
              <p class="text-slate-800"><strong class="text-slate-500 font-semibold">Sector:</strong> ${ev.event_context?.junction || 'unknown'}</p>
              <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Risk Score:</strong> ${ev.impact_predictions?.final_impact_score || 0}/10</p>
              <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Clearance:</strong> ${ev.impact_predictions?.predicted_clearance_minutes || 0}m</p>
              ${batchClosureRecommended ? '<p class="text-red-600 font-bold text-[9px] uppercase tracking-wider animate-pulse pt-0.5">⚠️ ROUTE BLOCKED</p>' : ''}
            </div>
          `;

          if (batchPathPoints && batchPathPoints.length >= 2) {
            L.polyline(batchPathPoints, {
              color: color,
              weight: 9,
              opacity: 0.25
            }).addTo(markerGroup);

            const batchMainPolyline = L.polyline(batchPathPoints, {
              color: color,
              weight: 4,
              opacity: 0.85,
              dashArray: "6, 6"
            }).addTo(markerGroup);

            batchMainPolyline.bindPopup(popupContent);
            batchMainPolyline.bindTooltip(`⚠️ BATCH INCIDENT: ${ev.event_id} (${risk.toUpperCase()})`, {
              sticky: true,
              className: "text-[10px] font-mono bg-slate-900 text-slate-100 border border-slate-700 px-1.5 py-0.5 rounded leading-none shadow-md"
            });
          }

          // 2.1 Add the epicenter custom high-visibility SVG pin for this batch incident
          const batchCause = ev.event_context?.raw_cause || (ev as any).event_cause || "unknown";
          const batchMarkerIcon = createIncidentLeafletIcon(batchCause, risk, false);
          L.marker([lat, lng], { icon: batchMarkerIcon })
            .addTo(markerGroup)
            .bindPopup(popupContent);

          if (batchPathPoints && batchPathPoints.length >= 2) {
            batchPathPoints.forEach(pt => bounds.push(pt));
          }
        }
      }
    }

    // 3. Plot Police Stations if enabled
    if (layers.policeStations && policeStations && policeStations.length > 0) {
      policeStations.forEach(st => {
        const isSelected = selectedStationId === st.station_id;

        const stationSvg = `
          <div class="relative flex items-center justify-center">
            <div class="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[8px] font-bold text-white border border-white">
              ${st.available_units}
            </div>
            <div class="flex h-7 w-7 items-center justify-center rounded-md border-2 ${
              isSelected ? "border-amber-500 bg-amber-50 text-amber-700 scale-110 shadow-md font-bold" : "border-blue-600 bg-white text-blue-600 shadow-sm"
            } transition-all duration-200">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <rect width="18" height="11" x="3" y="11" rx="2" ry="2"/>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
              </svg>
            </div>
          </div>
        `;

        const stationIcon = L.divIcon({
          html: stationSvg,
          className: "custom-station-icon",
          iconSize: [32, 32],
          iconAnchor: [16, 16]
        });

        const popupContent = `
          <div class="text-xs space-y-1 text-slate-900 font-sans">
            <h4 class="font-bold text-slate-900 text-sm border-b border-slate-200 pb-0.5">${st.station_name}</h4>
            <p class="text-slate-800"><strong class="text-slate-500 font-semibold">Zone:</strong> ${st.zone}</p>
            <p class="text-slate-800"><strong class="text-slate-500 font-semibold">Units Available:</strong> <span class="font-bold text-green-600">${st.available_units}</span> / ${st.total_units} total</p>
            <p class="text-slate-800"><strong class="text-slate-500 font-semibold">Traffic Staff:</strong> ${st.traffic_personnel_available}</p>
            <p class="text-slate-700"><strong class="text-slate-500 font-semibold">Capabilities:</strong> ${st.special_capabilities.map(c => c.replace('_', ' ')).join(', ')}</p>
          </div>
        `;

        const marker = L.marker([st.latitude, st.longitude], { icon: stationIcon })
          .addTo(markerGroup)
          .bindPopup(popupContent);

        marker.on('click', () => {
          if (onSelectStation) {
            onSelectStation(st.station_id);
          }
        });
      });
    }

      // Adjust map viewport to frame everything plotted automatically
      if (!cancelled && bounds.length > 0) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
      }
    };

    renderMapActionLayers();

    return () => {
      cancelled = true;
    };
  }, [activeEvent, batchEvents, policeStations, layers, selectedStationId]);

  return (
    <div className={isFullscreen
      ? "fixed inset-0 z-[9999] bg-slate-900 w-screen h-screen overflow-hidden"
      : "relative w-full h-[380px] bg-slate-50 border border-slate-200 rounded-lg overflow-hidden shadow-xl"
    }>
      <div id="map-canvas" ref={mapContainerRef} className="w-full h-full z-10" />

      {/* Fullscreen Map Toggle Overlay Control */}
      <button
        onClick={() => setIsFullscreen(!isFullscreen)}
        className="absolute top-3 left-[52px] z-30 p-2 rounded-md bg-zinc-950/90 hover:bg-zinc-950 text-zinc-100 hover:text-white border border-zinc-800/80 shadow-md backdrop-blur-md transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer text-xs font-mono font-bold hover:shadow-[0_0_12px_rgba(255,255,255,0.1)]"
        title={isFullscreen ? "Exit Fullscreen Map" : "Fullscreen Map View"}
      >
        {isFullscreen ? (
          <>
            <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
            <span>EXIT FULLSCREEN</span>
          </>
        ) : (
          <>
            <Maximize2 className="w-3.5 h-3.5" />
            <span>FULLSCREEN</span>
          </>
        )}
      </button>

      {/* Live Weather Overlay Control */}
      <div className="absolute top-3 right-3 z-30 bg-zinc-950/90 hover:bg-zinc-950 border border-zinc-800/80 p-3 rounded-lg shadow-xl text-zinc-100 min-w-[215px] backdrop-blur-md transition-all duration-300">
        <div className="flex items-center justify-between mb-1.5 border-b border-zinc-800/60 pb-1.5">
          <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${weather.isLive ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`}></span>
            <span className="text-[10px] font-bold tracking-wider uppercase text-zinc-400 font-mono">
              Bengaluru Weather
            </span>
          </div>
          <button
            onClick={fetchLiveWeather}
            disabled={weather.loading}
            className="text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
            title="Refresh Live Weather"
          >
            <RefreshCw className={`w-3 h-3 ${weather.loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="p-1.5 bg-zinc-900 border border-zinc-800 rounded-md">
            {renderWeatherIcon(weather.code)}
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-zinc-100 font-sans flex items-baseline gap-0.5">
              <span>{weather.temp.toFixed(1)}°C</span>
              <span className="text-[9px] text-zinc-500 font-normal font-mono">Feels {weather.apparentTemp.toFixed(1)}°</span>
            </div>
            <div className="text-[10px] text-zinc-400 font-medium">
              {weather.text}
            </div>
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-3 gap-1 text-[9px] text-zinc-400 font-mono border-t border-zinc-900 pt-2">
          <div className="flex flex-col items-center p-1 bg-zinc-900/40 rounded">
            <Droplets className="w-2.5 h-2.5 text-blue-400 mb-0.5" />
            <span>{weather.humidity}%</span>
          </div>
          <div className="flex flex-col items-center p-1 bg-zinc-900/40 rounded">
            <CloudRain className="w-2.5 h-2.5 text-indigo-400 mb-0.5" />
            <span>{weather.rain.toFixed(1)}mm</span>
          </div>
          <div className="flex flex-col items-center p-1 bg-zinc-900/40 rounded">
            <Wind className="w-2.5 h-2.5 text-emerald-400 mb-0.5" />
            <span>{weather.windSpeed.toFixed(0)}km/h</span>
          </div>
        </div>

        {/* Dynamic Congestion Advisory Banner */}
        <div className="mt-2 text-[9px] font-mono leading-tight border-t border-zinc-900 pt-1.5">
          {([61, 63, 65, 80, 81, 82].includes(weather.code) || weather.rain > 0) ? (
            <div className="text-amber-400 animate-pulse font-medium">
              ⚠️ High Waterlogging & Hydroplaning Risk. Delay expected (+35% duration).
            </div>
          ) : [95, 96, 99].includes(weather.code) ? (
            <div className="text-red-400 animate-pulse font-semibold">
              🚨 Severe Thunderstorm! Waterlogging underpasses likely.
            </div>
          ) : (
            <div className="text-emerald-400/90">
              ✓ Standard weather conditions. Dispatch parameters normal.
            </div>
          )}
        </div>
      </div>

      <div className="absolute bottom-3 left-3 z-30 bg-white/95 border border-slate-200 px-3 py-2 rounded-md shadow-lg text-[11px] font-mono grid grid-cols-2 gap-x-4 gap-y-1">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block animate-pulse"></span>
          <span className="text-slate-800 font-medium">Critical Congestion</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-orange-500 inline-block"></span>
          <span className="text-slate-800 font-medium">High Impact</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-yellow-500 inline-block"></span>
          <span className="text-slate-800 font-medium">Medium Squeeze</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-green-500 inline-block"></span>
          <span className="text-slate-800 font-medium">Routine / Low Risk</span>
        </div>
      </div>
    </div>
  );
}
