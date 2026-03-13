import { NextResponse } from "next/server";
import { computeChaosIndex } from "../../../lib/chaosIndex";
import { resorts } from "../../../data/resorts";
import { getSupabaseServerKey, getSupabaseUrl } from "../../../lib/supabase";
import { haversineMiles } from "../../../lib/geo";

type CanyonApiResponse = {
  SR210?: {
    status?: string;
    reason?: string;
  };
  SR190?: {
    status?: string;
    reason?: string;
  };
};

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
  canyonRoute: "SR210" | "SR190",
  canyonData: CanyonApiResponse
): number {
  const canyon = canyonRoute === "SR210" ? canyonData.SR210 : canyonData.SR190;
  const status = (canyon?.status || "").toLowerCase();
  const reason = (canyon?.reason || "").toLowerCase();
  const combined = `${status} ${reason}`;

  if (combined.includes("closed")) return 1;
  if (combined.includes("avalanche")) return 0.6;
  if (combined.includes("traction")) return 0.25;
  if (combined.includes("restriction")) return 0.25;

  return 0;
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
  const { origin, destination } = body as {
    origin?: LatLon;
    destination?: LatLon;
  };

  const validOrigin =
    origin &&
    Number.isFinite(origin.lat) &&
    Number.isFinite(origin.lon);

  const validDestination =
    destination &&
    Number.isFinite(destination.lat) &&
    Number.isFinite(destination.lon);

  if (!validOrigin || !validDestination) {
    return NextResponse.json(
      { error: "Invalid origin or destination coordinates" },
      { status: 400 }
    );
  }

  const key = process.env.GOOGLE_MAPS_ROUTES_API_KEY;

  if (!key) {
    return NextResponse.json(
      { error: "Missing GOOGLE_MAPS_ROUTES_API_KEY" },
      { status: 500 }
    );
  }

  const res = await fetch(
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters",
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: {
              latitude: origin.lat,
              longitude: origin.lon,
            },
          },
        },
        destination: {
          location: {
            latLng: {
              latitude: destination.lat,
              longitude: destination.lon,
            },
          },
        },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
      }),
    }
  );

  if (!res.ok) {
    const errorText = await res.text();
    return NextResponse.json(
      { error: "Failed to fetch Google route", details: errorText },
      { status: 500 }
    );
  }

  const data = await res.json();
  const route = data?.routes?.[0];
  const currentTravelMinutes = parseDurationMinutes(route?.duration);

  const nearestResort = getNearestResort(destination);
  const originBucket = `${Number(origin.lat).toFixed(2)}_${Number(origin.lon).toFixed(2)}`;

  const canyonRes = await fetch(`${getBaseUrl(req)}/api/canyon-status`, {
    cache: "no-store",
  });
  const canyonData: CanyonApiResponse = canyonRes.ok
    ? ((await canyonRes.json()) as CanyonApiResponse)
    : {};

  const restrictionSeverity = getRestrictionSeverity(
    nearestResort.canyonRoute,
    canyonData
  );

  const baselineFreeFlowMinutes = await fetchBaselineMinutes(
    originBucket,
    nearestResort.name,
    currentTravelMinutes
  );

  const chaosIndex = computeChaosIndex(
    currentTravelMinutes,
    baselineFreeFlowMinutes,
    restrictionSeverity
  );

  return NextResponse.json({
    ...data,
    chaosIndex,
    currentTravelMinutes,
    baselineFreeFlowMinutes,
    restrictionSeverity,
    resortName: nearestResort.name,
    canyonRoute: nearestResort.canyonRoute,
  });
}
