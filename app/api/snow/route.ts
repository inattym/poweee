import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const DEFAULT_LAT = 40.759;
const DEFAULT_LON = -111.857;
const OPEN_METEO_TIMEOUT_MS = 8000;
const OPEN_METEO_MAX_ATTEMPTS = 3;
const OPEN_METEO_RETRY_DELAYS_MS = [300, 900];

type OpenMeteoSnowResponse = {
  hourly?: {
    snowfall?: Array<number | null>;
    temperature_2m?: Array<number | null>;
    relative_humidity_2m?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
  };
};

type SnowApiSuccessResponse = {
  available: true;
  source: "open-meteo";
  snowfall_last_12h_cm: number;
  snowfall_last_3h_cm: number;
  snowfall_last_24h_cm: number;
  temperature_c: number | null;
  relative_humidity_pct: number | null;
  wind_speed_ms: number | null;
};

type SnowApiUnavailableResponse = {
  available: false;
  source: "open-meteo";
  snowfall_last_12h_cm: null;
  snowfall_last_3h_cm: null;
  snowfall_last_24h_cm: null;
  temperature_c: null;
  relative_humidity_pct: null;
  wind_speed_ms: null;
  error: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchOpenMeteoSnow(
  url: string
): Promise<OpenMeteoSnowResponse> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= OPEN_METEO_MAX_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(OPEN_METEO_TIMEOUT_MS),
      });

      if (!res.ok) {
        throw new Error(`Open-Meteo responded with ${res.status}`);
      }

      return (await res.json()) as OpenMeteoSnowResponse;
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error("Unknown snow provider error");

      if (attempt < OPEN_METEO_MAX_ATTEMPTS) {
        await sleep(OPEN_METEO_RETRY_DELAYS_MS[attempt - 1] ?? 1000);
      }
    }
  }

  throw lastError ?? new Error("Open-Meteo request failed");
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  const latParam = searchParams.get("lat");
  const lonParam = searchParams.get("lon");

  const parsedLat = latParam ? Number.parseFloat(latParam) : DEFAULT_LAT;
  const parsedLon = lonParam ? Number.parseFloat(lonParam) : DEFAULT_LON;

  const lat = Number.isFinite(parsedLat) ? parsedLat : DEFAULT_LAT;
  const lon = Number.isFinite(parsedLon) ? parsedLon : DEFAULT_LON;

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat}` +
    `&longitude=${lon}` +
    `&hourly=snowfall,temperature_2m,relative_humidity_2m,wind_speed_10m` +
    `&past_days=1`;

  try {
    const data = await fetchOpenMeteoSnow(url);

    const snowfall = data.hourly?.snowfall ?? [];
    const temps = data.hourly?.temperature_2m ?? [];
    const rhs = data.hourly?.relative_humidity_2m ?? [];
    const winds = data.hourly?.wind_speed_10m ?? [];

    const last24h = snowfall.slice(-24);
    const last12h = snowfall.slice(-12);
    const last3h = snowfall.slice(-3);

    const sumArr = (arr: Array<number | null>) =>
      arr.reduce((sum: number, v: number | null) => sum + (v ?? 0), 0);

    const totalSnow24h = sumArr(last24h);
    const totalSnow12h = sumArr(last12h);
    const totalSnow3h = sumArr(last3h);

    // Latest available values for current conditions
    const lastTemp = temps.length > 0 ? temps[temps.length - 1] : null;
    const lastRh = rhs.length > 0 ? rhs[rhs.length - 1] : null;
    // Open-Meteo wind_speed_10m is in km/h; convert to m/s
    const lastWindKmh = winds.length > 0 ? winds[winds.length - 1] : null;
    const lastWindMs = lastWindKmh !== null ? lastWindKmh / 3.6 : null;

    const response: SnowApiSuccessResponse = {
      available: true,
      source: "open-meteo",
      snowfall_last_12h_cm: totalSnow12h,
      snowfall_last_3h_cm: totalSnow3h,
      snowfall_last_24h_cm: totalSnow24h,
      temperature_c: lastTemp ?? null,
      relative_humidity_pct: lastRh ?? null,
      wind_speed_ms: lastWindMs !== null ? Math.round(lastWindMs * 10) / 10 : null,
    };

    return NextResponse.json(response);
  } catch (err) {
    console.error("Snow provider unavailable after retries", err, { lat, lon });

    const response: SnowApiUnavailableResponse = {
      available: false,
      source: "open-meteo",
      snowfall_last_12h_cm: null,
      snowfall_last_3h_cm: null,
      snowfall_last_24h_cm: null,
      temperature_c: null,
      relative_humidity_pct: null,
      wind_speed_ms: null,
      error: "Snow provider unavailable",
    };

    return NextResponse.json(response);
  }
}
