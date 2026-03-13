export type CanyonRoute = "SR210" | "SR190";
export type CanyonOpenClosed = "open" | "closed";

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
  resortName: string;
  canyonRoute: CanyonRoute;
};
