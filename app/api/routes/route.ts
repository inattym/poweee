import { NextResponse } from "next/server";
import { computeAccessFriction, canyonStatusToHazards } from "../../../lib/accessFriction";
import { getResortById, resorts } from "../../../data/resorts";
import type { CorridorKey, CorridorStatus } from "../../../data/corridors";
import { getSupabaseServerKey, getSupabaseUrl } from "../../../lib/supabase";
import { haversineMiles } from "../../../lib/geo";
import { fetchGoogleRoute } from "../../../lib/googleRoutes";
import { isGoogleMapsPaused } from "../../../lib/apiPauseCheck";

type CanyonApiResponse = Partial<Record<CorridorKey, CorridorStatus>>;

type LatLon = {
  lat: number;
  lon: number;
};

function getBaseUrl(req: Request): string {
  if (process.env.BASE_URL) {
    return process.env.BASE_URL;
  }

  const url = new URL(req.url);
  return `${url.protocol}//${url.host}`;
}

function parseDurationMinutes(duration: string | undefined): number | null {
  if (!duration) return null;
  const seconds = Number.parseInt(duration.replace("s", ""), 10);
  if (!Number.isFinite(seconds)) return null;
  return seconds / 60;
}

function getNearestResort(destination: LatLon) {
  let best = resorts[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const resort of resorts) {
    const distance = haversineMiles(
      destination.lat,
      destination.lon,
      resort.lat,
      resort.lon
    );

    if (distance < bestDistance) {
      bestDistance = distance;
      best = resort;
    }
  }

  return best;
}

function getRestrictionSeverity(
  canyonRoute: CorridorKey,
  canyonData: CanyonApiResponse
): number {
  const canyon = canyonData[canyonRoute];
  const status = (canyon?.status || "").toLowerCase();
  const reason = (canyon?.reason || "").toLowerCase();
  const combined = `${status} ${reason}`;

  if (combined.includes("closed")) return 1;
  if (combined.includes("avalanche")) return 0.6;
  if (combined.includes("traction")) return 0.25;
  if (combined.includes("restriction")) return 0.25;

  return 0;
}

function getCanyonHazards(
  canyonRoute: CorridorKey,
  canyonData: CanyonApiResponse
) {
  const canyon = canyonData[canyonRoute];
  return canyonStatusToHazards(
    canyon?.status ?? "open",
    canyon?.reason
  );
}

async function fetchBaselineMinutes(
  originBucket: string,
  resortName: string,
  currentTravelMinutes: number | null
): Promise<number> {
  const supabaseUrl = getSupabaseUrl();
  const supabaseAnonKey = getSupabaseServerKey();

  if (!supabaseUrl || !supabaseAnonKey) {
    return currentTravelMinutes ?? 30;
  }

  const metricsQueryUrl =
    `${supabaseUrl}/rest/v1/route_baseline_metrics` +
    `?select=baseline_duration_minutes` +
    `&origin_bucket=eq.${encodeURIComponent(originBucket)}` +
    `&resort_name=eq.${encodeURIComponent(resortName)}` +
    `&limit=1`;

  try {
    const res = await fetch(metricsQueryUrl, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return currentTravelMinutes ?? 30;
    }

    const rows = await res.json();
    const row = Array.isArray(rows) ? rows[0] : null;

    if (
      row &&
      typeof row.baseline_duration_minutes === "number" &&
      row.baseline_duration_minutes > 0
    ) {
      return row.baseline_duration_minutes;
    }
  } catch (err) {
    console.error("Failed to fetch route baseline:", err);
  }

  const legacyQueryUrl =
    `${supabaseUrl}/rest/v1/route_baselines` +
    `?select=baseline_minutes` +
    `&origin_bucket=eq.${encodeURIComponent(originBucket)}` +
    `&resort_name=eq.${encodeURIComponent(resortName)}` +
    `&limit=1`;

  try {
    const res = await fetch(legacyQueryUrl, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return currentTravelMinutes ?? 30;
    }

    const rows = await res.json();
    const row = Array.isArray(rows) ? rows[0] : null;

    if (
      row &&
      typeof row.baseline_minutes === "number" &&
      row.baseline_minutes > 0
    ) {
      return row.baseline_minutes;
    }
  } catch (err) {
    console.error("Failed to fetch legacy route baseline:", err);
  }

  return currentTravelMinutes ?? 30;
}

export async function POST(req: Request) {
  const body = await req.json();
  const { origin, destination, resortId } = body as {
    origin?: LatLon;
    destination?: LatLon;
    resortId?: string;
  };

  const validOrigin =
    origin &&
    Number.isFinite(origin.lat) &&
    Number.isFinite(origin.lon);

  const validDestination =
    destination &&
    Number.isFinite(destination.lat) &&
    Number.isFinite(destination.lon);

  if (!validOrigin || (!validDestination && !resortId)) {
    return NextResponse.json(
      { error: "Invalid origin or destination coordinates" },
      { status: 400 }
    );
  }

  // Check kill switch before making any Google Maps calls
  if (await isGoogleMapsPaused()) {
    return NextResponse.json(
      { error: "Google Maps API is currently paused by admin" },
      { status: 503 }
    );
  }

  const key = process.env.GOOGLE_MAPS_ROUTES_API_KEY;

  if (!key) {
    return NextResponse.json(
      { error: "Missing GOOGLE_MAPS_ROUTES_API_KEY" },
      { status: 500 }
    );
  }

  const resolvedResort = resortId
    ? getResortById(resortId)
    : validDestination
      ? getNearestResort(destination)
      : undefined;

  if (!resolvedResort) {
    return NextResponse.json({ error: "Unknown resortId" }, { status: 400 });
  }

  const resolvedDestination = validDestination
    ? destination
    : {
        lat: resolvedResort.lat,
        lon: resolvedResort.lon,
      };

  const routeResult = await fetchGoogleRoute(
    key,
    origin.lat,
    origin.lon,
    resolvedDestination.lat,
    resolvedDestination.lon
  );

  if (!routeResult.ok) {
    return NextResponse.json(
      { error: "Failed to fetch Google route", details: routeResult.error },
      { status: routeResult.status === 429 ? 429 : 500 }
    );
  }

  const route = routeResult.route;
  const data = { routes: [route] };
  const currentTravelMinutes = parseDurationMinutes(route?.duration);

  const originBucket = `${Number(origin.lat).toFixed(2)}_${Number(origin.lon).toFixed(2)}`;

  const canyonRes = await fetch(`${getBaseUrl(req)}/api/canyon-status`, {
    cache: "no-store",
  });
  const canyonData: CanyonApiResponse = canyonRes.ok
    ? ((await canyonRes.json()) as CanyonApiResponse)
    : {};

  const restrictionSeverity = getRestrictionSeverity(
    resolvedResort.corridorKey,
    canyonData
  );

  const baselineFreeFlowMinutes = await fetchBaselineMinutes(
    originBucket,
    resolvedResort.name,
    currentTravelMinutes
  );

  // v2: Access Friction (replaces Chaos Index)
  const hazards = getCanyonHazards(resolvedResort.corridorKey, canyonData);
  const af = computeAccessFriction({
    travelTimeNow: currentTravelMinutes,
    t50: baselineFreeFlowMinutes, // bootstrap: use baseline as T50 proxy
    hazards,
  });

  return NextResponse.json({
    ...data,
    // Legacy field: use AF chaos score for backward compatibility
    chaosIndex: af.chaos,
    currentTravelMinutes,
    baselineFreeFlowMinutes,
    restrictionSeverity,
    resortId: resolvedResort.id,
    resortName: resolvedResort.name,
    canyonRoute: resolvedResort.corridorKey,
    // v2 Access Friction details
    accessFriction: {
      chaos: af.chaos,
      congestion: af.congestion,
      hazard: af.hazard,
      weatherPenalty: af.weatherPenalty,
      volatility: af.volatility,
      buildState: af.buildState,
      travelNowMin: af.travelNowMin,
      travelMedianMin: af.travelMedianMin,
      travel95thMin: af.travel95thMin,
      hazards: af.hazards,
      congestionLabel: af.congestionLabel,
    },
  });
}
