import { NextResponse } from "next/server";
import { computePowderProbability } from "../../../lib/powderProbability";
import { resorts } from "../../../data/resorts";
import { getSupabaseServerKey, getSupabaseUrl } from "../../../lib/supabase";
import { haversineMiles } from "../../../lib/geo";

type PowderSignal = {
  probability: number | null;
  level: "low" | "watch" | "rising" | "strong";
  reasons: string[];
};

type PowderSignalResult = PowderSignal & {
  snowfallLast12hCm: number;
  snowfallLast3hCm: number;
  hasTrafficAnomaly: boolean;
  hasTrafficBuild: boolean;
  weatherStationCount: number;
  snowSource: "open-meteo" | "weather-stations" | "none";
};

type WeatherStation = {
  id: number;
  name: string;
  lat: number;
  lon: number;
  airTemp: string | null;
  surfaceTemp: string | null;
  surfaceStatus: string | null;
  precipitation: string | null;
  windAvg: string | null;
  windGust: string | null;
  windDir: string | null;
  lastUpdated: number | null;
  corridor: string | null;
  distanceMiles: number | null;
};

type SignalRow = {
  resort_name?: string | null;
};

type SnowApiResponse = {
  snowfall_last_12h_cm?: number;
  snowfall_last_3h_cm?: number;
};

function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function estimateSnowfallSignals(stations: WeatherStation[]): {
  snowfallLast12hCm: number;
  snowfallLast3hCm: number;
} {
  if (stations.length === 0) {
    return { snowfallLast12hCm: 0, snowfallLast3hCm: 0 };
  }

  let score = 0;

  for (const station of stations) {
    const airTemp = toNumber(station.airTemp);
    const surfaceTemp = toNumber(station.surfaceTemp);
    const windGust = toNumber(station.windGust);
    const precipText = (station.precipitation || "").toLowerCase();
    const surfaceStatus = (station.surfaceStatus || "").toLowerCase();

    if (precipText === "yes") score += 1.2;
    if (surfaceStatus.includes("wet")) score += 0.5;
    if (surfaceStatus.includes("snow")) score += 1.0;
    if (surfaceStatus.includes("ice")) score += 0.6;

    if (airTemp !== null && airTemp <= 34) score += 0.6;
    if (airTemp !== null && airTemp <= 28) score += 0.4;

    if (surfaceTemp !== null && surfaceTemp <= 34) score += 0.5;
    if (surfaceTemp !== null && surfaceTemp <= 28) score += 0.3;

    if (windGust !== null && windGust >= 20) score += 0.2;
    if (windGust !== null && windGust >= 30) score += 0.2;
  }

  const meanScore = score / stations.length;

  const snowfallLast12hCm = Math.round(Math.min(18, meanScore * 5));
  const snowfallLast3hCm = Math.round(Math.min(8, meanScore * 2.2));

  return { snowfallLast12hCm, snowfallLast3hCm };
}

function classifyLevel(probability: number | null): PowderSignal["level"] {
  if (probability === null) return "low";
  if (probability < 25) return "low";
  if (probability < 50) return "watch";
  if (probability < 75) return "rising";
  return "strong";
}

function buildReasons(
  snowfall12: number,
  snowfall3: number,
  anomaly: boolean,
  trafficBuild: boolean
): string[] {
  const reasons: string[] = [];

  if (snowfall12 >= 8) reasons.push("meaningful 12h snowfall");
  if (snowfall3 >= 3) reasons.push("recent snowfall still active");
  if (trafficBuild) reasons.push("traffic build detected");
  if (anomaly) reasons.push("severe congestion anomaly detected");

  return reasons;
}

async function fetchSnowTotals(
  baseUrl: string,
  lat: number,
  lon: number
): Promise<{ snowfallLast12hCm: number; snowfallLast3hCm: number } | null> {
  try {
    const res = await fetch(`${baseUrl}/api/snow?lat=${lat}&lon=${lon}`, {
      cache: "no-store",
    });

    if (!res.ok) {
      console.error("snow fetch failed", res.status, res.statusText, {
        lat,
        lon,
      });
      return null;
    }

    const data = (await res.json()) as SnowApiResponse;
    const snowfallLast12hCm = data.snowfall_last_12h_cm;
    const snowfallLast3hCm = data.snowfall_last_3h_cm;

    if (
      typeof snowfallLast12hCm !== "number" ||
      typeof snowfallLast3hCm !== "number"
    ) {
      return null;
    }

    return { snowfallLast12hCm, snowfallLast3hCm };
  } catch (err) {
    console.error("snow fetch failed", err);
    return null;
  }
}

export async function GET(request: Request) {
  /*
  NOTE
  -----
  Powder Signal currently fuses:

  - Open-Meteo snowfall totals per resort
  - UDOT weather-station fallback storm evidence
  - traffic_anomalies active rows
  - traffic_build active rows

  This route is the backend source of truth for powder probability shown in the UI.
  */

  const results: Record<string, PowderSignalResult> = {};
  const baseUrl = process.env.BASE_URL || new URL(request.url).origin;

  let stations: WeatherStation[] = [];

  try {
    const res = await fetch(`${baseUrl}/api/weather-stations`, {
      cache: "no-store",
    });

    if (!res.ok) {
      console.error("weather station fetch failed", res.status, res.statusText);
    } else {
      const data = await res.json();
      stations = (data?.stations || []) as WeatherStation[];
    }
  } catch (err) {
    console.error("weather station fetch failed", err);
  }

  const snowByResort = new Map<
    string,
    { snowfallLast12hCm: number; snowfallLast3hCm: number }
  >();

  await Promise.all(
    resorts.map(async (resort) => {
      const totals = await fetchSnowTotals(baseUrl, resort.snowLat, resort.snowLon);
      if (totals) {
        snowByResort.set(resort.name, totals);
      }
    })
  );

  // --- Traffic build detection ---
  const supabaseUrl = getSupabaseUrl();
  const supabaseAnonKey = getSupabaseServerKey();
  const recentCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const trafficBuildSet = new Set<string>();

  if (supabaseUrl && supabaseAnonKey) {
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/traffic_build?select=resort_name&last_seen=gte.${encodeURIComponent(recentCutoff)}`,
        {
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
          },
          cache: "no-store",
        }
      );

      if (res.ok) {
        const rows = (await res.json()) as SignalRow[];
        for (const row of rows) {
          if (row?.resort_name) {
            trafficBuildSet.add(row.resort_name);
          }
        }
      }
    } catch (err) {
      console.error("traffic build fetch failed", err);
    }
  }

  // --- Traffic anomaly detection ---
  const anomalySet = new Set<string>();

  if (supabaseUrl && supabaseAnonKey) {
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/traffic_anomalies?select=resort_name&sampled_at=gte.${encodeURIComponent(recentCutoff)}`,
        {
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
          },
          cache: "no-store",
        }
      );

      if (res.ok) {
        const rows = (await res.json()) as SignalRow[];
        for (const row of rows) {
          if (row?.resort_name) {
            anomalySet.add(row.resort_name);
          }
        }
      }
    } catch (err) {
      console.error("traffic anomaly fetch failed", err);
    }
  }

  for (const resort of resorts) {
    // Find nearby weather stations for this resort
    const nearbyStations = stations
      .map((station) => ({
        station,
        distance: haversineMiles(resort.lat, resort.lon, station.lat, station.lon),
      }))
      .filter((entry) => entry.distance <= 10)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 4)
      .map((entry) => entry.station);

    const stationEstimate = estimateSnowfallSignals(nearbyStations);
    const directSnowTotals = snowByResort.get(resort.name);
    const snowfallLast12hCm =
      directSnowTotals?.snowfallLast12hCm ?? stationEstimate.snowfallLast12hCm;
    const snowfallLast3hCm =
      directSnowTotals?.snowfallLast3hCm ?? stationEstimate.snowfallLast3hCm;
    const snowSource = directSnowTotals
      ? "open-meteo"
      : nearbyStations.length > 0
        ? "weather-stations"
        : "none";

    const hasTrafficAnomaly = anomalySet.has(resort.name);
    const hasTrafficBuild = trafficBuildSet.has(resort.name);

    const probability = computePowderProbability(
      snowfallLast12hCm,
      snowfallLast3hCm,
      hasTrafficAnomaly,
      hasTrafficBuild
    );

    const level = classifyLevel(probability);

    const reasons = buildReasons(
      snowfallLast12hCm,
      snowfallLast3hCm,
      hasTrafficAnomaly,
      hasTrafficBuild
    );

    results[resort.name] = {
      probability,
      level,
      reasons,
      snowfallLast12hCm,
      snowfallLast3hCm,
      hasTrafficAnomaly,
      hasTrafficBuild,
      weatherStationCount: nearbyStations.length,
      snowSource,
    };
  }

  return NextResponse.json({
    success: true,
    resorts: results,
  });
}
