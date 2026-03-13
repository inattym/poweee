import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "../../../lib/supabase";
import { resorts } from "../../../data/resorts";
import { getCronSecretHeaderName, requireCronSecret } from "../../../lib/cronAuth";
import { fetchBaselineForOrigin } from "../../../lib/baselineLookup";

type SavedOriginRow = {
  origin_lat: number;
  origin_lon: number;
  origin_bucket: string;
  origin_timezone: string | null;
};

type CanyonStatusEntry =
  | string
  | {
      status?: string;
      reason?: string;
      reopen?: string;
    };

export const dynamic = "force-dynamic";
export const revalidate = 0;

function getHourInTimeZone(date: Date, timeZone: string): number | null {
  try {
    const hourString = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hour12: false,
    }).format(date);

    const hour = Number.parseInt(hourString, 10);
    return Number.isFinite(hour) ? hour : null;
  } catch (err) {
    console.error("Failed to read local hour for timezone:", err, { timeZone });
    return null;
  }
}

function isSamplingWindowHour(_hour: number): boolean {
  return true; // Sample 24/7 — baselines are still computed from overnight-only samples
}

export async function GET(req: Request) {
  const cronAuthError = requireCronSecret(req);

  if (cronAuthError) {
    return cronAuthError;
  }

  try {
    const triggerSource = "cron";
    const supabase = getSupabaseServerClient();

    const { data: origins, error: originError } = await supabase
      .from("saved_origins")
      .select("origin_lat, origin_lon, origin_bucket, origin_timezone")
      .eq("is_active", true);
    const typedOrigins = (origins ?? []) as SavedOriginRow[];

    if (originError) {
      throw originError;
    }

    const key = process.env.GOOGLE_MAPS_ROUTES_API_KEY;

    if (!key) {
      return NextResponse.json(
        { error: "Missing GOOGLE_MAPS_ROUTES_API_KEY" },
        { status: 500 }
      );
    }

    let insertedCount = 0;
    const baseUrl = process.env.BASE_URL || new URL(req.url).origin;
    const MAX_INSERTS_PER_RUN = 50;

    // Fetch current canyon status once for all resorts
    let canyonStatusMap: Record<string, CanyonStatusEntry> = {};

    try {
      const canyonRes = await fetch(`${baseUrl}/api/canyon-status`, {
        cache: "no-store",
      });
      if (canyonRes.ok) {
        const canyonData = await canyonRes.json();

        // Expecting keys like SR190, SR210
        canyonStatusMap = canyonData ?? {};
      }
    } catch (err) {
      console.error("Failed to fetch canyon status, defaulting to unknown", err);
    }

    function getCanyonStatusValue(routeKey: string): "open" | "closed" {
      const raw = canyonStatusMap[routeKey];

      if (typeof raw === "string") {
        return raw === "closed" ? "closed" : "open";
      }

      if (raw && typeof raw === "object" && "status" in raw) {
        const statusValue = (raw as { status?: string }).status;
        return statusValue === "closed" ? "closed" : "open";
      }

      return "open";
    }

    function isOriginInSamplingWindow(timezone: string): boolean {
      const hour = getHourInTimeZone(new Date(), timezone);
      return hour !== null && isSamplingWindowHour(hour);
    }

    for (const origin of typedOrigins) {
      const runStartedAt = new Date().toISOString();
      if (!origin.origin_timezone) {
        await supabase.from("sampler_runs").insert({
          run_started_at: runStartedAt,
          trigger_source: triggerSource,
          origin_bucket: origin.origin_bucket,
          rows_inserted: 0,
          result: "skipped",
          skip_reason: "missing_origin_timezone",
          details: "Saved origin is missing origin_timezone.",
        });
        continue;
      }

      let resortsChecked = 0;
      let rowsInsertedForOrigin = 0;
      let cooldownSkipped = 0;
      let errorCount = 0;
      const detailMessages: string[] = [];

      if (!isOriginInSamplingWindow(origin.origin_timezone)) {
        const details = (() => {
          const hour = getHourInTimeZone(new Date(), origin.origin_timezone);
          return `Local hour ${hour ?? "unknown"} in ${origin.origin_timezone}. Sampling window is 24/7.`;
        })();

        await supabase.from("sampler_runs").insert({
          run_started_at: runStartedAt,
          trigger_source: triggerSource,
          origin_bucket: origin.origin_bucket,
          rows_inserted: 0,
          result: "skipped",
          skip_reason: "outside_overnight_window",
          details,
        });
        continue;
      }
      for (const resort of resorts) {
        resortsChecked += 1;
        if (insertedCount >= MAX_INSERTS_PER_RUN) {
          break;
        }
        const cooldownCutoff = new Date(Date.now() - 20 * 60 * 1000).toISOString();

        const { data: recentSample, error: recentSampleError } = await supabase
          .from("route_samples")
          .select("id, sampled_at")
          .eq("origin_bucket", origin.origin_bucket)
          .eq("resort_name", resort.name)
          .eq("sample_source", "overnight_auto")
          .gte("sampled_at", cooldownCutoff)
          .order("sampled_at", { ascending: false })
          .limit(1);

        if (recentSampleError) {
          errorCount += 1;
          detailMessages.push(`Cooldown check failed for ${resort.name}`);
          console.error(
            `Failed to check cooldown for ${resort.name}:`,
            recentSampleError
          );
          continue;
        }

        if ((recentSample ?? []).length > 0) {
          cooldownSkipped += 1;
          detailMessages.push(`Cooldown active for ${resort.name}`);
          continue;
        }

        const routeRes = await fetch(
          "https://routes.googleapis.com/directions/v2:computeRoutes",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Goog-Api-Key": key,
              "X-Goog-FieldMask": "routes.duration,routes.distanceMeters",
            },
            body: JSON.stringify({
              origin: {
                location: {
                  latLng: {
                    latitude: origin.origin_lat,
                    longitude: origin.origin_lon,
                  },
                },
              },
              destination: {
                location: {
                  latLng: {
                    latitude: resort.lat,
                    longitude: resort.lon,
                  },
                },
              },
              travelMode: "DRIVE",
              routingPreference: "TRAFFIC_AWARE",
            }),
          }
        );

        if (!routeRes.ok) {
          errorCount += 1;
          detailMessages.push(`Route fetch failed for ${resort.name}: ${routeRes.status}`);
          console.error(
            `Route fetch failed for ${resort.name}: ${routeRes.status}`
          );
          continue;
        }

        const routeData = await routeRes.json();
        const route = routeData.routes?.[0];

        if (!route) {
          errorCount += 1;
          detailMessages.push(`No route returned for ${resort.name}`);
          console.error(`No route returned for ${resort.name}`);
          continue;
        }

        const durationSeconds = Number.parseInt(
          String(route.duration).replace("s", ""),
          10
        );

        const distanceMeters = Number(route.distanceMeters);

        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
          errorCount += 1;
          detailMessages.push(`Invalid duration for ${resort.name}`);
          console.error(`Invalid route duration for ${resort.name}:`, route.duration);
          continue;
        }

        if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
          errorCount += 1;
          detailMessages.push(`Invalid distance for ${resort.name}`);
          console.error(`Invalid route distance for ${resort.name}:`, route.distanceMeters);
          continue;
        }

        const distanceMiles = distanceMeters / 1609.34;

        // Fetch baseline duration for this origin + resort
        let congestionRatio: number | null = null;

        const baselineResult = await fetchBaselineForOrigin(
          supabase,
          origin.origin_bucket,
          resort.name
        );

        if (baselineResult !== null && baselineResult.baseline > 0) {
          const currentMinutes = Math.round(durationSeconds / 60);
          congestionRatio = currentMinutes / baselineResult.baseline;
        }

        const { error: insertError } = await supabase.from("route_samples").insert({
          sample_source: "overnight_auto",
          origin_lat: origin.origin_lat,
          origin_lon: origin.origin_lon,
          origin_bucket: origin.origin_bucket,
          origin_timezone: origin.origin_timezone,
          resort_name: resort.name,
          canyon_route: resort.canyonRoute,
          canyon_status: getCanyonStatusValue(resort.canyonRoute),
          duration_minutes: Math.round(durationSeconds / 60),
          distance_miles: distanceMiles,
          congestion_ratio: congestionRatio,
        });

        if (insertError) {
          errorCount += 1;
          detailMessages.push(`Insert failed for ${resort.name}`);
          console.error(
            `Failed to insert route sample for ${resort.name}:`,
            insertError,
            {
              canyonRoute: resort.canyonRoute,
              canyonStatusRaw: canyonStatusMap[resort.canyonRoute],
              canyonStatusValue: getCanyonStatusValue(resort.canyonRoute),
            }
          );
          continue;
        }

        insertedCount += 1;
        rowsInsertedForOrigin += 1;
        detailMessages.push(`Inserted ${resort.name}`);
      }
      const result =
        rowsInsertedForOrigin > 0
          ? "inserted"
          : errorCount > 0
            ? "error"
            : cooldownSkipped === resortsChecked
              ? "skipped"
              : "completed";

      const skipReason =
        rowsInsertedForOrigin > 0
          ? null
          : errorCount > 0
            ? "partial_or_full_failure"
            : cooldownSkipped === resortsChecked
              ? "cooldown_active"
              : null;

      const details = [
        `checked=${resortsChecked}`,
        `inserted=${rowsInsertedForOrigin}`,
        `cooldown_skipped=${cooldownSkipped}`,
        `errors=${errorCount}`,
        detailMessages.slice(0, 8).join("; "),
      ]
        .filter(Boolean)
        .join(" | ");

      await supabase.from("sampler_runs").insert({
        run_started_at: runStartedAt,
        trigger_source: triggerSource,
        origin_bucket: origin.origin_bucket,
        rows_inserted: rowsInsertedForOrigin,
        result,
        skip_reason: skipReason,
        details,
      });
      if (insertedCount >= MAX_INSERTS_PER_RUN) {
        break;
      }
    }

    const activeOriginCount = typedOrigins.filter(
      (origin) =>
        !!origin.origin_timezone &&
        isOriginInSamplingWindow(origin.origin_timezone)
    ).length;

    let curationTriggered = false;
    let curationTriggerError: string | null = null;

    if (insertedCount > 0) {
      try {
        const cronSecret = process.env.CRON_SECRET;
        const curationRes = await fetch(`${baseUrl}/api/curate-routes`, {
          cache: "no-store",
          headers: cronSecret
            ? {
                [getCronSecretHeaderName()]: cronSecret,
              }
            : undefined,
        });

        if (!curationRes.ok) {
          curationTriggerError = `curation trigger failed with status ${curationRes.status}`;
          console.error("Failed to trigger curation after sampling:", {
            status: curationRes.status,
            statusText: curationRes.statusText,
          });
        } else {
          curationTriggered = true;
        }
      } catch (err) {
        curationTriggerError =
          err instanceof Error ? err.message : "unknown curation trigger error";
        console.error("Failed to trigger curation after sampling:", err);
      }
    }

    return NextResponse.json({
      success: true,
      originCount: typedOrigins.length,
      activeOriginCount,
      insertedCount,
      curationTriggered,
      curationTriggerError,
    });
  } catch (error) {
    console.error("Automatic route sampling failed:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Automatic route sampling failed",
      },
      { status: 500 }
    );
  }
}
