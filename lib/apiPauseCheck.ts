import { getSupabaseServerClient } from "./supabase";

/**
 * Returns true if the Google Maps API is currently paused via admin kill switch.
 *
 * Fails CLOSED: if the flag can't be read (missing table, RLS denial because the
 * server is using the anon key instead of the service-role key, network error,
 * etc.) we treat the API as paused and block the call. For a billing kill switch,
 * an unreadable flag must never silently re-enable paid Google calls.
 */
export async function isGoogleMapsPaused(): Promise<boolean> {
  try {
    const supabase = getSupabaseServerClient();

    const { data, error } = await supabase
      .from("system_settings")
      .select("value")
      .eq("key", "google_maps_paused")
      .limit(1)
      .single();

    if (error) {
      console.error(
        "isGoogleMapsPaused: could not read google_maps_paused flag — failing closed (treating as paused).",
        error.message
      );
      return true;
    }

    if (!data) {
      console.error(
        "isGoogleMapsPaused: google_maps_paused flag not found — failing closed (treating as paused)."
      );
      return true;
    }

    return data.value === "true";
  } catch (err) {
    console.error(
      "isGoogleMapsPaused: unexpected error reading kill switch — failing closed (treating as paused).",
      err
    );
    return true;
  }
}
