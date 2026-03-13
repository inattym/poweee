import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "../../../lib/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Passcode-based admin auth.
 * The caller sends the passcode via `x-admin-passcode` header.
 * We compare it to the ADMIN_PASSCODE env var.
 */
function requirePasscode(req: Request): NextResponse | null {
  const expected = process.env.ADMIN_PASSCODE ?? "";

  if (!expected) {
    return NextResponse.json(
      { success: false, error: "ADMIN_PASSCODE not configured on server" },
      { status: 500 }
    );
  }

  const provided = req.headers.get("x-admin-passcode") ?? "";

  if (!provided) {
    return NextResponse.json(
      { success: false, error: "Missing passcode" },
      { status: 401 }
    );
  }

  if (provided !== expected) {
    return NextResponse.json(
      { success: false, error: "Invalid passcode" },
      { status: 403 }
    );
  }

  return null; // passcode OK
}

export async function GET(req: Request) {
  const rejection = requirePasscode(req);

  if (rejection) {
    return rejection;
  }

  // Passcode verified — use the service-role client for data queries
  // so RLS doesn't block admin reads.
  const supabaseData = getSupabaseServerClient();

  try {
    const [
      curationRunsRes,
      baselineRes,
      originsRes,
      allSamplesRes,
      sampleActivityRes,
      anomalyRes,
      earlyBuildRes,
      samplerRunsRes,
    ] = await Promise.all([
      supabaseData
        .from("curation_runs")
        .select(
          "origin_bucket, run_date, run_started_at, run_finished_at, overnight_samples, valid_samples, baselines_written, anomalies_detected, early_traffic_signals"
        )
        .order("run_started_at", { ascending: false, nullsFirst: false })
        .limit(20),

      supabaseData
        .from("route_baseline_metrics")
        .select(
          "origin_bucket, resort_name, baseline_duration_minutes, sample_count, last_updated"
        )
        .order("last_updated", { ascending: false }),

      supabaseData
        .from("saved_origins")
        .select(
          "user_id, origin_bucket, origin_lat, origin_lon, origin_timezone, is_active, created_at"
        )
        .order("created_at", { ascending: false }),

      supabaseData
        .from("route_samples")
        .select(
          "origin_bucket, resort_name, sample_source, sampled_at, duration_minutes, congestion_ratio, canyon_status, curation_status, keep_reason"
        )
        .order("sampled_at", { ascending: false })
        .limit(1000),

      supabaseData
        .from("route_samples")
        .select(
          "origin_bucket, resort_name, sample_source, sampled_at, duration_minutes, congestion_ratio, canyon_status"
        )
        .order("sampled_at", { ascending: false })
        .limit(100),

      supabaseData
        .from("traffic_anomalies")
        .select(
          "origin_bucket, resort_name, duration_minutes, congestion_ratio, sampled_at, canyon_status"
        )
        .order("sampled_at", { ascending: false })
        .limit(50),

      supabaseData
        .from("traffic_build")
        .select(
          "origin_bucket, resort_name, avg_ratio, samples, first_seen, last_seen"
        )
        .order("last_seen", { ascending: false }),

      supabaseData
        .from("sampler_runs")
        .select(
          "id, run_started_at, trigger_source, origin_bucket, rows_inserted, result, skip_reason, details"
        )
        .order("run_started_at", { ascending: false })
        .limit(50),
    ]);

    const sectionErrors = [
      curationRunsRes.error
        ? `curation_runs: ${curationRunsRes.error.message}`
        : null,
      baselineRes.error
        ? `route_baseline_metrics: ${baselineRes.error.message}`
        : null,
      originsRes.error ? `saved_origins: ${originsRes.error.message}` : null,
      allSamplesRes.error
        ? `route_samples(all): ${allSamplesRes.error.message}`
        : null,
      sampleActivityRes.error
        ? `route_samples(activity): ${sampleActivityRes.error.message}`
        : null,
      anomalyRes.error
        ? `traffic_anomalies: ${anomalyRes.error.message}`
        : null,
      earlyBuildRes.error
        ? `traffic_build: ${earlyBuildRes.error.message}`
        : null,
      samplerRunsRes.error ? `sampler_runs: ${samplerRunsRes.error.message}` : null,
    ].filter(Boolean) as string[];

    return NextResponse.json({
      success: true,
      curationRuns: curationRunsRes.data ?? [],
      baselineMetrics: baselineRes.data ?? [],
      savedOrigins: originsRes.data ?? [],
      allRouteSamples: allSamplesRes.data ?? [],
      sampleActivity: sampleActivityRes.data ?? [],
      trafficAnomalies: anomalyRes.data ?? [],
      trafficBuildRows: earlyBuildRes.data ?? [],
      samplerRuns: samplerRunsRes.data ?? [],
      sectionErrors,
    });
  } catch (err) {
    console.error("Admin API load failed:", err);
    return NextResponse.json(
      { success: false, error: "Failed to load admin data" },
      { status: 500 }
    );
  }
}
