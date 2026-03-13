"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { resorts } from "../data/resorts";
import { supabase } from "../lib/supabaseClient";
import { fetchAllBaselinesForOrigin, fetchBaselineForOrigin } from "../lib/baselineLookup";
import type { CanyonRoute, RouteResult } from "../lib/types";

// Page-local UI response types. These can be consolidated into shared types later.
type CanyonStatus = {
  name: string;
  status: "open" | "closed";
  reason?: string;
  reopen?: string;
};

type CanyonResponse = {
  SR210: CanyonStatus;
  SR190: CanyonStatus;
};

type RouteInfo = RouteResult;

type PowderSignalInfo = {
  probability: number | null;
  level: "low" | "watch" | "rising" | "strong";
  reasons: string[];
  snowfallLast12hCm: number;
  snowfallLast3hCm: number;
  hasTrafficAnomaly: boolean;
  hasTrafficBuild: boolean;
  weatherStationCount: number;
  snowSource: "open-meteo" | "weather-stations" | "none";
};

export default function Home() {
  const [location, setLocation] = useState<{
    lat: number;
    lon: number;
  } | null>(null);

  const [canyonStatus, setCanyonStatus] = useState<CanyonResponse | null>(null);
  const [routeInfo, setRouteInfo] = useState<Record<string, RouteInfo>>({});
  const [routeBaselines, setRouteBaselines] = useState<
    Record<string, { baseline: number; count: number }>
  >({});
  const [powderSignals, setPowderSignals] = useState<
    Record<string, PowderSignalInfo>
  >({});
  const [autoSamplingEnabled, setAutoSamplingEnabled] = useState(true);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  // Refs for signal-change detection (smart auto-refresh)
  const signalFingerprintRef = useRef<string>("");
  const routeRefreshTriggerRef = useRef(0);
  const [routeRefreshTrigger, setRouteRefreshTrigger] = useState(0);

  /** Build a fingerprint string from the signals that matter for auto-refresh.
   *  ETA fluctuations are intentionally excluded — only structural signals. */
  function buildSignalFingerprint(
    powder: Record<string, PowderSignalInfo>,
    canyon: CanyonResponse | null
  ): string {
    const parts: string[] = [];
    for (const name of resorts.map((r) => r.name).sort()) {
      const p = powder[name];
      if (p) {
        parts.push(
          `${name}:lvl=${p.level},anom=${p.hasTrafficAnomaly},build=${p.hasTrafficBuild},prob=${p.probability},snow12=${Math.round(p.snowfallLast12hCm)},snow3=${Math.round(p.snowfallLast3hCm)}`
        );
      }
    }
    if (canyon) {
      parts.push(`sr210=${canyon.SR210.status},sr190=${canyon.SR190.status}`);
    }
    return parts.join("|");
  }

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
        // Fetch powder signal (free: Supabase + Open-Meteo)
        const powderRes = await fetch("/api/powder-signal", {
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

        if (isCancelled) return;

        // Check if anything meaningful changed
        const newFingerprint = buildSignalFingerprint(newPowder, newCanyon);
        const changed =
          signalFingerprintRef.current !== "" &&
          newFingerprint !== signalFingerprintRef.current;

        // Always update displayed signals
        setPowderSignals(newPowder);
        if (newCanyon) setCanyonStatus(newCanyon);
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
  }, []);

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
        const originBucket = `${currentLocation.lat.toFixed(2)}_${currentLocation.lon.toFixed(2)}`;
        const map = await fetchAllBaselinesForOrigin(supabase, originBucket);
        setRouteBaselines(map);
      } catch (err) {
        console.error("Baseline fetch failed:", err);
      }
    }

    loadBaselines();
  }, [location]);

  useEffect(() => {
    if (!navigator.geolocation) return;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        });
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

        const originBucket = `${currentLocation.lat.toFixed(2)}_${currentLocation.lon.toFixed(2)}`;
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

    async function loadRoutes() {
      try {
        const results = await Promise.all(
          resorts.map(async (resort) => {
            try {
              const res = await fetch("/api/routes", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  origin: currentLocation,
                  destination: {
                    lat: resort.lat,
                    lon: resort.lon,
                  },
                }),
              });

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

              const distanceMiles = route.distanceMeters / 1609.34;

              return {
                name: resort.name,
                info: {
                  durationMinutes: Math.round(durationSeconds / 60),
                  distanceMiles,
                  chaosIndex: data.chaosIndex ?? null,
                  baselineFreeFlowMinutes:
                    typeof data.baselineFreeFlowMinutes === "number"
                      ? data.baselineFreeFlowMinutes
                      : resort.baselineFreeFlowMinutes,
                  restrictionSeverity:
                    typeof data.restrictionSeverity === "number"
                      ? data.restrictionSeverity
                      : 0,
                  resortName: data.resortName ?? resort.name,
                  canyonRoute: data.canyonRoute ?? resort.canyonRoute,
                } satisfies RouteInfo,
              };
            } catch (err) {
              console.error(`Route fetch failed for ${resort.name}:`, err);
              return null;
            }
          })
        );

        const nextRouteInfo: Record<string, RouteInfo> = {};

        for (const result of results) {
          if (!result) {
            continue;
          }

          nextRouteInfo[result.name] = result.info;

          try {
            const resort = resorts.find((r) => r.name === result.name);
            if (!resort) continue;

            const canyon = currentCanyonStatus[resort.canyonRoute];
            const canyonStatusValue = canyon?.status ?? "open";

            const originBucket = `${currentLocation.lat.toFixed(2)}_${currentLocation.lon.toFixed(2)}`;
            const originTimezone =
              Intl.DateTimeFormat().resolvedOptions().timeZone;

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
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  origin_lat: currentLocation.lat,
                  origin_lon: currentLocation.lon,
                  origin_bucket: originBucket,
                  origin_timezone: originTimezone,
                  resort_name: resort.name,
                  canyon_route: resort.canyonRoute as CanyonRoute,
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

        setRouteInfo(nextRouteInfo);
      } catch (error) {
        console.error("Route fetch failed:", error);
      }
    }

    loadRoutes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
          <div className="mb-6 rounded-xl border border-sky-500/20 bg-sky-500/10 p-4 text-sm text-slate-200">
            <p>
              LCC (SR-210): {canyonStatus.SR210.status.toUpperCase()}
              {canyonStatus.SR210.reason
                ? ` • ${canyonStatus.SR210.reason}`
                : ""}
              {canyonStatus.SR210.reopen
                ? ` • Reopen: ${canyonStatus.SR210.reopen}`
                : ""}
            </p>
            <p className="mt-2">
              BCC (SR-190): {canyonStatus.SR190.status.toUpperCase()}
              {canyonStatus.SR190.reason
                ? ` • ${canyonStatus.SR190.reason}`
                : ""}
              {canyonStatus.SR190.reopen
                ? ` • Reopen: ${canyonStatus.SR190.reopen}`
                : ""}
            </p>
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
              const canyonA = canyonStatus?.[a.resort.canyonRoute];
              const canyonB = canyonStatus?.[b.resort.canyonRoute];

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
              const resortCanyon = canyonStatus?.[resort.canyonRoute];
              const canyonClosed = resortCanyon?.status === "closed";
              const baselineEntry = routeBaselines[resort.name];
              const powderSignal = powderSignals[resort.name];

              const hasTrafficAnomaly =
                powderSignal?.hasTrafficAnomaly ?? false;
              const hasTrafficBuild =
                powderSignal?.hasTrafficBuild ?? false;
              const snowfallLast12hCm = powderSignal?.snowfallLast12hCm ?? 0;
              const snowfallLast3hCm = powderSignal?.snowfallLast3hCm ?? 0;
              const powderProbability = powderSignal?.probability ?? null;
              const powderLevel = powderSignal?.level ?? "low";
              const powderReasons = powderSignal?.reasons ?? [];
              const hasPowderSignal = (powderProbability ?? 0) >= 70;

              const baselineLearning =
                !baselineEntry || baselineEntry.count < 10;

              const chaosIndex = route?.chaosIndex ?? null;
              const chaosLabel =
                chaosIndex === null
                  ? "--"
                  : chaosIndex === 100
                    ? "Closed"
                    : chaosIndex <= 5
                      ? "Low"
                      : chaosIndex <= 20
                        ? "Moderate"
                        : chaosIndex <= 50
                          ? "Heavy"
                          : "Severe";

              const derivedRoadStatus = canyonClosed
                ? "Canyon closed"
                : estimatedDriveMinutes === null
                  ? "--"
                  : estimatedDriveMinutes <= 45
                    ? "Open"
                    : estimatedDriveMinutes <= 55
                      ? "Slow traffic"
                      : "Heavy delays";

              const derivedRecommendation = canyonClosed
                ? resortCanyon?.reopen
                  ? `Wait until ${resortCanyon.reopen}`
                  : "Wait for reopening"
                : estimatedDriveMinutes === null
                  ? "--"
                  : estimatedDriveMinutes <= 45
                    ? "Good to go"
                    : estimatedDriveMinutes <= 55
                      ? "Leave soon"
                      : "Expect delays";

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
                    Chaos: {baselineLearning ? "Learning baseline…" : chaosLabel}
                    {!baselineLearning &&
                    chaosIndex !== null &&
                    chaosIndex !== 100
                      ? ` (${chaosIndex})`
                      : ""}
                  </p>

                  <p className="mt-2 text-sm text-slate-300">
                    Road status: {derivedRoadStatus}
                  </p>

                  <p className="mt-2 text-sm text-sky-300">
                    Recommendation: {derivedRecommendation}
                  </p>

                  <p className="mt-2 text-sm text-slate-300">
                    Powder:{" "}
                    {powderProbability === null ? "--" : `${powderProbability}%`}{" "}
                    • {powderLevel}
                  </p>

                  {powderReasons.length > 0 && (
                    <p className="mt-2 text-sm text-slate-300">
                      Signals: {powderReasons.join(" • ")}
                    </p>
                  )}

                  {hasTrafficAnomaly && (
                    <p className="mt-3 text-sm font-medium text-red-300">
                      Severe congestion anomaly detected
                    </p>
                  )}

                  {!hasTrafficAnomaly && hasTrafficBuild && (
                    <p className="mt-3 text-sm font-medium text-amber-300">
                      Traffic building detected
                    </p>
                  )}

                  {hasPowderSignal && (
                    <p className="mt-3 text-sm font-medium text-sky-200">
                      Powder signal: {powderProbability}% chance from{" "}
                      {snowfallLast12hCm.toFixed(0)}cm in 12h and{" "}
                      {snowfallLast3hCm.toFixed(0)}cm in 3h
                      {hasTrafficAnomaly && " + severe traffic anomaly"}
                      {!hasTrafficAnomaly &&
                        hasTrafficBuild &&
                        " + traffic build"}
                    </p>
                  )}

                  <p className="mt-4 text-sm text-slate-400">
                    Distance:{" "}
                    {distance === null ? "--" : `${distance.toFixed(1)} miles`}
                  </p>
                </div>
              );
            })}
        </section>
      </div>
    </main>
  );
}
