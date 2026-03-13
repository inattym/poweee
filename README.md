# poweee

poweee is a Next.js app for answering two questions before a Utah ski day:

1. Which Cottonwood resort is the best drive right now?
2. Is this shaping up to be a real powder morning?

The app combines live Google route times, UDOT canyon status and weather-station data, learned per-origin drive baselines in Supabase, and a powder-signal model that blends snowfall with crowd behavior.

## Product Purpose

poweee is built around the four central Cottonwood resorts:

- Alta
- Snowbird
- Brighton
- Solitude

The product surface is organized around three user-facing views:

- `app/page.tsx`: home page with geolocation-based resort ranking, live ETAs, Chaos Index, road recommendation, powder signal, and smart auto-refresh (polls free signals every 5 minutes, triggers full route refresh only on meaningful signal changes)
- `app/profile/page.tsx`: saved origins and learned baseline inspection
- `app/admin/page.tsx`: backend monitor for sampler runs, curation, anomalies, baseline health, and signal state

The backend visibility route is:

- `app/api/admin/route.ts`

## Stack

- Next.js App Router
- React + TypeScript
- Supabase
- Google Routes API
- UDOT Traffic APIs
- Open-Meteo snowfall data
- Deployed on Google Cloud Run with Cloud Scheduler

## Required Environment Variables

Create `.env.local` with:

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
GOOGLE_MAPS_ROUTES_API_KEY=
UDOT_API_KEY=
SUPABASE_SERVICE_ROLE_KEY=
ADMIN_PASSCODE=
ALLOWED_EMAILS=
CRON_SECRET=
BASE_URL=http://localhost:3000
```

- `ADMIN_PASSCODE` is the passcode required to access the admin dashboard. Can be changed anytime by updating the env var.
- `ALLOWED_EMAILS` is a comma-separated list of Google account emails permitted to access the site (enforced by middleware). If empty or unset, all authenticated Google users are allowed through.
- `BASE_URL` is used by server routes when they call other internal API routes.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Core System Flow

The end-to-end system works like this:

1. The home page requests the user's location and fetches live Google route ETAs for each resort.
2. The home page also fetches current canyon status and powder signals.
3. Live browser usage writes `manual` route observations into `route_samples`.
4. The overnight sampler writes `overnight_auto` route observations for active saved origins.
5. The curation job processes recent overnight samples into learned baselines and traffic-derived signals.
6. The powder-signal route combines snow evidence with traffic-derived signals to compute the probability shown in the UI.

## Core Data Sources

### Live route ETA

- Source: Google Routes API
- Route: `app/api/routes/route.ts`

### Canyon open or closed state

- Source: UDOT road conditions, UDOT events, UDOT alerts
- Route: `app/api/canyon-status/route.ts`

### Snow evidence

- Primary source: Open-Meteo snowfall totals
- Fallback source: UDOT weather-station heuristics
- Routes:
  - `app/api/snow/route.ts`
  - `app/api/weather-stations/route.ts`
  - `app/api/powder-signal/route.ts`

### Raw route observations

- Browser-driven rows: `manual`
- Overnight automation rows: `overnight_auto`
- Table: `route_samples`

### Curated outputs

- `route_baseline_metrics`
- `traffic_anomalies`
- `traffic_build`
- `curation_runs`
- `sampler_runs`

## Expected Supabase Tables

- `saved_origins`
- `route_samples`
- `route_baseline_metrics`
- `traffic_anomalies`
- `traffic_build`
- `curation_runs`
- `sampler_runs`
- `admin_users`

### Views

- `route_baselines` — compatibility view that aliases `baseline_duration_minutes` from `route_baseline_metrics` as `baseline_minutes`

## API Caching

UDOT API responses are cached in-memory to stay within rate limits:

- `app/api/canyon-status/route.ts`: 3-minute TTL (via `lib/udotCache.ts`)
- `app/api/weather-stations/route.ts`: 5-minute TTL (via `lib/udotCache.ts`)

## Cooldowns

### Manual sample cooldown

Browser manual samples have a 10-minute cooldown per `(origin_bucket, resort_name)` pair, stored in `localStorage`. Prevents duplicate manual observations when the home page is refreshed frequently.

Code: `app/page.tsx` — `shouldLogManualSample()`

### Overnight sampler cooldown

The overnight sampler skips a resort if an `overnight_auto` sample already exists for the same `(origin_bucket, resort_name)` within the last 20 minutes.

Code: `app/api/sample-routes/route.ts`

## Automation Windows

There are three distinct time windows in the code. They are related, but they are not the same thing.

### 1. Full sampling window (24/7)

- Local time window: always active
- Code: `app/api/sample-routes/route.ts`
- Logic: `isSamplingWindowHour()` always returns `true`

The sampler collects `overnight_auto` samples around the clock. This enables traffic build and anomaly detection at any time of day (e.g., noon parking waves, afternoon buildups).

### 2. Baseline-learning window (21:00-04:59)

- Local time window: `21:00-04:59`
- Code: `app/api/curate-routes/route.ts`
- Logic: `hour >= 21 || hour < 5`

Only samples from this window are used to compute baselines. These are the low-traffic overnight hours that represent free-flow driving conditions.

### 3. Traffic-build detection window (24/7)

- Local time window: always active
- Code: `app/api/curate-routes/route.ts`
- Logic: `isTrafficBuildHour()` always returns `true`

All samples are compared against the overnight baseline to detect congestion buildup. This runs 24/7, not just during early morning hours.

### Practical interpretation

- Samples are collected 24/7.
- Only `9:00 PM-4:59 AM` samples are used to learn the baseline.
- All other samples are compared against that baseline to detect traffic buildup and anomalies at any time of day.

## Automation and Scheduling Behavior

The current automation behavior is:

- The sampler is hit approximately every 30 minutes by Cloud Scheduler.
- The sampling window is 24/7 — samples are collected at all hours.
- Each successful sampler run inserts 4 `overnight_auto` rows, one per resort, then immediately calls `/api/curate-routes`.
- The sampler has a 20-minute cooldown per `(origin_bucket, resort_name)`. If a recent sample exists, the resort is skipped.


## Baseline Learning

Baseline learning is driven only from curated overnight automation data.

### Baseline candidate rules

Baseline candidates are valid `overnight_auto` rows from the rolling last 24 hours that fall in the baseline-learning window:

- local hour must be `21:00-04:59`
- `canyon_status === "open"`
- `duration_minutes > 5`
- `duration_minutes < 180`
- `distance_miles > 0`

### Baseline formula

For each `(origin_bucket, resort_name)` pair:

- collect all valid baseline candidate durations
- sort durations
- baseline = median of those durations (for even-length arrays, the average of the two middle values)

Code path:

- baseline-hour filter: `app/api/curate-routes/route.ts`
- median calculation: `app/api/curate-routes/route.ts`
- write target: `route_baseline_metrics`

## Signal Math

### Congestion ratio

```text
congestion_ratio = current_minutes / baseline_minutes
```

This is the simplest traffic normalization layer and is reused by the anomaly and early-build logic.

### Traffic anomaly threshold

A traffic anomaly is flagged when:

```text
congestion_ratio > 1.6
```

Interpretation:

- current trip is more than 60% slower than baseline

Output table:

- `traffic_anomalies`

### Traffic build threshold

A traffic build signal is created when:

```text
congestion_ratio > 1.25
```

Detection runs 24/7 — catches morning rush, noon parking waves, and afternoon buildups.

Interpretation:

- current trip is more than 25% slower than the overnight baseline

Output table:

- `traffic_build`

### Chaos Index

Code:

- `lib/chaosIndex.ts`

Formula:

```text
T  = currentTravelMinutes
T0 = baselineFreeFlowMinutes
R  = clamp(restrictionSeverity, 0, 1)

ratio         = T / T0
delayFraction = ratio - 1
X             = clamp(delayFraction / 1.5, 0, 1)

Chaos Index = round(100 * min(1, 0.7 * X + 0.3 * R))
```

Hard closure override:

- if `restrictionSeverity >= 1`, returns `100` immediately without running the formula
- returns `null` if `currentTravelMinutes` is null or `baselineFreeFlowMinutes` is missing/invalid/zero

Meaning:

- `X` is the normalized travel-time penalty
- it saturates at a 150% delay above baseline
- `R` is the road-restriction component
- travel delay contributes 70% of the score
- restriction severity contributes 30% of the score

UI labels in `app/page.tsx`:

- `<= 5`: low
- `<= 20`: moderate
- `<= 50`: heavy
- `> 50`: severe
- `100`: closed

### Restriction severity

Code:

- `app/api/routes/route.ts` — `getRestrictionSeverity()`

The function concatenates the canyon status and reason strings (lowercased) and checks in priority order (first match wins):

| Match string    | Severity |
| --------------- | -------- |
| `"closed"`      | `1.0`    |
| `"avalanche"`   | `0.6`    |
| `"traction"`    | `0.25`   |
| `"restriction"` | `0.25`   |
| (none)          | `0`      |

### Powder probability

Code:

- `lib/powderProbability.ts`

Formula:

```text
s12 = snowfallLast12hCm
s3  = snowfallLast3hCm

S12 = min(1, s12 / 12)
S3  = min(1, s3 / 6)
S   = 0.6 * S12 + 0.4 * S3

A = hasTrafficAnomaly ? 1 : 0
B = hasTrafficBuild ? 1 : 0
E = 0.5 * A + 0.5 * B

probability = round(100 * min(1, 0.65 * S + 0.35 * E))
```

Meaning:

- 12-hour snowfall contributes more weight than 3-hour snowfall
- anomaly and traffic build contribute equally within the traffic evidence block
- snow evidence contributes 65% of the total probability
- traffic evidence contributes 35% of the total probability

Special cases:

- returns `null` if either `snowfallLast12hCm` or `snowfallLast3hCm` is null
- returns `0` if `snowfallLast12hCm < 2` and there is no traffic anomaly and no traffic build

### Powder tiers

Code:

- `app/api/powder-signal/route.ts`

Thresholds:

- `low`: < 25
- `watch`: 25-49
- `rising`: 50-74
- `strong`: >= 75

Important implication:

- snow alone tops out at `65`
- traffic alone tops out at `35`
- therefore a `strong` powder signal is impossible without substantial snow plus at least one traffic signal

### Powder reason strings

The reasons shown in the UI appear when these conditions are met:

- `"meaningful 12h snowfall"` — 12h snowfall >= 8cm
- `"recent snowfall still active"` — 3h snowfall >= 3cm
- `"severe congestion anomaly detected"` — traffic anomaly is present
- `"traffic build detected"` — traffic build is present

## Current Known Findings

### [P1] Powder traffic signals are global per resort, not per origin

`traffic_build` and `traffic_anomalies` are written per `(origin_bucket, resort_name)` in `app/api/curate-routes/route.ts`, but `/api/powder-signal` collapses them into `Set<string>` keyed only by `resort_name`.

Impact:

- with multiple active origins, one user's traffic build can boost everyone's powder probability for that resort

### [P2] `curation_runs` is a daily snapshot, not a true run log

The curation route upserts `curation_runs` by `(origin_bucket, run_date)`, and there is a unique index enforcing that combination.

Impact:

- each new curation overwrites the prior row for that origin and day
- you can see the latest daily state
- you cannot reconstruct the intraday curation timeline from `curation_runs` alone

### [P2] Partial road-restriction severity is mostly unreachable

`app/api/routes/route.ts` defines fractional severity values for `"avalanche"` (0.6) and `"traction"`/`"restriction"` (0.25), but `app/api/canyon-status/route.ts` only populates the reason field when the canyon is already classified as closed.

Impact:

- when canyon is open, the combined status+reason string is just `"open"` with no reason text, giving severity `0`
- when canyon is closed, the combined string contains `"closed"` which matches first and returns severity `1`
- the fractional values (`0.6`, `0.25`) are effectively unreachable under the current canyon-status API behavior
- in practice `restrictionSeverity` behaves as a binary flag: `0` (open) or `1` (closed)

### [P2] Sampler observability is weak, and duplicate triggers are hard to diagnose

Every sampler run is logged with `trigger_source = "cron"` (hardcoded), and the cooldown check plus insert path is not atomic.

Impact:

- duplicate external triggers are difficult to attribute
- duplicate near-simultaneous runs can appear around the same half-hour
- the current live `sampler_runs` history already shows that pattern

## Deployment and Scheduling Notes

The app is deployed on **Google Cloud Run** (project: `poweee`, service: `poweee`, region: `us-west2`). DNS is managed by **Cloudflare** (CNAME to Cloud Run). Scheduling is handled by **Google Cloud Scheduler** hitting the sampler endpoint approximately every 30 minutes.

Build and deploy workflow:

```bash
gcloud builds submit --tag us-west2-docker.pkg.dev/poweee/poweee/poweee:TAG --project=poweee
gcloud run deploy poweee --image us-west2-docker.pkg.dev/poweee/poweee/poweee:TAG --region us-west2 --project=poweee
```

Use `--update-env-vars` to add or change env vars without replacing existing ones:

```bash
gcloud run services update poweee --region us-west2 --project=poweee --update-env-vars "KEY=value"
```

For env vars with commas (e.g., multiple emails), use the `^::^` delimiter override:

```bash
gcloud run services update poweee \
  --region us-west2 --project=poweee \
  --set-env-vars "^::^ALLOWED_EMAILS=user1@gmail.com,user2@gmail.com"
```

Check current env vars:

```bash
gcloud run services describe poweee --region us-west2 --project=poweee \
  --format="yaml(spec.template.spec.containers[0].env)"
```

## Smart Auto-Refresh

The home page uses a signal-driven auto-refresh mechanism to keep data current without unnecessary API costs:

- Every 5 minutes, the page silently polls `/api/powder-signal` and `/api/canyon-status` (free — Supabase + Open-Meteo + cached UDOT)
- It builds a fingerprint from: powder level, traffic build, traffic anomaly, snowfall amounts, and canyon open/closed status
- If any of those signals change, a full route refresh is triggered (Google Maps API call)
- If nothing changed, no expensive API calls are made
- Minor ETA fluctuations (1-3 min) do not trigger refreshes since routes are only re-fetched on signal changes
- A subtle "Auto-refreshed at X:XX" timestamp appears when a refresh occurs

Code: `app/page.tsx` — `pollSignals()` and `buildSignalFingerprint()`

## Notes on Security and Access

### Google OAuth gate

All page routes and non-public API routes are protected by Next.js middleware (`middleware.ts`). The middleware:

- requires a valid Supabase session via Google OAuth
- checks the user's email against the `ALLOWED_EMAILS` env var (comma-separated whitelist)
- redirects unauthenticated users to `/auth`
- redirects unauthorized emails to `/auth?error=not_allowed`
- if `ALLOWED_EMAILS` is empty or unset, all authenticated users are allowed through

Public API routes that bypass auth (used by cron jobs and internal calls):

- `/api/canyon-status`
- `/api/weather-stations`
- `/api/snow`
- `/api/powder-signal`
- `/api/manual-samples`
- `/api/sample-routes`
- `/api/curate-routes`

### Admin passcode

The admin dashboard (`/admin`) has an additional passcode gate on top of the Google OAuth requirement:

- the admin page prompts for a passcode before showing the dashboard
- the passcode is sent as an `x-admin-passcode` header to `/api/admin`
- the API compares it against the `ADMIN_PASSCODE` env var
- verified passcodes are cached in the browser's `localStorage`
- the passcode can be changed anytime by updating the `ADMIN_PASSCODE` env var and redeploying (or using `gcloud run services update --update-env-vars`)

### Row Level Security

The Supabase migration in `supabase/migrations/20260310_harden_rls.sql` does the following:

- creates `admin_users` table
- enables RLS on key tables
- allows self-access on `saved_origins` (users can only see/modify their own origins)
- allows public read access on `route_baseline_metrics`
- exposes a `route_baselines` compatibility view
- allows admin-only read access on monitoring tables (`route_samples`, `sampler_runs`, `curation_runs`, `traffic_anomalies`) through `admin_users`
- allows public read access on `traffic_build`

Operational note:

- backend routes and scheduled jobs use `SUPABASE_SERVICE_ROLE_KEY` to bypass RLS
