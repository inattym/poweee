"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";


type CurationRunRow = {
  origin_bucket: string | null;
  run_date: string;
  run_started_at: string;
  run_finished_at: string;
  overnight_samples: number;
  valid_samples: number;
  baselines_written: number;
  anomalies_detected: number;
  early_traffic_signals: number;
};

type BaselineMetricRow = {
  origin_bucket: string;
  resort_name: string;
  baseline_duration_minutes: number;
  sample_count: number;
  last_updated: string;
};

type SavedOriginRow = {
  user_id: string | null;
  origin_bucket: string;
  origin_lat: number;
  origin_lon: number;
  origin_timezone: string;
  is_active: boolean;
  created_at: string;
};

type SampleActivityRow = {
  origin_bucket: string;
  resort_name: string;
  sample_source: string;
  sampled_at: string;
  duration_minutes: number;
  congestion_ratio: number | null;
  canyon_status: string;
};


type RouteSampleRow = {
  origin_bucket: string;
  resort_name: string;
  sample_source: string;
  sampled_at: string;
  duration_minutes: number;
  congestion_ratio: number | null;
  canyon_status: string;
  curation_status: string | null;
  keep_reason: string | null;
};

type TrafficAnomalyRow = {
  origin_bucket: string;
  resort_name: string;
  duration_minutes: number;
  congestion_ratio: number | null;
  sampled_at: string;
  canyon_status: string;
};

type TrafficBuildRow = {
  origin_bucket: string;
  resort_name: string;
  avg_ratio: number;
  samples: number;
  first_seen: string;
  last_seen: string;
};

type SamplerRunRow = {
  id: string;
  run_started_at: string;
  trigger_source: string;
  origin_bucket: string | null;
  rows_inserted: number;
  result: string;
  skip_reason: string | null;
  details: string | null;
};

function getViewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "--";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZone: getViewerTimeZone(),
    timeZoneName: "short",
  }).format(date);
}

function formatRatio(value: number | null | undefined): string {
  if (value === null || value === undefined) return "--";
  return value.toFixed(2);
}

function formatDurationSince(value: string | null | undefined): string {
  if (!value) return "--";

  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return "--";

  const diffMs = Date.now() - then;
  if (diffMs < 0) return "0m ago";

  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours <= 0) return `${minutes}m ago`;
  return `${hours}h ${minutes}m ago`;
}


function getDenverHour(): number {
  const hourString = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    hour: "numeric",
    hour12: false,
  }).format(new Date());
  return Number.parseInt(hourString, 10);
}

function isSamplingWindowHour(hour: number): boolean {
  return hour >= 21 || hour < 8;
}

const PASSCODE_STORAGE_KEY = "adminPasscode";

export default function AdminPage() {
  const [passcode, setPasscode] = useState("");
  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeVerified, setPasscodeVerified] = useState(false);
  const [passcodeError, setPasscodeError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  const [allRouteSamples, setAllRouteSamples] = useState<RouteSampleRow[]>([]);
  const [curationRuns, setCurationRuns] = useState<CurationRunRow[]>([]);
  const [baselineMetrics, setBaselineMetrics] = useState<BaselineMetricRow[]>([]);
  const [savedOrigins, setSavedOrigins] = useState<SavedOriginRow[]>([]);
  const [sampleActivity, setSampleActivity] = useState<SampleActivityRow[]>([]);
  const [trafficAnomalies, setTrafficAnomalies] = useState<TrafficAnomalyRow[]>([]);
  const [trafficBuildRows, setTrafficBuildRows] = useState<TrafficBuildRow[]>([]);
  const [samplerRuns, setSamplerRuns] = useState<SamplerRunRow[]>([]);
  const viewerTimeZone = getViewerTimeZone();

  // On mount, check localStorage for a saved passcode and try to verify it
  useEffect(() => {
    const saved = window.localStorage.getItem(PASSCODE_STORAGE_KEY);
    if (saved) {
      setPasscode(saved);
      setPasscodeInput(saved);
    }
  }, []);

  const loadAdminData = useCallback(async (showSpinner = false) => {
    if (!passcode) return;

    if (showSpinner) {
      setLoading(true);
    }
    setError(null);

    try {
      const res = await fetch("/api/admin", {
        headers: {
          "x-admin-passcode": passcode,
        },
        cache: "no-store",
      });

      const payload = await res.json();

      if (!res.ok || !payload?.success) {
        if (res.status === 401 || res.status === 403) {
          // Bad passcode — clear it and show prompt again
          setPasscodeVerified(false);
          setPasscodeError("Invalid passcode. Please try again.");
          window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
          setLoading(false);
          return;
        }
        throw new Error(payload?.error || "Failed to load admin dashboard data.");
      }

      // Passcode worked — mark verified and persist
      if (!passcodeVerified) {
        setPasscodeVerified(true);
        setPasscodeError(null);
        window.localStorage.setItem(PASSCODE_STORAGE_KEY, passcode);
      }

      setCurationRuns((payload.curationRuns ?? []) as CurationRunRow[]);
      setBaselineMetrics((payload.baselineMetrics ?? []) as BaselineMetricRow[]);
      setSavedOrigins((payload.savedOrigins ?? []) as SavedOriginRow[]);
      setAllRouteSamples((payload.allRouteSamples ?? []) as RouteSampleRow[]);
      setSampleActivity((payload.sampleActivity ?? []) as SampleActivityRow[]);
      setTrafficAnomalies(
        (payload.trafficAnomalies ?? []) as TrafficAnomalyRow[]
      );
      setTrafficBuildRows(
        (payload.trafficBuildRows ?? []) as TrafficBuildRow[]
      );
      setSamplerRuns((payload.samplerRuns ?? []) as SamplerRunRow[]);
      setLastRefreshedAt(new Date().toISOString());

      const sectionErrors = (payload.sectionErrors ?? []) as string[];

      if (sectionErrors.length > 0) {
        console.error("Admin dashboard partial load errors:", sectionErrors);
        setError(`Some admin sections failed to load: ${sectionErrors.join(" | ")}`);
      }
    } catch (err) {
      console.error("Admin dashboard load failed:", err);
      setError("Failed to load admin dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [passcode, passcodeVerified]);

  // When passcode changes, try to load data (verifies passcode too)
  useEffect(() => {
    if (!passcode) return;

    loadAdminData(true);

    const intervalId = window.setInterval(() => {
      loadAdminData(false);
    }, 10000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [passcode, loadAdminData]);

  function handlePasscodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasscodeError(null);
    setPasscode(passcodeInput.trim());
  }

  function handleSignOut() {
    setPasscode("");
    setPasscodeInput("");
    setPasscodeVerified(false);
    setPasscodeError(null);
    window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
  }

  const healthMap = useMemo(() => {
    const grouped: Record<string, { last_sample_at: string; total_samples: number }> = {};

    for (const row of allRouteSamples) {
      const existing = grouped[row.sample_source];
      if (!existing) {
        grouped[row.sample_source] = {
          last_sample_at: row.sampled_at,
          total_samples: 1,
        };
        continue;
      }

      existing.total_samples += 1;
      if (new Date(row.sampled_at).getTime() > new Date(existing.last_sample_at).getTime()) {
        existing.last_sample_at = row.sampled_at;
      }
    }

    return grouped;
  }, [allRouteSamples]);

  const sampleSummaries = useMemo(() => {
    const grouped = new Map<string, { sample_source: string; origin_bucket: string; sample_count: number; last_sample_at: string }>();

    for (const row of allRouteSamples) {
      const key = `${row.sample_source}__${row.origin_bucket}`;
      const existing = grouped.get(key);

      if (!existing) {
        grouped.set(key, {
          sample_source: row.sample_source,
          origin_bucket: row.origin_bucket,
          sample_count: 1,
          last_sample_at: row.sampled_at,
        });
        continue;
      }

      existing.sample_count += 1;
      if (new Date(row.sampled_at).getTime() > new Date(existing.last_sample_at).getTime()) {
        existing.last_sample_at = row.sampled_at;
      }
    }

    return Array.from(grouped.values()).sort(
      (a, b) => new Date(b.last_sample_at).getTime() - new Date(a.last_sample_at).getTime()
    );
  }, [allRouteSamples]);

  const curationStatuses = useMemo(() => {
    const grouped = new Map<string, { curation_status: string | null; keep_reason: string | null; rows: number }>();

    for (const row of allRouteSamples) {
      const key = `${row.curation_status ?? "null"}__${row.keep_reason ?? "null"}`;
      const existing = grouped.get(key);

      if (!existing) {
        grouped.set(key, {
          curation_status: row.curation_status,
          keep_reason: row.keep_reason,
          rows: 1,
        });
        continue;
      }

      existing.rows += 1;
    }

    return Array.from(grouped.values()).sort((a, b) => {
      const statusA = a.curation_status ?? "";
      const statusB = b.curation_status ?? "";
      return statusA.localeCompare(statusB);
    });
  }, [allRouteSamples]);

  const lastManual = healthMap.manual;
  const lastOvernight = healthMap.overnight_auto;
  const lastCurationRun = curationRuns[0];
  const lastBaselineUpdate = baselineMetrics[0];

  // Sampler health block with idle distinction
  const denverHour = getDenverHour();
  const inSamplingWindow = isSamplingWindowHour(denverHour);

  const latestSamplerRun = samplerRuns[0];
  const latestSamplerSkipReason = latestSamplerRun?.skip_reason ?? null;
  const latestSamplerRunAgeMs = latestSamplerRun?.run_started_at
    ? Date.now() - new Date(latestSamplerRun.run_started_at).getTime()
    : null;

  const samplerHealth = !lastOvernight
    ? {
        level: "warning",
        title: "No overnight samples yet",
        description: "The sampler has not inserted any overnight_auto samples yet.",
      }
    : !latestSamplerRun
      ? {
          level: "warning",
          title: "No sampler runs recorded",
          description: "The sampler has not written any sampler_runs rows yet.",
        }
    : !inSamplingWindow && latestSamplerSkipReason === "outside_overnight_window"
      ? {
          level: "idle",
          title: "Sampler idle",
          description: `Outside sampling window. Last sampler run was ${formatDurationSince(latestSamplerRun.run_started_at)} and exited normally.`,
        }
      : latestSamplerRunAgeMs !== null && latestSamplerRunAgeMs > 60 * 60 * 1000
        ? {
            level: "warning",
            title: "Sampler looks stale",
            description: `Last sampler run was ${formatDurationSince(latestSamplerRun.run_started_at)}. Expected a new sampler_runs row within the last hour.`,
          }
        : {
            level: "healthy",
            title: "Sampler healthy",
            description:
              latestSamplerSkipReason === "cooldown_active"
                ? `Last sampler run was ${formatDurationSince(latestSamplerRun.run_started_at)} and skipped because cooldown was active.`
                : `Last sampler run was ${formatDurationSince(latestSamplerRun.run_started_at)}.`,
          };

  // Show passcode prompt if not yet verified
  if (!passcodeVerified) {
    return (
      <main className="min-h-screen bg-slate-950 text-white">
        <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
          <p className="text-sm uppercase tracking-[0.25em] text-sky-300">
            poweee admin
          </p>
          <h1 className="mt-3 text-3xl font-bold">Backend Monitor</h1>
          <p className="mt-3 text-slate-300">
            Enter the admin passcode to access the dashboard.
          </p>

          <form onSubmit={handlePasscodeSubmit} className="mt-8 space-y-4">
            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder="Admin passcode"
              className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white placeholder-slate-500 outline-none focus:border-sky-500/50 focus:ring-1 focus:ring-sky-500/50"
              autoFocus
            />
            <button
              type="submit"
              className="flex w-full items-center justify-center rounded-xl bg-white px-4 py-3 font-medium text-slate-900 transition hover:bg-slate-100"
            >
              Enter
            </button>
          </form>

          {passcodeError && (
            <p className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
              {passcodeError}
            </p>
          )}

          {passcode && !passcodeError && (
            <p className="mt-4 text-sm text-slate-400">Verifying passcode...</p>
          )}

          <div className="mt-8">
            <Link
              href="/"
              className="text-sm text-slate-400 transition hover:text-white"
            >
              &larr; Back to home
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto max-w-7xl px-6 py-10">
        <header className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.25em] text-sky-300">
              poweee admin
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">
              Backend Monitor
            </h1>
            <p className="mt-4 max-w-3xl text-base text-slate-300 sm:text-lg">
              Saved origins, overnight auto sampling, curation, baseline learning,
              traffic anomalies, and powder-day signals.
            </p>
          </div>

          <div className="flex flex-col items-start gap-3 sm:items-end">
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => loadAdminData(true)}
                className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                Refresh now
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                Lock
              </button>
              <Link
                href="/"
                className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                Home
              </Link>
              <Link
                href="/profile"
                className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
              >
                Profile
              </Link>
            </div>
            <p className="text-sm text-slate-400">
              Auto-refreshing every 10s • Times shown in local time ({viewerTimeZone}) • Last refreshed: {formatDateTime(lastRefreshedAt)}
            </p>
          </div>
        </header>

        {error && (
          <div className="mb-6 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-slate-300">
            Loading admin dashboard...
          </div>
        ) : (
          <div className="space-y-8">
            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <h2 className="text-2xl font-semibold">System Health</h2>
              <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
                  <p className="text-sm text-slate-400">Last manual sample</p>
                  <p className="mt-2 text-lg font-semibold">
                    {formatDateTime(lastManual?.last_sample_at)}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    Total manual samples: {lastManual?.total_samples ?? 0}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
                  <p className="text-sm text-slate-400">Last overnight auto sample</p>
                  <p className="mt-2 text-lg font-semibold">
                    {formatDateTime(lastOvernight?.last_sample_at)}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    Total overnight samples: {lastOvernight?.total_samples ?? 0}
                  </p>
                </div>
                <div
                  className={`rounded-2xl border p-5 ${
                    samplerHealth.level === "healthy"
                      ? "border-emerald-500/20 bg-emerald-500/10"
                      : samplerHealth.level === "idle"
                        ? "border-sky-500/20 bg-sky-500/10"
                        : "border-amber-500/20 bg-amber-500/10"
                  }`}
                >
                  <p className="text-sm text-slate-400">Sampler health</p>
                  <p className="mt-2 text-lg font-semibold text-white">
                    {samplerHealth.title}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    {samplerHealth.description}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
                  <p className="text-sm text-slate-400">Last curation run</p>
                  <p className="mt-2 text-lg font-semibold">
                    {formatDateTime(lastCurationRun?.run_started_at)}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    Valid: {lastCurationRun?.valid_samples ?? 0} • Baselines: {lastCurationRun?.baselines_written ?? 0}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-5">
                  <p className="text-sm text-slate-400">Last baseline update</p>
                  <p className="mt-2 text-lg font-semibold">
                    {formatDateTime(lastBaselineUpdate?.last_updated)}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    Resort: {lastBaselineUpdate?.resort_name ?? "--"}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <h2 className="text-2xl font-semibold">Sampler Run History</h2>
              <p className="mt-3 text-sm text-slate-300">
                Recent overnight sampler executions, including inserted rows and skip reasons.
              </p>
              <div className="mt-6 overflow-x-auto">
                <table className="min-w-full text-left text-sm text-slate-300">
                  <thead className="text-slate-400">
                    <tr>
                      <th className="pb-3 pr-6 font-medium">Started</th>
                      <th className="pb-3 pr-6 font-medium">Trigger</th>
                      <th className="pb-3 pr-6 font-medium">Origin</th>
                      <th className="pb-3 pr-6 font-medium">Result</th>
                      <th className="pb-3 pr-6 font-medium">Rows</th>
                      <th className="pb-3 pr-6 font-medium">Skip reason</th>
                      <th className="pb-3 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {samplerRuns.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-6">{formatDateTime(row.run_started_at)}</td>
                        <td className="py-2 pr-6">{row.trigger_source}</td>
                        <td className="py-2 pr-6">{row.origin_bucket ?? "--"}</td>
                        <td className="py-2 pr-6">{row.result}</td>
                        <td className="py-2 pr-6">{row.rows_inserted}</td>
                        <td className="py-2 pr-6">{row.skip_reason ?? "--"}</td>
                        <td className="py-2">{row.details ?? "--"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid gap-8 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Saved Origins</h2>
                <p className="mt-3 text-sm text-slate-300">
                  These are the origins eligible for overnight auto sampling.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Origin</th>
                        <th className="pb-3 pr-6 font-medium">Timezone</th>
                        <th className="pb-3 pr-6 font-medium">Active</th>
                        <th className="pb-3 font-medium">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {savedOrigins.map((origin) => (
                        <tr key={`${origin.origin_bucket}-${origin.created_at}`}>
                          <td className="py-2 pr-6">
                            <div>{origin.origin_bucket}</div>
                            <div className="text-xs text-slate-500">
                              {origin.origin_lat.toFixed(2)}, {origin.origin_lon.toFixed(2)}
                            </div>
                          </td>
                          <td className="py-2 pr-6">{origin.origin_timezone}</td>
                          <td className="py-2 pr-6">
                            <span
                              className={`rounded-full px-3 py-1 text-xs font-medium ${
                                origin.is_active
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-slate-700/70 text-slate-300"
                              }`}
                            >
                              {origin.is_active ? "true" : "false"}
                            </span>
                          </td>
                          <td className="py-2">{formatDateTime(origin.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Sampling Summary</h2>
                <p className="mt-3 text-sm text-slate-300">
                  Aggregated counts of manual and overnight samples by origin bucket.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Source</th>
                        <th className="pb-3 pr-6 font-medium">Origin</th>
                        <th className="pb-3 pr-6 font-medium">Count</th>
                        <th className="pb-3 font-medium">Last sample</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sampleSummaries.map((row) => (
                        <tr key={`${row.sample_source}-${row.origin_bucket}`}>
                          <td className="py-2 pr-6">{row.sample_source}</td>
                          <td className="py-2 pr-6">{row.origin_bucket}</td>
                          <td className="py-2 pr-6">{row.sample_count}</td>
                          <td className="py-2">{formatDateTime(row.last_sample_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <h2 className="text-2xl font-semibold">Recent Sampling Activity</h2>
              <p className="mt-3 text-sm text-slate-300">
                Latest raw route samples written by the browser and overnight automation.
              </p>
              <div className="mt-6 overflow-x-auto">
                <table className="min-w-full text-left text-sm text-slate-300">
                  <thead className="text-slate-400">
                    <tr>
                      <th className="pb-3 pr-6 font-medium">Time</th>
                      <th className="pb-3 pr-6 font-medium">Resort</th>
                      <th className="pb-3 pr-6 font-medium">Source</th>
                      <th className="pb-3 pr-6 font-medium">Origin</th>
                      <th className="pb-3 pr-6 font-medium">Duration</th>
                      <th className="pb-3 pr-6 font-medium">Ratio</th>
                      <th className="pb-3 font-medium">Canyon</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sampleActivity.map((row, index) => (
                      <tr key={`${row.resort_name}-${row.sampled_at}-${index}`}>
                        <td className="py-2 pr-6">{formatDateTime(row.sampled_at)}</td>
                        <td className="py-2 pr-6">{row.resort_name}</td>
                        <td className="py-2 pr-6">{row.sample_source}</td>
                        <td className="py-2 pr-6">{row.origin_bucket}</td>
                        <td className="py-2 pr-6">{row.duration_minutes} min</td>
                        <td className="py-2 pr-6">{formatRatio(row.congestion_ratio)}</td>
                        <td className="py-2">{row.canyon_status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid gap-8 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Curation Status</h2>
                <p className="mt-3 text-sm text-slate-300">
                  Tracks how raw route samples are being curated into useful signals.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Status</th>
                        <th className="pb-3 pr-6 font-medium">Reason</th>
                        <th className="pb-3 font-medium">Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      {curationStatuses.map((row, index) => (
                        <tr key={`${row.curation_status}-${row.keep_reason}-${index}`}>
                          <td className="py-2 pr-6">{row.curation_status ?? "null"}</td>
                          <td className="py-2 pr-6">{row.keep_reason ?? "null"}</td>
                          <td className="py-2">{row.rows}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Baseline Metrics</h2>
                <p className="mt-3 text-sm text-slate-300">
                  Learned baseline travel times currently powering congestion ratios and Chaos Index.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Resort</th>
                        <th className="pb-3 pr-6 font-medium">Origin</th>
                        <th className="pb-3 pr-6 font-medium">Baseline</th>
                        <th className="pb-3 pr-6 font-medium">Samples</th>
                        <th className="pb-3 font-medium">Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {baselineMetrics.map((row) => (
                        <tr key={`${row.origin_bucket}-${row.resort_name}`}>
                          <td className="py-2 pr-6">{row.resort_name}</td>
                          <td className="py-2 pr-6">{row.origin_bucket}</td>
                          <td className="py-2 pr-6">{row.baseline_duration_minutes} min</td>
                          <td className="py-2 pr-6">{row.sample_count}</td>
                          <td className="py-2">{formatDateTime(row.last_updated)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="grid gap-8 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Traffic Anomalies</h2>
                <p className="mt-3 text-sm text-slate-300">
                  Severe congestion signals where current travel time is materially above baseline.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Time</th>
                        <th className="pb-3 pr-6 font-medium">Resort</th>
                        <th className="pb-3 pr-6 font-medium">Origin</th>
                        <th className="pb-3 pr-6 font-medium">Ratio</th>
                        <th className="pb-3 pr-6 font-medium">Duration</th>
                        <th className="pb-3 font-medium">Canyon</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trafficAnomalies.map((row, index) => (
                        <tr key={`${row.origin_bucket}-${row.resort_name}-${row.sampled_at}-${index}`}>
                          <td className="py-2 pr-6">{formatDateTime(row.sampled_at)}</td>
                          <td className="py-2 pr-6">{row.resort_name}</td>
                          <td className="py-2 pr-6">{row.origin_bucket}</td>
                          <td className="py-2 pr-6">{formatRatio(row.congestion_ratio)}</td>
                          <td className="py-2 pr-6">{row.duration_minutes} min</td>
                          <td className="py-2">{row.canyon_status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
                <h2 className="text-2xl font-semibold">Traffic Build</h2>
                <p className="mt-3 text-sm text-slate-300">
                  Consistent congestion signals that can indicate crowd buildup.
                </p>
                <div className="mt-6 overflow-x-auto">
                  <table className="min-w-full text-left text-sm text-slate-300">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="pb-3 pr-6 font-medium">Resort</th>
                        <th className="pb-3 pr-6 font-medium">Origin</th>
                        <th className="pb-3 pr-6 font-medium">Avg ratio</th>
                        <th className="pb-3 pr-6 font-medium">Samples</th>
                        <th className="pb-3 pr-6 font-medium">First seen</th>
                        <th className="pb-3 font-medium">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trafficBuildRows.map((row, index) => (
                        <tr key={`${row.origin_bucket}-${row.resort_name}-${index}`}>
                          <td className="py-2 pr-6">{row.resort_name}</td>
                          <td className="py-2 pr-6">{row.origin_bucket}</td>
                          <td className="py-2 pr-6">{formatRatio(row.avg_ratio)}</td>
                          <td className="py-2 pr-6">{row.samples}</td>
                          <td className="py-2 pr-6">{formatDateTime(row.first_seen)}</td>
                          <td className="py-2">{formatDateTime(row.last_seen)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
