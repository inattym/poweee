import { NextResponse } from "next/server";
import { getSupabaseServerKey, getSupabaseUrl } from "../../../lib/supabase";
import { requireCronSecret } from "../../../lib/cronAuth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type RouteSampleRow = {
  id: string;
  origin_bucket: string;
  origin_timezone: string | null;
  resort_name: string;
  duration_minutes: number;
  distance_miles: number;
  canyon_status: string;
  sampled_at: string;
  sample_source: string;
};

type BaselineGroup = {
  origin_bucket: string;
  resort_name: string;
  durations: number[];
};

type BaselineMetricRow = {
  origin_bucket: string;
  resort_name: string;
  baseline_duration_minutes: number;
  sample_count: number;
  last_updated: string;
};

type TrafficAnomalyRow = {
  origin_bucket: string;
  resort_name: string;
  duration_minutes: number;
  congestion_ratio: number;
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

async function backfillManualSampleLabels(
  supabaseUrl: string,
  supabaseAnonKey: string
): Promise<void> {
  const filters = ["curation_status=is.null", "curation_status=eq.pending"];

  for (const filter of filters) {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/route_samples?sample_source=eq.manual&${filter}`,
      {
        method: "PATCH",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          curation_status: "manual",
          keep_reason: "live_user_sample",
        }),
      }
    );

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Failed to backfill manual route samples: ${errorText}`);
    }
  }
}

async function backfillStaleOvernightSamples(
  supabaseUrl: string,
  supabaseAnonKey: string,
  recentCutoff: string
): Promise<void> {
  const filters = ["curation_status=is.null", "curation_status=eq.pending"];

  for (const filter of filters) {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/route_samples?sample_source=eq.overnight_auto&sampled_at=lt.${encodeURIComponent(recentCutoff)}&${filter}`,
      {
        method: "PATCH",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          curation_status: "stale",
          keep_reason: "outside_recent_window",
        }),
      }
    );

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Failed to backfill stale overnight samples: ${errorText}`);
    }
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  return sorted[mid];
}

function getSampleLocalHour(
  timestamp: string,
  timeZone: string | null
): number | null {
  try {
    const hourString = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "America/Denver",
      hour: "numeric",
      hour12: false,
    }).format(new Date(timestamp));

    const hour = Number.parseInt(hourString, 10);
    return Number.isFinite(hour) ? hour : null;
  } catch (err) {
    console.error("Failed to derive sample local hour:", err, {
      timestamp,
      timeZone,
    });
    return null;
  }
}

function isBaselineCandidateHour(hour: number | null): boolean {
  if (hour === null) return false;
  return hour >= 21 || hour < 5;
}

function isTrafficBuildHour(_hour: number | null): boolean {
  return _hour !== null; // Detect traffic builds 24/7
}

async function anomalyExists(
  supabaseUrl: string,
  supabaseAnonKey: string,
  anomaly: TrafficAnomalyRow
): Promise<boolean> {
  const query =
    `${supabaseUrl}/rest/v1/traffic_anomalies?select=origin_bucket` +
    `&origin_bucket=eq.${encodeURIComponent(anomaly.origin_bucket)}` +
    `&resort_name=eq.${encodeURIComponent(anomaly.resort_name)}` +
    `&sampled_at=eq.${encodeURIComponent(anomaly.sampled_at)}` +
    "&limit=1";

  const res = await fetch(query, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Failed to check traffic anomaly existence: ${errorText}`);
  }

  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0;
}

export async function GET(req: Request) {
  const cronAuthError = requireCronSecret(req);
  if (cronAuthError) {
    return cronAuthError;
  }

  const supabaseUrl = getSupabaseUrl();
  const supabaseAnonKey = getSupabaseServerKey();

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json(
      { success: false, error: "Missing Supabase env vars" },
      { status: 500 }
    );
  }

  try {
    const runStartedAt = new Date().toISOString();
    const recentCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    try {
      await backfillManualSampleLabels(supabaseUrl, supabaseAnonKey);
    } catch (err) {
      console.error("Manual sample label backfill failed:", err);
    }

    try {
      await backfillStaleOvernightSamples(
        supabaseUrl,
        supabaseAnonKey,
        recentCutoff
      );
    } catch (err) {
      console.error("Stale overnight sample backfill failed:", err);
    }

    const samplesRes = await fetch(
      `${supabaseUrl}/rest/v1/route_samples?select=id,origin_bucket,origin_timezone,resort_name,duration_minutes,distance_miles,canyon_status,sampled_at,sample_source&sample_source=eq.overnight_auto&sampled_at=gte.${encodeURIComponent(recentCutoff)}&order=sampled_at.desc`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        cache: "no-store",
      }
    );

    if (!samplesRes.ok) {
      const errorText = await samplesRes.text();
      return NextResponse.json(
        {
          success: false,
          error: "Failed to fetch route samples",
          details: errorText,
        },
        { status: 500 }
      );
    }

    const samples = (await samplesRes.json()) as RouteSampleRow[];

    const validSamples = samples.filter((row) => {
      return (
        row.canyon_status === "open" &&
        row.duration_minutes > 5 &&
        row.duration_minutes < 180 &&
        row.distance_miles > 0
      );
    });

    const baselineCandidateSamples = validSamples.filter((sample) =>
      isBaselineCandidateHour(
        getSampleLocalHour(sample.sampled_at, sample.origin_timezone)
      )
    );

    const grouped = new Map<string, BaselineGroup>();

    for (const row of baselineCandidateSamples) {
      const key = `${row.origin_bucket}__${row.resort_name}`;
      const existing = grouped.get(key);

      if (!existing) {
        grouped.set(key, {
          origin_bucket: row.origin_bucket,
          resort_name: row.resort_name,
          durations: [row.duration_minutes],
        });
        continue;
      }

      existing.durations.push(row.duration_minutes);
    }

    const baselineRows: BaselineMetricRow[] = Array.from(grouped.values())
      .map((group) => {
        const baseline = median(group.durations);
        if (baseline === null) return null;

        return {
          origin_bucket: group.origin_bucket,
          resort_name: group.resort_name,
          baseline_duration_minutes: Math.round(baseline),
          sample_count: group.durations.length,
          last_updated: new Date().toISOString(),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    for (const row of baselineRows) {
      const baselineWriteRes = await fetch(
        `${supabaseUrl}/rest/v1/route_baseline_metrics?on_conflict=origin_bucket,resort_name`,
        {
          method: "POST",
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates",
          },
          body: JSON.stringify(row),
        }
      );

      if (!baselineWriteRes.ok) {
        const errorText = await baselineWriteRes.text();
        throw new Error(`Failed to write baseline metric: ${errorText}`);
      }
    }

    // Build quick lookup for baseline by origin+resort
    const baselineMap = new Map<string, number>();
    for (const row of baselineRows) {
      const key = `${row.origin_bucket}__${row.resort_name}`;
      baselineMap.set(key, row.baseline_duration_minutes);
    }

    const anomalies: TrafficAnomalyRow[] = [];
    for (const sample of validSamples) {
      const key = `${sample.origin_bucket}__${sample.resort_name}`;
      const baseline = baselineMap.get(key);
      if (!baseline) continue;
      const ratio = sample.duration_minutes / baseline;
      // Flag anomaly if trip is 60% slower than baseline
      if (ratio > 1.6) {
        anomalies.push({
          origin_bucket: sample.origin_bucket,
          resort_name: sample.resort_name,
          duration_minutes: sample.duration_minutes,
          congestion_ratio: ratio,
          sampled_at: sample.sampled_at,
          canyon_status: sample.canyon_status,
        });
      }
    }

    for (const anomaly of anomalies) {
      const exists = await anomalyExists(supabaseUrl, supabaseAnonKey, anomaly);

      if (exists) {
        continue;
      }

      const anomalyWriteRes = await fetch(`${supabaseUrl}/rest/v1/traffic_anomalies`, {
        method: "POST",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(anomaly),
      });

      if (!anomalyWriteRes.ok) {
        const errorText = await anomalyWriteRes.text();
        throw new Error(`Failed to write traffic anomaly: ${errorText}`);
      }
    }

    // --- Traffic build detection (congestion signal) ---
    // Aggregate per origin+resort into the traffic_build table schema
    const trafficBuildAgg = new Map<string, { origin_bucket: string; resort_name: string; ratios: number[]; timestamps: string[] }>();
    const trafficBuildSamples = validSamples.filter((sample) =>
      isTrafficBuildHour(
        getSampleLocalHour(sample.sampled_at, sample.origin_timezone)
      )
    );

    for (const sample of trafficBuildSamples) {
      const key = `${sample.origin_bucket}__${sample.resort_name}`;
      const baseline = baselineMap.get(key);
      if (!baseline) continue;

      const ratio = sample.duration_minutes / baseline;

      // Traffic buildup threshold (25% slower than baseline)
      if (ratio > 1.25) {
        const existing = trafficBuildAgg.get(key);
        if (!existing) {
          trafficBuildAgg.set(key, {
            origin_bucket: sample.origin_bucket,
            resort_name: sample.resort_name,
            ratios: [ratio],
            timestamps: [sample.sampled_at],
          });
        } else {
          existing.ratios.push(ratio);
          existing.timestamps.push(sample.sampled_at);
        }
      }
    }

    const trafficBuild: TrafficBuildRow[] = Array.from(trafficBuildAgg.values()).map((group) => {
      const avgRatio = group.ratios.reduce((a, b) => a + b, 0) / group.ratios.length;
      const sorted = [...group.timestamps].sort();
      return {
        origin_bucket: group.origin_bucket,
        resort_name: group.resort_name,
        avg_ratio: Math.round(avgRatio * 100) / 100,
        samples: group.ratios.length,
        first_seen: sorted[0],
        last_seen: sorted[sorted.length - 1],
      };
    });

    for (const signal of trafficBuild) {
      const trafficBuildWriteRes = await fetch(
        `${supabaseUrl}/rest/v1/traffic_build?on_conflict=origin_bucket,resort_name`,
        {
          method: "POST",
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates",
          },
          body: JSON.stringify(signal),
        }
      );

      if (!trafficBuildWriteRes.ok) {
        const errorText = await trafficBuildWriteRes.text();
        throw new Error(`Failed to write traffic build signal: ${errorText}`);
      }
    }

    // --- Mark curated samples in route_samples ---
    const baselineCandidateIds = new Set(
      baselineCandidateSamples.map((sample) => sample.id)
    );
    const trafficBuildSampleIds = new Set(
      trafficBuildSamples.map((sample) => sample.id)
    );

    for (const sample of validSamples) {
      const keepReason = baselineCandidateIds.has(sample.id)
        ? "baseline_candidate"
        : trafficBuildSampleIds.has(sample.id)
          ? "traffic_build_candidate"
          : "valid_sample";

      const patchRes = await fetch(`${supabaseUrl}/rest/v1/route_samples?id=eq.${sample.id}`, {
        method: "PATCH",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          curation_status: "kept",
          keep_reason: keepReason,
        }),
      });

      if (!patchRes.ok) {
        const errorText = await patchRes.text();
        throw new Error(`Failed to patch curated route sample: ${errorText}`);
      }
    }

    const curationBuckets = new Set(
      samples.map((sample) => sample.origin_bucket).filter(Boolean)
    );
    const runFinishedAt = new Date().toISOString();

    for (const originBucket of curationBuckets) {
      const overnightSamplesForOrigin = samples.filter(
        (sample) => sample.origin_bucket === originBucket
      ).length;
      const validSamplesForOrigin = validSamples.filter(
        (sample) => sample.origin_bucket === originBucket
      ).length;
      const baselinesWrittenForOrigin = baselineRows.filter(
        (row) => row.origin_bucket === originBucket
      ).length;
      const anomaliesForOrigin = anomalies.filter(
        (row) => row.origin_bucket === originBucket
      ).length;
      const trafficBuildSignalsForOrigin = trafficBuild.filter(
        (row) => row.origin_bucket === originBucket
      ).length;

      const curationRunRes = await fetch(
        `${supabaseUrl}/rest/v1/curation_runs?on_conflict=origin_bucket,run_date`,
        {
          method: "POST",
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates",
          },
          body: JSON.stringify({
            origin_bucket: originBucket,
            run_date: runStartedAt.slice(0, 10),
            run_started_at: runStartedAt,
            run_finished_at: runFinishedAt,
            overnight_samples: overnightSamplesForOrigin,
            valid_samples: validSamplesForOrigin,
            baselines_written: baselinesWrittenForOrigin,
            anomalies_detected: anomaliesForOrigin,
            early_traffic_signals: trafficBuildSignalsForOrigin,
          }),
        }
      );

      if (!curationRunRes.ok) {
        const errorText = await curationRunRes.text();
        throw new Error(`Failed to write curation run summary: ${errorText}`);
      }
    }

    return NextResponse.json({
      success: true,
      overnightSamples: samples.length,
      validSamples: validSamples.length,
      baselinesWritten: baselineRows.length,
      anomaliesDetected: anomalies.length,
      trafficBuildSignals: trafficBuild.length,
      baselines: baselineRows,
      trafficBuild,
    });
  } catch (err) {
    console.error("curate-routes failed", err);
    return NextResponse.json(
      { success: false, error: "Failed to curate routes" },
      { status: 500 }
    );
  }
}
