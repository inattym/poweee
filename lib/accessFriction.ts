/**
 * Access Friction Model — Pillar 2 of poweee v2.
 *
 * Replaces Chaos Index with research-backed congestion measurement.
 *
 * AF = 100 * clip(α*C(t) + β*H + γ*W + δ*V, 0, 1)
 *   C(t) = Percentile-conditioned congestion severity
 *   H    = Hazard severity aggregator (probabilistic union)
 *   W    = Weather mobility penalty (Phase 2)
 *   V    = Volatility score from EWMA (Phase 2)
 *
 * Snow inputs NEVER appear in this equation.
 *
 * References:
 *   FHWA-HOP-06-070 — Travel Time Reliability
 *   Lighthill-Whitham-Richards (1955) — Kinematic wave theory
 *   Spec Eq. 12, 18-20
 */

// ── Hazard severity mapping ──────────────────────────────────────

/** Severity values from Spec §4.3, Table */
export const HAZARD_SEVERITY: Record<string, number> = {
  closed: 1.0,
  closure: 1.0,
  avalanche: 0.7,
  avalanche_control: 0.7,
  traction: 0.3,
  chain: 0.3,
  restriction: 0.3,
  advisory: 0.15,
  incident: 0.4,
  accident: 0.4,
};

// ── Types ────────────────────────────────────────────────────────

export interface Hazard {
  type: string;
  severity: number;
}

export interface AccessFrictionInput {
  /** Current travel time in minutes */
  travelTimeNow: number | null;
  /** Median travel time for this time bucket (minutes). Falls back to baseline. */
  t50: number;
  /** 90th percentile travel time for this time bucket (minutes). Optional. */
  t90?: number;
  /** 95th percentile travel time for this time bucket (minutes). Optional. */
  t95?: number;
  /** Active hazards on the corridor */
  hazards: Hazard[];
  /** Pavement condition (Phase 2: 'dry', 'wet', 'snow', 'ice') */
  pavementCondition?: string;
  /** Visibility in meters (Phase 2) */
  visibility?: number;
  /** EWMA volatility score 0–1 (Phase 2) */
  volatility?: number;
}

export interface AccessFrictionOutput {
  /** Final Access Friction score 0–100 */
  chaos: number;
  /** Congestion severity component 0–1 (Eq. 12) */
  congestion: number;
  /** Hazard severity component 0–1 (Eq. 18) */
  hazard: number;
  /** Weather mobility penalty 0–1 (Eq. 19, Phase 2) */
  weatherPenalty: number;
  /** Volatility component 0–1 (Eq. 17, Phase 2) */
  volatility: number;
  /** Build state from EWMA */
  buildState: "none" | "building" | "clearing";
  /** Current travel time in minutes */
  travelNowMin: number | null;
  /** Median travel time for this time bucket */
  travelMedianMin: number;
  /** 95th percentile travel time */
  travel95thMin: number;
  /** Active hazards list */
  hazards: Hazard[];
  /** Congestion label */
  congestionLabel: string;
}

// ── Congestion Severity ──────────────────────────────────────────

/**
 * Percentile-conditioned congestion severity.
 *
 * C(t) = clip((T_now - T50(b)) / (T95(b) - T50(b)), 0, 1)
 *
 * C(t) = 0   → at or below median (normal for this time)
 * C(t) = 0.5 → halfway to 95th percentile
 * C(t) = 1   → at or above 95th percentile (near-worst-case)
 *
 * Spec Eq. 12
 */
function congestionSeverity(
  tNow: number,
  t50: number,
  t95: number
): number {
  const spread = t95 - t50;
  if (spread <= 0) return 0;
  return Math.max(0, Math.min(1, (tNow - t50) / spread));
}

/**
 * Map congestion severity to a human-readable label.
 * Aligned with FHWA thresholds (Spec §4.1).
 */
function congestionLabel(c: number): string {
  if (c <= 0.25) return "Normal for this time";
  if (c <= 0.70) return "Worse than typical";
  return "Near worst-case";
}

// ── Hazard Aggregator ────────────────────────────────────────────

/**
 * Probabilistic union of hazard severities.
 * Prevents double-counting when multiple hazards are active.
 *
 * H = 1 - ∏(1 - h_i)
 *
 * Spec Eq. 18
 */
function hazardSeverity(hazards: Hazard[]): number {
  if (hazards.length === 0) return 0;

  // If any hazard is a full closure, H = 1.0 immediately
  if (hazards.some((h) => h.severity >= 1.0)) return 1.0;

  let product = 1;
  for (const h of hazards) {
    product *= 1 - Math.max(0, Math.min(1, h.severity));
  }
  return 1 - product;
}

// ── Weather Mobility Penalty (Phase 2 stub) ──────────────────────

const PAVEMENT_PENALTY: Record<string, number> = {
  dry: 0.0,
  wet: 0.3,
  snow: 0.5,
  ice: 0.7,
};

/**
 * Weather mobility penalty from pavement condition and visibility.
 * Spec Eq. 19
 */
function weatherPenalty(
  pavementCondition?: string,
  visibility?: number,
  vis0 = 1000, // good visibility reference in meters
  wVis = 0.3
): number {
  const wPav = PAVEMENT_PENALTY[pavementCondition ?? "dry"] ?? 0;
  const visReduction =
    visibility !== undefined
      ? wVis * Math.max(0, 1 - visibility / vis0)
      : 0;
  return Math.min(1, wPav + visReduction);
}

// ── Final Access Friction ────────────────────────────────────────

/** Default weights (Spec §4.5) */
const ALPHA = 0.55; // congestion
const BETA = 0.30;  // hazards
const GAMMA = 0.10; // weather
const DELTA = 0.05; // volatility

/**
 * Compute Access Friction (Chaos v2).
 *
 * AF = 100 * clip(α*C + β*H + γ*W + δ*V, 0, 1)
 * Hard override: if H = 1.0, AF = 100.
 *
 * Spec Eq. 20
 */
export function computeAccessFriction(
  input: AccessFrictionInput
): AccessFrictionOutput {
  const {
    travelTimeNow,
    t50,
    t95: t95Input,
    hazards: hazardList,
    pavementCondition,
    visibility,
    volatility: vol,
  } = input;

  // Bootstrap T95: if not available, estimate from T50
  // FHWA mountain corridor data suggests T95/T50 ≈ 1.8 during winter peak
  const t95 = t95Input ?? t50 * 1.8;

  // Hazard severity (Eq. 18)
  const H = hazardSeverity(hazardList);

  // Hard override: closure → AF = 100
  if (H >= 1.0) {
    return {
      chaos: 100,
      congestion: 0,
      hazard: 1.0,
      weatherPenalty: 0,
      volatility: 0,
      buildState: "none",
      travelNowMin: travelTimeNow,
      travelMedianMin: t50,
      travel95thMin: t95,
      hazards: hazardList,
      congestionLabel: "Road closed",
    };
  }

  // Congestion severity (Eq. 12)
  const C = travelTimeNow !== null ? congestionSeverity(travelTimeNow, t50, t95) : 0;

  // Weather penalty (Eq. 19)
  const W = weatherPenalty(pavementCondition, visibility);

  // Volatility (Eq. 17, Phase 2 — use provided or 0)
  const V = Math.max(0, Math.min(1, vol ?? 0));

  // Final composite (Eq. 20)
  const raw = ALPHA * C + BETA * H + GAMMA * W + DELTA * V;
  const af = Math.round(100 * Math.max(0, Math.min(1, raw)));

  return {
    chaos: af,
    congestion: Math.round(C * 1000) / 1000,
    hazard: Math.round(H * 1000) / 1000,
    weatherPenalty: Math.round(W * 1000) / 1000,
    volatility: Math.round(V * 1000) / 1000,
    buildState: "none", // updated by EWMA module
    travelNowMin: travelTimeNow,
    travelMedianMin: t50,
    travel95thMin: t95,
    hazards: hazardList,
    congestionLabel: travelTimeNow !== null ? congestionLabel(C) : "No data",
  };
}

/**
 * Convert existing canyon status + restriction to Hazard[].
 * Bridge function for v1 → v2 migration.
 */
export function canyonStatusToHazards(
  status: string,
  reason?: string
): Hazard[] {
  if (status === "closed") {
    return [{ type: "closure", severity: 1.0 }];
  }

  const hazards: Hazard[] = [];
  const reasonLower = (reason ?? "").toLowerCase();

  if (reasonLower.includes("avalanche")) {
    hazards.push({ type: "avalanche_control", severity: 0.7 });
  }
  if (reasonLower.includes("traction") || reasonLower.includes("chain")) {
    hazards.push({ type: "traction", severity: 0.3 });
  }
  if (reasonLower.includes("advisory") || reasonLower.includes("restriction")) {
    hazards.push({ type: "advisory", severity: 0.15 });
  }
  if (reasonLower.includes("incident") || reasonLower.includes("accident") || reasonLower.includes("crash")) {
    hazards.push({ type: "incident", severity: 0.4 });
  }

  return hazards;
}
