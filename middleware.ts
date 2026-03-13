import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * Route-level auth gate.
 *
 * - Unauthenticated visitors are redirected to /auth
 * - Authenticated users whose email is NOT in ALLOWED_EMAILS are blocked
 * - Internal API routes (called server-to-server) are excluded via matcher
 * - Cron routes are excluded via matcher (protected by x-cron-secret)
 */

function getAllowedEmails(): Set<string> {
  const raw = process.env.ALLOWED_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Let the auth pages through (login + OAuth callback)
  if (pathname.startsWith("/auth")) {
    return NextResponse.next();
  }

  // Skip internal API routes — called server-to-server (no cookies)
  // and cron routes (protected by x-cron-secret, not browser auth)
  const PUBLIC_API_ROUTES = [
    "/api/canyon-status",
    "/api/weather-stations",
    "/api/snow",
    "/api/powder-signal",
    "/api/manual-samples",
    "/api/sample-routes",
    "/api/curate-routes",
  ];

  if (PUBLIC_API_ROUTES.some((route) => pathname.startsWith(route))) {
    return NextResponse.next();
  }

  // Create a Supabase client that reads session from cookies
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    }
  );

  // Refresh the session (important — keeps tokens alive)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // No session → redirect to login
  if (!user) {
    const isApiRoute = pathname.startsWith("/api/");

    if (isApiRoute) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/auth";
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Session exists — check email whitelist
  const allowed = getAllowedEmails();

  // If ALLOWED_EMAILS is empty, allow all authenticated users
  if (allowed.size > 0) {
    const userEmail = (user.email ?? "").toLowerCase();

    if (!allowed.has(userEmail)) {
      const isApiRoute = pathname.startsWith("/api/");

      if (isApiRoute) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const blockedUrl = request.nextUrl.clone();
      blockedUrl.pathname = "/auth";
      blockedUrl.searchParams.set("error", "not_allowed");
      return NextResponse.redirect(blockedUrl);
    }
  }

  return response;
}

/**
 * Only run middleware on pages and protected API routes.
 *
 * EXCLUDED (never hit middleware):
 * - /_next, /favicon.ico, static assets
 * - /api/canyon-status, /api/weather-stations, /api/snow,
 *   /api/powder-signal, /api/manual-samples — internal server-to-server
 * - /api/sample-routes, /api/curate-routes — cron (protected by CRON_SECRET)
 */
export const config = {
  matcher: [
    /*
     * Match all paths EXCEPT:
     * - _next/static, _next/image (Next.js internals)
     * - favicon.ico, images, fonts
     * - Internal/cron API routes
     */
    "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
    // But we need to EXCLUDE internal APIs, so we use the middleware logic above
    // to let /auth through and the matcher to skip static files.
  ],
};
