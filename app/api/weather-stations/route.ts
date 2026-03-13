import { NextResponse } from "next/server";
import { getCached, setCache } from "../../../lib/udotCache";
import { haversineMiles } from "../../../lib/geo";

/** UDOT rate limit: 10 req / 60 s.
 *  Weather station data changes slowly — 5-minute cache is plenty. */
const CACHE_KEY = "weather-stations";
const CACHE_TTL = 300; // seconds

type CachedStationsResult = {
  success: true;
  count: number;
  stations: WeatherStation[];
};

type WeatherStation = {
  id: number;
  name: string;
  lat: number | null;
  lon: number | null;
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

type UdotWeatherStation = {
  Id?: number;
  StationName?: string | null;
  Latitude?: number | string | null;
  Longitude?: number | string | null;
  AirTemperature?: string | null;
  SurfaceTemp?: string | null;
  SurfaceStatus?: string | null;
  Precipitation?: string | null;
  WindSpeedAvg?: string | null;
  WindSpeedGust?: string | null;
  WindDirection?: string | null;
  LastUpdated?: number | null;
  CameraSource?: string | null;
  Roadway?: string | null;
};

const CANYON_TARGETS = [
  { name: "LCC", lat: 40.5852, lon: -111.6441 },
  { name: "BCC", lat: 40.6093, lon: -111.5876 },
  { name: "Parleys", lat: 40.7528, lon: -111.6248 },
] as const;

const MAX_DISTANCE_MILES = 12;

const CANYON_KEYWORDS = [
  "sr-210",
  "sr210",
  "little cottonwood",
  "lcc",
  "alta",
  "snowbird",
  "white pine",
  "powerhouse",
  "sr-190",
  "sr190",
  "big cottonwood",
  "bcc",
  "brighton",
  "solitude",
  "cardiff",
  "spruces",
  "guardsman",
  "torpedo",
  "s-turns",
  "parleys",
  "mt. aire",
  "mount aire",
  "lambs canyon",
  "jeremy ranch",
  "quarry",
  "east canyon",
  "summit",
] as const;

function looksCanyonRelevant(text: string | null | undefined): boolean {
  const t = (text || "").toLowerCase();
  return CANYON_KEYWORDS.some((keyword) => t.includes(keyword));
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number.parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

function getNearestCorridor(
  lat: number | null,
  lon: number | null
): { corridor: string | null; distanceMiles: number | null } {
  if (lat === null || lon === null) {
    return { corridor: null, distanceMiles: null };
  }

  let bestCorridor: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const target of CANYON_TARGETS) {
    const distance = haversineMiles(lat, lon, target.lat, target.lon);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestCorridor = target.name;
    }
  }

  if (!Number.isFinite(bestDistance) || bestDistance > MAX_DISTANCE_MILES) {
    return { corridor: null, distanceMiles: null };
  }

  return {
    corridor: bestCorridor,
    distanceMiles: Number(bestDistance.toFixed(2)),
  };
}

export async function GET() {
  // Return cached response if still fresh
  const cached = getCached<CachedStationsResult>(CACHE_KEY);
  if (cached) {
    return NextResponse.json(cached);
  }

  const key = process.env.UDOT_API_KEY;

  if (!key) {
    return NextResponse.json(
      { success: false, error: "Missing UDOT_API_KEY" },
      { status: 500 }
    );
  }

  const url = `https://www.udottraffic.utah.gov/api/v2/get/weatherstations?key=${key}&format=json`;

  try {
    const res = await fetch(url, { cache: "no-store" });

    if (!res.ok) {
      console.error("UDOT weather stations request failed:", res.status, res.statusText);
      return NextResponse.json(
        {
          success: false,
          error: "UDOT request failed",
          status: res.status,
          statusText: res.statusText,
        },
        { status: 500 }
      );
    }

    const data = (await res.json()) as UdotWeatherStation[];

    const stations: WeatherStation[] = data
      .map((s: UdotWeatherStation) => {
        const lat = toNumber(s.Latitude);
        const lon = toNumber(s.Longitude);
        const nearest = getNearestCorridor(lat, lon);
        const stationName = s.StationName ?? null;
        const safeStationName = stationName ?? `UDOT Station ${s.Id ?? -1}`;
        const cameraSource = s.CameraSource ?? null;
        const roadway = s.Roadway ?? null;
        const textRelevant =
          looksCanyonRelevant(stationName) ||
          looksCanyonRelevant(cameraSource) ||
          looksCanyonRelevant(roadway);

        const physicallyRelevant =
          nearest.distanceMiles !== null && nearest.distanceMiles <= 6;

        const stationRelevant = textRelevant || physicallyRelevant;

        return {
          id: s.Id ?? -1,
          name: safeStationName,
          lat,
          lon,
          airTemp: s.AirTemperature ?? null,
          surfaceTemp: s.SurfaceTemp ?? null,
          surfaceStatus: s.SurfaceStatus ?? null,
          precipitation: s.Precipitation ?? null,
          windAvg: s.WindSpeedAvg ?? null,
          windGust: s.WindSpeedGust ?? null,
          windDir: s.WindDirection ?? null,
          lastUpdated: s.LastUpdated ?? null,
          corridor: stationRelevant ? nearest.corridor : null,
          distanceMiles: stationRelevant ? nearest.distanceMiles : null,
        };
      })
      .filter(
        (station: WeatherStation) =>
          station.corridor !== null && station.distanceMiles !== null
      )
      .sort((a: WeatherStation, b: WeatherStation) => {
        const distanceA = a.distanceMiles ?? Number.POSITIVE_INFINITY;
        const distanceB = b.distanceMiles ?? Number.POSITIVE_INFINITY;
        return distanceA - distanceB;
      });

    const result: CachedStationsResult = {
      success: true,
      count: stations.length,
      stations,
    };

    setCache(CACHE_KEY, result, CACHE_TTL);
    return NextResponse.json(result);
  } catch (err) {
    console.error("Failed to fetch weather stations:", err);
    return NextResponse.json(
      { success: false, error: "Failed to fetch weather stations" },
      { status: 500 }
    );
  }
}
