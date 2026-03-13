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
  };
};

type SnowApiSuccessResponse = {
  available: true;
  source: "open-meteo";
  snowfall_last_12h_cm: number;
  snowfall_last_3h_cm: number;
};

type SnowApiUnavailableResponse = {
  available: false;
  source: "open-meteo";
  snowfall_last_12h_cm: null;
  snowfall_last_3h_cm: null;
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
    `&hourly=snowfall` +
    `&past_days=1`;

  try {
    const data = await fetchOpenMeteoSnow(url);

    const snowfall = data.hourly?.snowfall ?? [];

    const last12h = snowfall.slice(-12);
    const last3h = snowfall.slice(-3);

    const totalSnow12h = last12h.reduce(
      (sum: number, value: number | null) => sum + (value ?? 0),
      0
    );

    const totalSnow3h = last3h.reduce(
      (sum: number, value: number | null) => sum + (value ?? 0),
      0
    );

    const response: SnowApiSuccessResponse = {
      available: true,
      source: "open-meteo",
      snowfall_last_12h_cm: totalSnow12h,
      snowfall_last_3h_cm: totalSnow3h,
    };

    return NextResponse.json(response);
  } catch (err) {
    console.error("Snow provider unavailable after retries", err, { lat, lon });

    const response: SnowApiUnavailableResponse = {
      available: false,
      source: "open-meteo",
      snowfall_last_12h_cm: null,
      snowfall_last_3h_cm: null,
      error: "Snow provider unavailable",
    };

    return NextResponse.json(response);
  }
}
