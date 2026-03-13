import { NextResponse } from "next/server";
import { resorts } from "../../../data/resorts";
import type { CanyonRoute } from "../../../lib/types";
import { getSupabaseServerClient } from "../../../lib/supabase";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type ManualSampleBody = {
  origin_lat?: number;
  origin_lon?: number;
  origin_bucket?: string;
  origin_timezone?: string;
  resort_name?: string;
  canyon_route?: CanyonRoute;
  canyon_status?: string;
  duration_minutes?: number;
  distance_miles?: number;
  congestion_ratio?: number | null;
};

export async function POST(req: Request) {
  try {
    const supabase = getSupabaseServerClient();
    const body = (await req.json()) as ManualSampleBody;
    const resort = resorts.find((entry) => entry.name === body.resort_name);

    if (!resort) {
      return NextResponse.json(
        { success: false, error: "Unknown resort" },
        { status: 400 }
      );
    }

    const valid =
      typeof body.origin_lat === "number" &&
      typeof body.origin_lon === "number" &&
      typeof body.origin_bucket === "string" &&
      body.origin_bucket.length > 0 &&
      typeof body.origin_timezone === "string" &&
      body.origin_timezone.length > 0 &&
      body.canyon_route === resort.canyonRoute &&
      typeof body.canyon_status === "string" &&
      typeof body.duration_minutes === "number" &&
      body.duration_minutes > 0 &&
      typeof body.distance_miles === "number" &&
      body.distance_miles > 0;

    if (!valid) {
      return NextResponse.json(
        { success: false, error: "Invalid manual sample payload" },
        { status: 400 }
      );
    }

    const { error } = await supabase.from("route_samples").insert({
      sample_source: "manual",
      origin_lat: body.origin_lat,
      origin_lon: body.origin_lon,
      origin_bucket: body.origin_bucket,
      origin_timezone: body.origin_timezone,
      resort_name: resort.name,
      canyon_route: resort.canyonRoute,
      canyon_status: body.canyon_status,
      duration_minutes: body.duration_minutes,
      distance_miles: body.distance_miles,
      congestion_ratio:
        typeof body.congestion_ratio === "number" ? body.congestion_ratio : null,
      curation_status: "manual",
      keep_reason: "live_user_sample",
    });

    if (error) {
      throw error;
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Manual sample insert failed:", err);
    return NextResponse.json(
      { success: false, error: "Failed to insert manual sample" },
      { status: 500 }
    );
  }
}
