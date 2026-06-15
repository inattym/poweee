/**
 * Snow Opportunity Model — Pillar 1 of poweee v2.
 *
 * P_snow = P(A) * P(B) * P(C)
 *   P(A) = Accumulation exceedance probability
 *   P(B) = Precipitation phase probability (snow vs rain)
 *   P(C) = Powder quality probability (density + wind)
 *
 * Traffic signals NEVER appear in this equation.
 *
 * References:
 *   Spec Eq. 1–11
 *   Baxter et al. (2005) — SLR Climatology
 *   Jennings et al. (2018) — Rain-snow threshold, Nature Comm. 9:1148
 *   Hedstrom & Pomeroy (1998) — Snow density, Hydrol. Proc. 12:1611-1625
 */

import { computeWetBulb, freshSnowDensity, effectiveDensity } from "./wetBulb";

// ── Logistic sigmoid ──────────────────────────────────────────────
function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

// ── Default calibration parameters ───────────────────────────────

/** Logistic coefficients for deterministic P(A) fallback (Spec Eq. 3) */
export const DEFAULT_ACCUMULATION_COEFFS = {
  a0: -3.0,  // intercept: sigmoid(-3) ≈ 0.047 when all S = 0
  a3: 0.6,   // 3h snowfall weight (recent, highest)
  a12: 0.35, // 12h snowfall weight (primary signal)
  a24: 0.15, // 24h snowfall weight (context)
};

/** Wet-bulb 50% rain-snow threshold by region (Spec §3.2, Eq. 4) */
export const REGION_TW50: Record<string, number> = {
  wasatch: 1.0,       // continental/transitional, dry air
  sierra: 0.5,        // maritime, high RH
  cascades: 0.3,      // strong maritime
  colorado: 1.0,      // continental, similar to Wasatch
  western_alps: 0.5,
  eastern_alps: 0.8,
  hokkaido: 0.3,      // extreme maritime
  andes: 1.2,         // dry continental at high elevation
};

const DEFAULT_TW50 = 0.5; // NWS global standard

// ── Input / Output types ─────────────────────────────────────────

export interface SnowOpportunityInput {
  /** Accumulated snowfall in cm over the last 3 hours */
  snowfall3hCm: number;
  /** Accumulated snowfall in cm over the last 12 hours */
  snowfall12hCm: number;
  /** Accumulated snowfall in cm over the last 24 hours */
  snowfall24hCm: number;
  /** Dry-bulb temperature at resort elevation in °C */
  temperatureC: number;
  /** Relative humidity at resort elevation in % (0–100) */
  relativeHumidityPct: number;
  /** Wind speed at resort elevation in m/s */
  windSpeedMs: number;
  /** Region identifier for calibration lookup */
  regionId?: string;
  /** Optional: ensemble member snowfall values for P(A) ensemble path */
  ensembleMembers?: number[];
}

export interface SnowOpportunityOutput {
  /** Final Snow Opportunity probability (0–1) */
  probability: number;
  /** Display value: round(probability * 100) */
  probabilityPct: number;
  /** Individual component probabilities */
  components: {
    pA: number; // accumulation exceedance
    pB: number; // precipitation phase (snow vs rain)
    pC: number; // powder quality
  };
  /** Wet-bulb temperature used in calculation */
  wetBulbC: number;
  /** Estimated fresh snow density in kg/m³ */
  densityKgM3: number;
}

// ── P(A): Accumulation Exceedance ────────────────────────────────

/**
 * Ensemble path (preferred): fraction of members exceeding threshold.
 * Spec Eq. 2
 */
function pA_ensemble(members: number[], threshold: number): number {
  if (members.length === 0) return 0;
  const exceedCount = members.filter((s) => s >= threshold).length;
  return exceedCount / members.length;
}

/**
 * Deterministic fallback: logistic on multi-window snowfall.
 * Spec Eq. 3
 */
function pA_deterministic(
  s3: number,
  s12: number,
  s24: number,
  coeffs = DEFAULT_ACCUMULATION_COEFFS
): number {
  const z = coeffs.a0 + coeffs.a3 * s3 + coeffs.a12 * s12 + coeffs.a24 * s24;
  return sigmoid(z);
}

// ── P(B): Precipitation Phase ────────────────────────────────────

/**
 * Probability precipitation is snow (not rain/mix) at resort elevation.
 * Uses wet-bulb temperature with region-specific rain-snow threshold.
 * Spec Eq. 4
 *
 * @param tw     Wet-bulb temperature in °C
 * @param tw50   50% rain-snow threshold for region (°C)
 * @param kB     Logistic steepness (default: 3.0)
 */
function pB_snowPhase(tw: number, tw50: number, kB = 3.0): number {
  return sigmoid(-kB * (tw - tw50));
}

// ── P(C): Powder Quality ─────────────────────────────────────────

/**
 * Probability snow quality is powder-like (low density, not wind-packed).
 * Product of density term and wind term.
 * Spec Eq. 9
 *
 * @param rhoEff   Effective snow density in kg/m³ (wind-corrected)
 * @param windMs   Wind speed in m/s
 * @param rhoStar  Powder density threshold (default: 100 kg/m³, SLR ~10:1)
 * @param kC       Density logistic steepness (default: 0.08)
 * @param uStar    Wind quality threshold (default: 12 m/s ≈ 27 mph)
 * @param kU       Wind quality steepness (default: 0.3)
 */
function pC_powderQuality(
  rhoEff: number,
  windMs: number,
  rhoStar = 100,
  kC = 0.08,
  uStar = 12,
  kU = 0.3
): number {
  const densityTerm = sigmoid(kC * (rhoStar - rhoEff));
  const windTerm = sigmoid(kU * (uStar - windMs));
  return densityTerm * windTerm;
}

// ── Main computation ─────────────────────────────────────────────

/**
 * Compute Snow Opportunity = P(A) * P(B) * P(C).
 *
 * Physics guardrail: If P(A) < 0.05, P_snow < 0.05 regardless of P(B), P(C).
 * Traffic signals NEVER appear in this equation.
 *
 * Spec Eq. 11
 */
export function computeSnowOpportunity(
  input: SnowOpportunityInput
): SnowOpportunityOutput {
  const {
    snowfall3hCm,
    snowfall12hCm,
    snowfall24hCm,
    temperatureC,
    relativeHumidityPct,
    windSpeedMs,
    regionId,
    ensembleMembers,
  } = input;

  // Sanitize inputs
  const s3 = Math.max(0, snowfall3hCm);
  const s12 = Math.max(0, snowfall12hCm);
  const s24 = Math.max(0, snowfall24hCm);
  const wind = Math.max(0, windSpeedMs);

  // Wet-bulb temperature (Eq. 5)
  const tw = computeWetBulb(temperatureC, relativeHumidityPct);

  // Region-specific rain-snow threshold
  const tw50 = REGION_TW50[regionId ?? ""] ?? DEFAULT_TW50;

  // P(A): Accumulation exceedance
  const pA =
    ensembleMembers && ensembleMembers.length > 0
      ? pA_ensemble(ensembleMembers, 8) // S* = 8 cm/12h default
      : pA_deterministic(s3, s12, s24);

  // P(B): Precipitation phase
  const pB = pB_snowPhase(tw, tw50);

  // P(C): Powder quality via density + wind
  const rhoNew = freshSnowDensity(tw);
  const rhoEff = effectiveDensity(rhoNew, wind);
  const pC = pC_powderQuality(rhoEff, wind);

  // Final product (Eq. 1)
  const probability = pA * pB * pC;

  return {
    probability,
    probabilityPct: Math.round(probability * 100),
    components: {
      pA: Math.round(pA * 1000) / 1000,
      pB: Math.round(pB * 1000) / 1000,
      pC: Math.round(pC * 1000) / 1000,
    },
    wetBulbC: Math.round(tw * 10) / 10,
    densityKgM3: Math.round(rhoEff * 10) / 10,
  };
}
