"use client";

import { useEffect, useRef, useState } from "react";
import {
  corridorList,
  type CorridorKey,
  type CorridorStatus,
} from "../data/corridors";
import { resorts } from "../data/resorts";
import { haversineMiles } from "../lib/geo";
import { supabase } from "../lib/supabaseClient";
import { fetchAllBaselinesForOrigin, fetchBaselineForOrigin } from "../lib/baselineLookup";
import type { CanyonRoute, RouteResult } from "../lib/types";

// Page-local UI response types. These can be consolidated into shared types later.
type CanyonStatus = CorridorStatus;
type CanyonResponse = Partial<Record<CorridorKey, CanyonStatus>>;

type RouteInfo = RouteResult;

type PowderSignalInfo = {
  probability: number | null;
  level: "low" | "watch" | "rising" | "strong";
  reasons: string[];
  snowfallLast12hCm: number;
  snowfallLast3hCm: number;
  snowfallLast24hCm?: number;
  hasTrafficAnomaly: boolean;
  hasTrafficBuild: boolean;
  weatherStationCount: number;
  snowSource: "open-meteo" | "weather-stations" | "none";
  // v2 Snow Opportunity
  snowOpportunity?: {
    probability: number;
    probabilityPct: number;
    components: { pA: number; pB: number; pC: number };
    wetBulbC: number;
    densityKgM3: number;
  };
  // v2 Crowding
  crowding?: {
    demandScore: number;
    label: string;
  };
};

const regionLabels: Record<string, string> = {
  cottonwoods: "Cottonwoods",
  utah_valley: "Utah Valley",
  park_city: "Park City",
  ogden_valley: "Ogden Valley",
};

const activeCorridors = corridorList.filter((corridor) =>
  resorts.some((resort) => resort.corridorKey === corridor.key)
);

const LIVE_ROUTE_COUNT = 4;

function getOriginBucket(lat: number, lon: number): string {
  return `${lat.toFixed(2)}_${lon.toFixed(2)}`;
}

/** Return the LIVE_ROUTE_COUNT nearest resort IDs sorted by straight-line distance. */
function getNearestResortIds(
  userLat: number,
  userLon: number
): Set<string> {
  const sorted = [...resorts]
    .map((r) => ({
      id: r.id,
      distance: haversineMiles(userLat, userLon, r.lat, r.lon),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, LIVE_ROUTE_COUNT);
  return new Set(sorted.map((r) => r.id));
}

function buildSignalFingerprint(
  powder: Record<string, PowderSignalInfo>,
  canyon: CanyonResponse | null,
  baselines: Record<string, { baseline: number; count: number }>
): string {
  const parts: string[] = [];
  for (const name of resorts.map((resort) => resort.name).sort()) {
    const powderSignal = powder[name];
    if (powderSignal) {
      const snowOpp = powderSignal.snowOpportunity;
      const crowd = powderSignal.crowding;
      parts.push(
        `${name}:lvl=${powderSignal.level},anom=${powderSignal.hasTrafficAnomaly},build=${powderSignal.hasTrafficBuild},prob=${powderSignal.probability},snow12=${Math.round(powderSignal.snowfallLast12hCm)},snow3=${Math.round(powderSignal.snowfallLast3hCm)}` +
        (snowOpp ? `,soP=${snowOpp.probabilityPct},pA=${snowOpp.components.pA.toFixed(2)},pB=${snowOpp.components.pB.toFixed(2)},pC=${snowOpp.components.pC.toFixed(2)}` : "") +
        (crowd ? `,dem=${crowd.demandScore.toFixed(2)}` : "")
      );
    }

    const baseline = baselines[name];
    if (baseline) {
      parts.push(`${name}:bl=${baseline.baseline},cnt=${baseline.count}`);
    }
  }

  if (canyon) {
    for (const corridor of activeCorridors) {
      const status = canyon[corridor.key];
      if (status) {
        parts.push(
          `${corridor.key}=${status.status}:${(status.reason ?? "").toLowerCase()}`
        );
      }
    }
  }

  return parts.join("|");
}

function summarizeStatusReason(reason?: string): string | null {
  if (!reason) {
    return null;
  }

  const compact = reason.replace(/\s+/g, " ").trim();

  if (compact.length <= 220) {
    return compact;
  }

  return `${compact.slice(0, 217)}...`;
}

function getCongestionRatio(
  durationMinutes: number | null,
  baselineMinutes: number | null
): number | null {
  if (
    durationMinutes === null ||
    baselineMinutes === null ||
    !Number.isFinite(baselineMinutes) ||
    baselineMinutes <= 0
  ) {
    return null;
  }

  return durationMinutes / baselineMinutes;
}

function deriveRoadStatus(
  canyonClosed: boolean,
  hasCorridorAdvisory: boolean,
  durationMinutes: number | null,
  congestionRatio: number | null,
  accessFriction?: RouteResult["accessFriction"]
): string {
  if (canyonClosed) {
    return "Corridor closed";
  }

  if (durationMinutes === null) {
    return "--";
  }

  // v2: use Access Friction congestion label when available
  if (accessFriction) {
    if (hasCorridorAdvisory && accessFriction.hazard > 0) {
      return `Travel advisory`;
    }
    return accessFriction.congestionLabel || "Normal for this time";
  }

  // v1 fallback
  if (hasCorridorAdvisory && (congestionRatio === null || congestionRatio <= 1.15)) {
    return "Travel advisory";
  }

  if (congestionRatio === null || congestionRatio <= 1.15) {
    return "Open";
  }

  if (congestionRatio <= 1.35) {
    return "Slow traffic";
  }

  return "Heavy delays";
}

function deriveRecommendation(
  canyonClosed: boolean,
  reopen: string | undefined,
  hasCorridorAdvisory: boolean,
  durationMinutes: number | null,
  congestionRatio: number | null,
  accessFriction?: RouteResult["accessFriction"],
  snowOpportunity?: PowderSignalInfo["snowOpportunity"],
  crowding?: PowderSignalInfo["crowding"]
): string {
  if (canyonClosed) {
    return reopen ? `Wait until ${reopen}` : "Wait for reopening";
  }

  if (durationMinutes === null) {
    return "--";
  }

  // v2: compute recommendation from utility function when all pillars available
  if (accessFriction && snowOpportunity) {
    const af = accessFriction.chaos;
    if (af >= 100) {
      return reopen ? `Wait until ${reopen}` : "Road closed";
    }

    const snowProb = snowOpportunity.probability;
    const demand = crowding?.demandScore ?? 0;
    const U = 1.0 * snowProb - 0.7 * (af / 100) - 0.3 * demand;

    if (U > 0.4) return "Go!";
    if (U > 0.15) return "Worth considering";
    if (U > -0.1) return "Marginal";
    return "Not worth it";
  }

  // v1 fallback
  if (hasCorridorAdvisory && (congestionRatio === null || congestionRatio <= 1.15)) {
    return "Check road advisory";
  }

  if (congestionRatio === null || congestionRatio <= 1.15) {
    return "Normal for this time";
  }

  if (congestionRatio <= 1.35) {
    return "Leave soon";
  }

  return "Expect delays";
}

export default function Home() {
  const [location, setLocation] = useState<{
    lat: number;
    lon: number;
  } | null>(null);

  const [canyonStatus, setCanyonStatus] = useState<CanyonResponse | null>(null);
  const [routeInfo, setRouteInfo] = useState<Record<string, RouteInfo>>({});
  /** Tracks whether each resort's data came from a live API call or a cached DB sample. */
  const [routeDataSource, setRouteDataSource] = useState<Record<string, "live" | "cached">>({});
  /** For cached routes, stores when the sample was taken. */
  const [cachedSampledAt, setCachedSampledAt] = useState<Record<string, string>>({});
  const [routeBaselines, setRouteBaselines] = useState<
    Record<string, { baseline: number; count: number }>
  >({});
  const [powderSignals, setPowderSignals] = useState<
    Record<string, PowderSignalInfo>
  >({});
  const [autoSamplingEnabled, setAutoSamplingEnabled] = useState(true);
  const [apiPaused, setApiPaused] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  // Refs for signal-change detection (smart auto-refresh)
  const locationRef = useRef<{ lat: number; lon: number } | null>(null);
  const signalFingerprintRef = useRef<string>("");
  const routeRefreshTriggerRef = useRef(0);
  const [routeRefreshTrigger, setRouteRefreshTrigger] = useState(0);

  function shouldLogManualSample(
    originBucket: string,
    resortName: string
  ): boolean {
    try {
      const storageKey = `manualRouteSample:${originBucket}:${resortName}`;
      const lastLoggedAtRaw = window.localStorage.getItem(storageKey);
      const now = Date.now();
      const cooldownMs = 10 * 60 * 1000;

      if (lastLoggedAtRaw) {
        const lastLoggedAt = Number.parseInt(lastLoggedAtRaw, 10);
        if (Number.isFinite(lastLoggedAt) && now - lastLoggedAt < cooldownMs) {
          return false;
        }
      }

      window.localStorage.setItem(storageKey, String(now));
      return true;
    } catch {
      return true;
    }
  }

  // --- Smart auto-refresh: poll cheap signals and trigger full refresh on change ---
  useEffect(() => {
    let isCancelled = false;

    async function pollSignals() {
      try {
        const originBucket = locationRef.current
          ? getOriginBucket(locationRef.current.lat, locationRef.current.lon)
          : null;

        // Fetch powder signal (free: Supabase + Open-Meteo)
        const powderUrl = originBucket
          ? `/api/powder-signal?originBucket=${encodeURIComponent(originBucket)}`
          : "/api/powder-signal";
        const powderRes = await fetch(powderUrl, {
          cache: "no-store",
        });
        let newPowder: Record<string, PowderSignalInfo> = {};
        if (powderRes.ok) {
          const data = await powderRes.json();
          newPowder = (data?.resorts ?? {}) as Record<string, PowderSignalInfo>;
        }

        // Fetch canyon status (UDOT — cached 3 min server-side)
        const canyonRes = await fetch("/api/canyon-status", {
          cache: "no-store",
        });
        let newCanyon: CanyonResponse | null = null;
        if (canyonRes.ok) {
          newCanyon = (await canyonRes.json()) as CanyonResponse;
        }

        // Fetch baselines (free: Supabase query)
        let newBaselines: Record<string, { baseline: number; count: number }> = {};
        if (locationRef.current) {
          try {
            newBaselines = await fetchAllBaselinesForOrigin(
              supabase,
              getOriginBucket(locationRef.current.lat, locationRef.current.lon)
            );
          } catch {
            // Keep existing baselines on error
          }
        }

        if (isCancelled) return;

        // Check if anything meaningful changed
        const newFingerprint = buildSignalFingerprint(newPowder, newCanyon, newBaselines);
        const changed =
          signalFingerprintRef.current !== "" &&
          newFingerprint !== signalFingerprintRef.current;

        // Always update displayed signals
        setPowderSignals(newPowder);
        if (newCanyon) setCanyonStatus(newCanyon);
        if (Object.keys(newBaselines).length > 0) setRouteBaselines(newBaselines);
        signalFingerprintRef.current = newFingerprint;

        // If signals changed, trigger a full route refresh
        if (changed) {
          console.info("Signal change detected — refreshing routes");
          routeRefreshTriggerRef.current += 1;
          setRouteRefreshTrigger(routeRefreshTriggerRef.current);
          setLastRefreshedAt(new Date().toLocaleTimeString());
        }
      } catch (err) {
        console.error("Signal poll failed:", err);
      }
    }

    // Initial fetch
    pollSignals();

    // Poll every 5 minutes (free signals only — no Google Maps cost)
    const intervalId = window.setInterval(pollSignals, 5 * 60 * 1000);

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, [location]);

  useEffect(() => {
    const savedPreference = window.localStorage.getItem("autoSamplingEnabled");
    if (savedPreference !== null) {
      setAutoSamplingEnabled(savedPreference === "true");
    }
  }, []);

  useEffect(() => {
    if (!location) return;
    const currentLocation = location;

    async function loadBaselines() {
      try {
        const originBucket = getOriginBucket(
          currentLocation.lat,
          currentLocation.lon
        );
        const map = await fetchAllBaselinesForOrigin(supabase, originBucket);
        setRouteBaselines(map);
      } catch (err) {
        console.error("Baseline fetch failed:", err);
      }
    }

    loadBaselines();
  }, [location, routeRefreshTrigger]);

  useEffect(() => {
    if (!navigator.geolocation) return;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        };
        locationRef.current = loc;
        setLocation(loc);
      },
      (err) => {
        console.error("Geolocation failed:", err);
      }
    );
  }, []);

  useEffect(() => {
    if (!location) return;
    const currentLocation = location;

    async function syncSavedOriginToggle() {
      try {
        const { data: authData, error: authError } =
          await supabase.auth.getUser();

        if (authError) {
          console.warn("Origin sync: auth error –", authError.message);
          return;
        }

        const userId = authData.user?.id;

        if (!userId) {
          console.info(
            "Origin sync: user not logged in – skipping origin save"
          );
          return;
        }

        const originBucket = getOriginBucket(
          currentLocation.lat,
          currentLocation.lon
        );
        const originTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const payload = {
          user_id: userId,
          origin_lat: currentLocation.lat,
          origin_lon: currentLocation.lon,
          origin_bucket: originBucket,
          origin_timezone: originTimezone,
          is_active: autoSamplingEnabled,
        };

        if (autoSamplingEnabled) {
          const { error: deactivateError } = await supabase
            .from("saved_origins")
            .update({ is_active: false })
            .eq("user_id", userId)
            .neq("origin_bucket", originBucket)
            .eq("is_active", true);

          if (deactivateError) {
            throw deactivateError;
          }
        }

        const { data: existingOrigins, error: existingOriginError } =
          await supabase
            .from("saved_origins")
            .select("id")
            .eq("user_id", userId)
            .eq("origin_bucket", originBucket)
            .limit(1);

        if (existingOriginError) {
          throw existingOriginError;
        }

        if ((existingOrigins ?? []).length > 0) {
          const { error: updateError } = await supabase
            .from("saved_origins")
            .update(payload)
            .eq("user_id", userId)
            .eq("origin_bucket", originBucket);

          if (updateError) {
            throw updateError;
          }
          console.info(
            `Origin sync: updated existing origin ${originBucket} for user ${userId}`
          );
        } else {
          const { error: insertError } = await supabase
            .from("saved_origins")
            .insert(payload);

          if (insertError) {
            throw insertError;
          }
          console.info(
            `Origin sync: inserted new origin ${originBucket} for user ${userId}`
          );
        }
      } catch (err) {
        console.error("Origin sync failed:", err);
      }
    }

    syncSavedOriginToggle();
    window.localStorage.setItem(
      "autoSamplingEnabled",
      String(autoSamplingEnabled)
    );
  }, [location, autoSamplingEnabled]);

  // Canyon status is now fetched by the smart signal poller above.
  // This standalone effect is no longer needed.

  useEffect(() => {
    if (!location || !canyonStatus) return;
    const currentLocation = location;
    const currentCanyonStatus = canyonStatus;
    const nearestIds = getNearestResortIds(currentLocation.lat, currentLocation.lon);

    async function loadRoutes() {
      try {
        const originBucket = getOriginBucket(
          currentLocation.lat,
          currentLocation.lon
        );
        const originTimezone =
          Intl.DateTimeFormat().resolvedOptions().timeZone;

        const nextRouteInfo: Record<string, RouteInfo> = {};
        const nextDataSource: Record<string, "live" | "cached"> = {};
        const nextCachedSampledAt: Record<string, string> = {};

        // --- Live routes for nearest resorts (Google Maps API) ---
        const liveResorts = resorts.filter((r) => nearestIds.has(r.id));
        const cachedResorts = resorts.filter((r) => !nearestIds.has(r.id));

        let pauseDetected = false;

        const liveResults = await Promise.all(
          liveResorts.map(async (resort) => {
            try {
              const res = await fetch("/api/routes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  origin: currentLocation,
                  resortId: resort.id,
                }),
              });

              if (res.status === 503) {
                pauseDetected = true;
                return null;
              }

              if (!res.ok) {
                console.error(
                  `Failed to fetch route for ${resort.name}:`,
                  await res.text()
                );
                return null;
              }

              const data = await res.json();
              const route = data.routes?.[0];
              if (!route) {
                console.error(`No route returned for ${resort.name}`);
                return null;
              }

              const durationSeconds = Number.parseInt(
                String(route.duration).replace("s", ""),
                10
              );

              return {
                name: resort.name,
                source: "live" as const,
                info: {
                  durationMinutes: Math.round(durationSeconds / 60),
                  distanceMiles: route.distanceMeters / 1609.34,
                  chaosIndex: data.chaosIndex ?? null,
                  baselineFreeFlowMinutes:
                    typeof data.baselineFreeFlowMinutes === "number"
                      ? data.baselineFreeFlowMinutes
                      : resort.baselineFreeFlowMinutes,
                  restrictionSeverity:
                    typeof data.restrictionSeverity === "number"
                      ? data.restrictionSeverity
                      : 0,
                  resortId: data.resortId ?? resort.id,
                  resortName: data.resortName ?? resort.name,
                  canyonRoute: data.canyonRoute ?? resort.corridorKey,
                  accessFriction: data.accessFriction,
                } satisfies RouteInfo,
              };
            } catch (err) {
              console.error(`Route fetch failed for ${resort.name}:`, err);
              return null;
            }
          })
        );

        for (const result of liveResults) {
          if (!result) continue;
          nextRouteInfo[result.name] = result.info;
          nextDataSource[result.name] = "live";
        }

        // --- Cached routes for farther resorts (free Supabase read) ---
        for (const resort of cachedResorts) {
          try {
            const { data: rows, error } = await supabase
              .from("route_samples")
              .select("duration_minutes, distance_miles, congestion_ratio, sampled_at")
              .eq("origin_bucket", originBucket)
              .eq("resort_name", resort.name)
              .order("sampled_at", { ascending: false })
              .limit(1);

            if (error || !rows || rows.length === 0) continue;

            const row = rows[0];
            nextRouteInfo[resort.name] = {
              durationMinutes: row.duration_minutes,
              distanceMiles: row.distance_miles,
              chaosIndex: null, // will be derived from baseline in card rendering
              baselineFreeFlowMinutes: resort.baselineFreeFlowMinutes,
              restrictionSeverity: 0,
              resortId: resort.id,
              resortName: resort.name,
              canyonRoute: resort.corridorKey,
            };
            nextDataSource[resort.name] = "cached";
            if (row.sampled_at) {
              nextCachedSampledAt[resort.name] = row.sampled_at;
            }
          } catch (err) {
            console.error(`Cached route fetch failed for ${resort.name}:`, err);
          }
        }

        // --- Log manual samples for live routes only ---
        for (const result of liveResults) {
          if (!result) continue;
          try {
            const resort = liveResorts.find((r) => r.name === result.name);
            if (!resort) continue;

            const canyon = currentCanyonStatus[resort.corridorKey];
            const canyonStatusValue = canyon?.status ?? "open";

            let congestionRatio: number | null = null;
            const baselineResult = await fetchBaselineForOrigin(
              supabase,
              originBucket,
              resort.name
            );
            if (baselineResult !== null && baselineResult.baseline > 0) {
              congestionRatio = result.info.durationMinutes / baselineResult.baseline;
            }

            if (shouldLogManualSample(originBucket, resort.name)) {
              const manualSampleRes = await fetch("/api/manual-samples", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  origin_lat: currentLocation.lat,
                  origin_lon: currentLocation.lon,
                  origin_bucket: originBucket,
                  origin_timezone: originTimezone,
                  resort_name: resort.name,
                  corridor_key: resort.corridorKey as CanyonRoute,
                  canyon_status: canyonStatusValue,
                  duration_minutes: result.info.durationMinutes,
                  distance_miles: result.info.distanceMiles,
                  congestion_ratio: congestionRatio,
                }),
              });

              if (!manualSampleRes.ok) {
                console.error(
                  "Manual route sample insert failed:",
                  await manualSampleRes.text()
                );
              }
            }
          } catch (err) {
            console.error("Route sample logging failed:", err);
          }
        }

        setApiPaused(pauseDetected);
        setRouteInfo(nextRouteInfo);
        setRouteDataSource(nextDataSource);
        setCachedSampledAt(nextCachedSampledAt);
      } catch (error) {
        console.error("Route fetch failed:", error);
      }
    }

    loadRoutes();
  }, [location, canyonStatus, routeRefreshTrigger]);

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
        <header className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.25em] text-sky-300">
              poweee
            </p>

            <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">
              Ski resort road conditions
            </h1>

            <p className="mt-4 max-w-2xl text-base text-slate-300 sm:text-lg">
              Check drive times, road status, and quick recommendations for
              nearby ski resorts (Current version only supports in UT, USA).
            </p>
          </div>

          <div className="flex gap-3">
            <a
              href="/admin"
              className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
            >
              Admin
            </a>
            <a
              href="/profile"
              className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
            >
              Profile
            </a>
          </div>
        </header>

        {location && (
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1">
              <p className="text-sm text-slate-400">
                Your location detected: {location.lat.toFixed(2)},{" "}
                {location.lon.toFixed(2)}
              </p>
              {lastRefreshedAt && (
                <p className="text-xs text-slate-500">
                  Auto-refreshed at {lastRefreshedAt}
                </p>
              )}
            </div>

            <label className="inline-flex items-center gap-3 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200">
              <span>Auto baseline sampling</span>
              <button
                type="button"
                onClick={() => setAutoSamplingEnabled((prev) => !prev)}
                className={`relative h-6 w-11 rounded-full transition ${
                  autoSamplingEnabled ? "bg-emerald-500/70" : "bg-slate-700"
                }`}
                aria-pressed={autoSamplingEnabled}
                aria-label="Toggle automatic baseline sampling"
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${
                    autoSamplingEnabled ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </label>
          </div>
        )}

        {canyonStatus && (
          <div className="mb-6 grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {activeCorridors.map((corridor) => {
              const status = canyonStatus[corridor.key];
              if (!status) {
                return null;
              }

              const statusLabel =
                status.status === "closed"
                  ? "CLOSED"
                  : status.reason
                    ? "ADVISORY"
                    : "OPEN";
              const summarizedReason = summarizeStatusReason(status.reason);

              return (
                <div
                  key={corridor.key}
                  className={`rounded-xl border p-4 text-sm ${
                    status.status === "closed"
                      ? "border-red-500/20 bg-red-500/10 text-red-100"
                      : status.reason
                        ? "border-amber-500/20 bg-amber-500/10 text-amber-100"
                        : "border-sky-500/20 bg-sky-500/10 text-slate-200"
                  }`}
                >
                  <p className="font-medium">
                    {status.shortName}: {statusLabel}
                  </p>
                  {summarizedReason ? (
                    <p className="mt-2 text-xs opacity-90">{summarizedReason}</p>
                  ) : null}
                  {status.reopen ? (
                    <p className="mt-2 text-xs opacity-90">
                      Reopen: {status.reopen}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {apiPaused && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            Live routes temporarily paused by admin. Cached data may still be shown.
          </div>
        )}

        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[...resorts]
            .map((resort) => {
              const route = routeInfo[resort.name];
              const distance = route?.distanceMiles ?? null;
              const estimatedDriveMinutes = route?.durationMinutes ?? null;

              return { resort, distance, estimatedDriveMinutes };
            })
            .sort((a, b) => {
              const canyonA = canyonStatus?.[a.resort.corridorKey];
              const canyonB = canyonStatus?.[b.resort.corridorKey];

              const closedA = canyonA?.status === "closed";
              const closedB = canyonB?.status === "closed";

              if (closedA && !closedB) return 1;
              if (!closedA && closedB) return -1;

              if (a.estimatedDriveMinutes === null) return 1;
              if (b.estimatedDriveMinutes === null) return -1;

              return a.estimatedDriveMinutes - b.estimatedDriveMinutes;
            })
            .map(({ resort, distance, estimatedDriveMinutes }) => {
              const route = routeInfo[resort.name];
              const resortCanyon = canyonStatus?.[resort.corridorKey];
              const canyonClosed = resortCanyon?.status === "closed";
              const hasCorridorAdvisory =
                Boolean(resortCanyon?.reason) && !canyonClosed;
              const baselineEntry = routeBaselines[resort.name];
              const powderSignal = powderSignals[resort.name];

              // v2 Snow Opportunity + Crowding
              const snowOpp = powderSignal?.snowOpportunity;
              const crowdingInfo = powderSignal?.crowding;
              const snowPct = snowOpp?.probabilityPct ?? powderSignal?.probability ?? null;

              const hasTrafficAnomaly =
                powderSignal?.hasTrafficAnomaly ?? false;
              const hasTrafficBuild =
                powderSignal?.hasTrafficBuild ?? false;
              const snowfallLast12hCm = powderSignal?.snowfallLast12hCm ?? 0;
              const snowfallLast3hCm = powderSignal?.snowfallLast3hCm ?? 0;
              const snowfallLast24hCm = powderSignal?.snowfallLast24hCm ?? 0;

              const baselineLearning =
                !baselineEntry || baselineEntry.count < 10;

              const af = route?.accessFriction;
              const chaosIndex = af?.chaos ?? route?.chaosIndex ?? null;
              const chaosLabel =
                af?.congestionLabel ??
                (chaosIndex === null
                  ? "--"
                  : chaosIndex === 100
                    ? "Closed"
                    : chaosIndex <= 5
                      ? "Low"
                      : chaosIndex <= 20
                        ? "Moderate"
                        : chaosIndex <= 50
                          ? "Heavy"
                          : "Severe");

              const effectiveBaselineMinutes =
                route?.baselineFreeFlowMinutes ??
                baselineEntry?.baseline ??
                resort.baselineFreeFlowMinutes;
              const congestionRatio = getCongestionRatio(
                estimatedDriveMinutes,
                effectiveBaselineMinutes
              );
              const derivedRoadStatus = deriveRoadStatus(
                canyonClosed,
                hasCorridorAdvisory,
                estimatedDriveMinutes,
                congestionRatio,
                af
              );

              const derivedRecommendation = deriveRecommendation(
                canyonClosed,
                resortCanyon?.reopen,
                hasCorridorAdvisory,
                estimatedDriveMinutes,
                congestionRatio,
                af,
                snowOpp,
                crowdingInfo
              );

              const cardStyle = canyonClosed
                ? "border-red-700/60 bg-red-900/20"
                : chaosIndex === null
                  ? "border-white/10 bg-white/5"
                  : chaosIndex <= 10
                    ? "border-emerald-500/40 bg-emerald-500/10"
                    : chaosIndex <= 30
                      ? "border-yellow-500/40 bg-yellow-500/10"
                      : chaosIndex <= 60
                        ? "border-orange-500/40 bg-orange-500/10"
                        : "border-red-500/40 bg-red-500/10";

              return (
                <div
                  key={resort.name}
                  className={`rounded-2xl border ${cardStyle} p-5 shadow-lg shadow-black/20`}
                >
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                    {regionLabels[resort.region] ?? resort.region}
                  </p>
                  <h2 className="text-2xl font-semibold">{resort.name}</h2>

                  {canyonClosed && (
                    <p className="mt-2 text-sm font-medium text-red-300">
                      {resortCanyon?.name} closed
                    </p>
                  )}

                  <p className="mt-4 text-sm text-slate-300">
                    ETA:{" "}
                    {canyonClosed
                      ? "Unavailable while closed"
                      : estimatedDriveMinutes === null
                        ? "--"
                        : `${estimatedDriveMinutes} min`}
                  </p>

                  <p className="mt-2 text-sm text-slate-300">
                    Traffic: {baselineLearning ? "Learning baseline…" : chaosLabel}
                    {!baselineLearning &&
                    chaosIndex !== null &&
                    chaosIndex !== 100
                      ? ` (${chaosIndex})`
                      : ""}
                  </p>

                  <p className="mt-2 text-sm text-slate-300">
                    Road: {derivedRoadStatus}
                  </p>

                  <p className="mt-2 text-sm text-sky-300">
                    {derivedRecommendation}
                  </p>

                  <p className="mt-2 text-sm text-slate-300">
                    Snow:{" "}
                    {snowPct === null ? "--" : `${snowPct}%`}
                    {crowdingInfo ? ` • ${crowdingInfo.label}` : ""}
                  </p>

                  {snowOpp && snowPct !== null && snowPct > 0 && (
                    <p className="mt-1 text-xs text-slate-500">
                      {snowfallLast3hCm > 0 && `${snowfallLast3hCm.toFixed(0)}cm/3h `}
                      {snowfallLast12hCm > 0 && `${snowfallLast12hCm.toFixed(0)}cm/12h `}
                      {snowfallLast24hCm > 0 && `${snowfallLast24hCm.toFixed(0)}cm/24h`}
                    </p>
                  )}

                  {hasTrafficAnomaly && (
                    <p className="mt-3 text-sm font-medium text-red-300">
                      Severe congestion anomaly
                    </p>
                  )}

                  {!hasTrafficAnomaly && hasTrafficBuild && (
                    <p className="mt-3 text-sm font-medium text-amber-300">
                      Traffic building vs typical
                    </p>
                  )}

                  <p className="mt-4 text-sm text-slate-400">
                    Distance:{" "}
                    {distance === null ? "--" : `${distance.toFixed(1)} miles`}
                  </p>

                  {routeDataSource[resort.name] === "cached" && cachedSampledAt[resort.name] && (
                    <p className="mt-1 text-xs text-slate-500">
                      ETA from {(() => {
                        const ageMs = Date.now() - new Date(cachedSampledAt[resort.name]).getTime();
                        const mins = Math.round(ageMs / 60000);
                        if (mins < 1) return "just now";
                        if (mins < 60) return `${mins}m ago`;
                        const hrs = Math.floor(mins / 60);
                        const rem = mins % 60;
                        return `${hrs}h ${rem}m ago`;
                      })()}
                    </p>
                  )}
                </div>
              );
            })}
        </section>
      </div>
    </main>
  );
}
