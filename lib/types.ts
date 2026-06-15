import type { CorridorKey, CorridorOpenClosed } from "../data/corridors";

export type CanyonRoute = CorridorKey;
export type CanyonOpenClosed = CorridorOpenClosed;

// Frontend / normalized route sample shape used in app logic
export type RouteSample = {
  timestamp: number;
  originLat: number;
  originLon: number;
  resortName: string;
  durationMinutes: number;
  distanceMiles: number;
  canyonRoute: CanyonRoute;
  canyonStatus: CanyonOpenClosed;
};

// Raw database row shape for public.route_samples
export type RouteSampleRow = {
  id: string;
  sampled_at: string;
  sample_source: string;
  origin_lat: number;
  origin_lon: number;
  origin_bucket: string;
  origin_timezone: string | null;
  resort_name: string;
  canyon_route: CanyonRoute;
  canyon_status: CanyonOpenClosed;
  duration_minutes: number;
  distance_miles: number;
  congestion_ratio: number | null;
  curation_status: string | null;
  keep_reason: string | null;
};

// Payload used when inserting normalized route samples into the database
export type RouteSampleInsert = {
  sample_source: string;
  origin_lat: number;
  origin_lon: number;
  origin_bucket: string;
  origin_timezone: string;
  resort_name: string;
  canyon_route: CanyonRoute;
  canyon_status: CanyonOpenClosed;
  duration_minutes: number;
  distance_miles: number;
  congestion_ratio?: number | null;
};

// Route API result shape returned to the UI
export type RouteResult = {
  durationMinutes: number;
  distanceMiles: number;
  chaosIndex: number | null;
  baselineFreeFlowMinutes: number;
  restrictionSeverity: number;
  resortId: string;
  resortName: string;
  canyonRoute: CanyonRoute;
  // v2 Access Friction fields (present when v2 model is active)
  accessFriction?: {
    chaos: number;
    congestion: number;
    hazard: number;
    weatherPenalty: number;
    volatility: number;
    buildState: string;
    travelNowMin: number | null;
    travelMedianMin: number;
    travel95thMin: number;
    hazards: { type: string; severity: number }[];
    congestionLabel: string;
  };
};

// v2 Snow Opportunity API response shape
export type SnowOpportunityResult = {
  probability: number;
  probabilityPct: number;
  components: {
    pA: number;
    pB: number;
    pC: number;
  };
  wetBulbC: number;
  densityKgM3: number;
};

// v2 Powder Signal API response shape (replaces v1 PowderSignalResult)
export type PowderSignalV2Result = {
  // v2 Snow Opportunity
  snowOpportunity: SnowOpportunityResult;
  // v2 Crowding
  crowding: {
    demandScore: number;
    label: string;
  };
  // Legacy fields (kept for backward compatibility during migration)
  probability: number | null;
  level: "low" | "watch" | "rising" | "strong";
  reasons: string[];
  snowfallLast12hCm: number;
  snowfallLast3hCm: number;
  snowfallLast24hCm: number;
  hasTrafficAnomaly: boolean;
  hasTrafficBuild: boolean;
  weatherStationCount: number;
  snowSource: "open-meteo" | "weather-stations" | "none";
};
