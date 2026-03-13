"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "../../lib/supabaseClient";

type AuthUser = {
  id: string;
  email?: string;
};

function AuthPageInner() {
  const [message, setMessage] = useState("");
  const [user, setUser] = useState<AuthUser | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    // Show error messages from redirects
    const error = searchParams.get("error");
    if (error === "not_allowed") {
      setMessage("Your Google account is not on the approved list. Contact the admin to request access.");
    } else if (error === "oauth_failed") {
      setMessage("Google sign-in failed. Please try again.");
    } else if (error === "missing_code") {
      setMessage("OAuth callback error. Please try again.");
    }
  }, [searchParams]);

  useEffect(() => {
    async function loadUser() {
      const { data, error } = await supabase.auth.getUser();

      if (error || !data.user) {
        return;
      }

      setUser({
        id: data.user.id,
        email: data.user.email,
      });

      // If user is authenticated, redirect to home (unless blocked by whitelist)
      const errorParam = searchParams.get("error");
      if (!errorParam) {
        const redirect = searchParams.get("redirect") ?? "/";
        router.push(redirect);
      }
    }

    loadUser();
  }, [router, searchParams]);

  async function handleGoogleSignIn() {
    setMessage("");

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });

    if (error) {
      setMessage(error.message);
    }
  }

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setMessage(error.message);
      return;
    }

    setUser(null);
    setMessage("Signed out.");
  }

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
        <h1 className="text-3xl font-bold">POWEEE</h1>
        <p className="mt-3 text-slate-300">
          Sign in with your Google account to access real-time canyon traffic intelligence.
        </p>

        <div className="mt-8 space-y-4">
          {!user && (
            <button
              onClick={handleGoogleSignIn}
              className="flex w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 font-medium text-slate-900 transition hover:bg-slate-100"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
              Sign in with Google
            </button>
          )}

          {user && (
            <>
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm text-slate-200">
                <p>Signed in as: {user.email ?? "unknown email"}</p>
                <p className="mt-2 break-all text-xs text-slate-400">
                  User ID: {user.id}
                </p>
              </div>

              <button
                onClick={handleSignOut}
                className="rounded-xl bg-white/10 px-4 py-3 font-medium text-white transition hover:bg-white/20"
              >
                Sign out
              </button>
            </>
          )}

          {message && (
            <p
              className={`rounded-xl p-3 text-sm ${
                message.includes("not on the approved list")
                  ? "border border-red-500/20 bg-red-500/10 text-red-300"
                  : "text-slate-300"
              }`}
            >
              {message}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-slate-950 text-white">
          <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
            <h1 className="text-3xl font-bold">POWEEE</h1>
            <p className="mt-3 text-slate-300">Loading...</p>
          </div>
        </main>
      }
    >
      <AuthPageInner />
    </Suspense>
  );
}
