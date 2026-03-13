

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { fetchAllBaselinesForOrigin } from "../../lib/baselineLookup";

type AuthUser = {
  id: string;
  email?: string;
};

type SavedOrigin = {
  id: string;
  origin_lat: number;
  origin_lon: number;
  origin_bucket: string;
  origin_timezone: string;
  is_active: boolean;
  created_at: string;
};

type BaselineRow = {
  resort_name: string;
  baseline_duration_minutes: number;
  sample_count: number;
};

export default function ProfilePage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [savedOrigins, setSavedOrigins] = useState<SavedOrigin[]>([]);
  const [baselinesByOrigin, setBaselinesByOrigin] = useState<
    Record<string, BaselineRow[]>
  >({});
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadProfileData() {
      try {
        const { data: authData, error: authError } =
          await supabase.auth.getUser();

        if (authError) {
          setMessage(authError.message);
          setLoading(false);
          return;
        }

        const authUser = authData.user;

        if (!authUser) {
          setMessage("You are not logged in.");
          setLoading(false);
          return;
        }

        setUser({
          id: authUser.id,
          email: authUser.email,
        });

        const { data: origins, error: originsError } = await supabase
          .from("saved_origins")
          .select(
            "id, origin_lat, origin_lon, origin_bucket, origin_timezone, is_active, created_at"
          )
          .eq("user_id", authUser.id)
          .order("created_at", { ascending: false });

        if (originsError) {
          setMessage(originsError.message);
          setLoading(false);
          return;
        }

        const originRows = (origins ?? []) as SavedOrigin[];
        setSavedOrigins(originRows);

        const baselineMap: Record<string, BaselineRow[]> = {};

        for (const origin of originRows) {
          try {
            const allBaselines = await fetchAllBaselinesForOrigin(
              supabase,
              origin.origin_bucket
            );

            baselineMap[origin.origin_bucket] = Object.entries(allBaselines).map(
              ([resortName, entry]) => ({
                resort_name: resortName,
                baseline_duration_minutes: entry.baseline,
                sample_count: entry.count,
              })
            );
          } catch (err) {
            console.error(
              `Failed to load baselines for ${origin.origin_bucket}:`,
              err
            );
            baselineMap[origin.origin_bucket] = [];
          }
        }

        setBaselinesByOrigin(baselineMap);
      } catch (err) {
        console.error("Loading profile failed:", err);
        setMessage("Failed to load profile data.");
      } finally {
        setLoading(false);
      }
    }

    loadProfileData();
  }, []);

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setMessage(error.message);
      return;
    }

    window.location.href = "/auth";

    setUser(null);
    setSavedOrigins([]);
    setBaselinesByOrigin({});
    setMessage("Signed out.");
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
        <header className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.25em] text-sky-300">
              poweee
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">
              Your profile and learned baselines
            </h1>
            <p className="mt-4 max-w-2xl text-base text-slate-300 sm:text-lg">
              Review your saved origins, active sampling location, and the
              baseline travel times the app has learned for nearby resorts.
            </p>
          </div>

          <Link
            href="/"
            className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
          >
            Back to home
          </Link>
        </header>

        {message && (
          <div className="mb-6 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-slate-200">
            {message}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-slate-300">
            Loading profile...
          </div>
        ) : !user ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-slate-300">
            <p>You are not logged in. Visit the auth page to sign in.</p>
            <Link
              href="/auth"
              className="mt-4 inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
            >
              Go to login / signup
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 className="text-2xl font-semibold">Account</h2>
                  <p className="mt-3 text-sm text-slate-300">
                    Logged in as: {user.email ?? "unknown email"}
                  </p>
                  <p className="mt-2 break-all text-sm text-slate-400">
                    User ID: {user.id}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
                >
                  Log out
                </button>
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <h2 className="text-2xl font-semibold">Saved origins</h2>
              <p className="mt-3 text-sm text-slate-300">
                These are the origin buckets associated with your account. The
                active origin is used for automatic overnight baseline sampling.
              </p>

              {savedOrigins.length === 0 ? (
                <p className="mt-6 text-sm text-slate-400">
                  No saved origins yet. Open the home page while logged in and
                  allow location access to create one.
                </p>
              ) : (
                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  {savedOrigins.map((origin) => (
                    <div
                      key={origin.id}
                      className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h3 className="text-lg font-semibold">
                            Origin near {origin.origin_lat.toFixed(3)}, {origin.origin_lon.toFixed(3)}
                          </h3>
                          <p className="mt-2 text-sm text-slate-300">
                            Exact: {origin.origin_lat.toFixed(6)}, {origin.origin_lon.toFixed(6)}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            Bucket: {origin.origin_bucket}
                          </p>
                          <p className="mt-2 text-sm text-slate-400">
                            Timezone: {origin.origin_timezone}
                          </p>
                        </div>

                        <span
                          className={`rounded-full px-3 py-1 text-xs font-medium ${
                            origin.is_active
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-slate-700/70 text-slate-300"
                          }`}
                        >
                          {origin.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>

                      <p className="mt-4 text-xs text-slate-500">
                        Saved: {new Date(origin.created_at).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-black/20">
              <h2 className="text-2xl font-semibold">Learned baselines</h2>
              <p className="mt-3 text-sm text-slate-300">
                These baseline travel times are learned from overnight open-road
                samples for each saved origin bucket.
              </p>

              {savedOrigins.length === 0 ? (
                <p className="mt-6 text-sm text-slate-400">
                  No saved origins available yet, so there are no learned baselines to show.
                </p>
              ) : (
                <div className="mt-6 space-y-6">
                  {savedOrigins.map((origin) => {
                    const rows = baselinesByOrigin[origin.origin_bucket] ?? [];

                    return (
                      <div
                        key={`${origin.id}-baselines`}
                        className="rounded-2xl border border-white/10 bg-slate-900/50 p-5"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <h3 className="text-lg font-semibold">
                              Origin near {origin.origin_lat.toFixed(3)}, {origin.origin_lon.toFixed(3)}
                            </h3>
                            <p className="mt-1 text-xs text-slate-500">
                              Bucket: {origin.origin_bucket}
                            </p>
                            <p className="mt-2 text-sm text-slate-400">
                              {origin.is_active
                                ? "Current active origin"
                                : "Saved origin"}
                            </p>
                          </div>

                          <span className="rounded-full bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
                            {rows.length} baseline rows
                          </span>
                        </div>

                        {rows.length === 0 ? (
                          <p className="mt-5 text-sm text-slate-400">
                            Learning baseline...
                          </p>
                        ) : (
                          <div className="mt-5 overflow-x-auto">
                            <table className="min-w-full text-left text-sm text-slate-300">
                              <thead className="text-slate-400">
                                <tr>
                                  <th className="pb-3 pr-6 font-medium">Resort</th>
                                  <th className="pb-3 pr-6 font-medium">Baseline</th>
                                  <th className="pb-3 font-medium">Samples</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row) => (
                                  <tr key={`${origin.origin_bucket}-${row.resort_name}`}>
                                    <td className="py-2 pr-6">{row.resort_name}</td>
                                    <td className="py-2 pr-6">
                                      {row.sample_count >= 10
                                        ? `${Math.round(row.baseline_duration_minutes)} min`
                                        : "Learning..."}
                                    </td>
                                    <td className="py-2">{row.sample_count}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

