import type { SupabaseClient } from "@supabase/supabase-js";

export type BaselineResult = {
  baseline: number;
  count: number;
} | null;

export async function fetchBaselineForOrigin(
  supabase: SupabaseClient,
  originBucket: string,
  resortName: string
): Promise<BaselineResult> {
  const { data, error } = await supabase
    .from("route_baseline_metrics")
    .select("baseline_duration_minutes, sample_count")
    .eq("origin_bucket", originBucket)
    .eq("resort_name", resortName)
    .maybeSingle();

  if (!error && data?.baseline_duration_minutes) {
    return {
      baseline: data.baseline_duration_minutes,
      count: data.sample_count,
    };
  }

  const { data: legacyData, error: legacyError } = await supabase
    .from("route_baselines")
    .select("baseline_minutes, sample_count")
    .eq("origin_bucket", originBucket)
    .eq("resort_name", resortName)
    .maybeSingle();

  if (!legacyError && legacyData?.baseline_minutes) {
    return {
      baseline: legacyData.baseline_minutes,
      count: legacyData.sample_count,
    };
  }

  return null;
}

export async function fetchAllBaselinesForOrigin(
  supabase: SupabaseClient,
  originBucket: string
): Promise<Record<string, { baseline: number; count: number }>> {
  const map: Record<string, { baseline: number; count: number }> = {};

  const { data, error } = await supabase
    .from("route_baseline_metrics")
    .select("resort_name, baseline_duration_minutes, sample_count")
    .eq("origin_bucket", originBucket);

  if (!error) {
    for (const row of data ?? []) {
      map[row.resort_name] = {
        baseline: row.baseline_duration_minutes,
        count: row.sample_count,
      };
    }
  }

  if (Object.keys(map).length === 0) {
    const { data: legacyData, error: legacyError } = await supabase
      .from("route_baselines")
      .select("resort_name, baseline_minutes, sample_count")
      .eq("origin_bucket", originBucket);

    if (!legacyError) {
      for (const row of legacyData ?? []) {
        map[row.resort_name] = {
          baseline: row.baseline_minutes,
          count: row.sample_count,
        };
      }
    }
  }

  return map;
}
