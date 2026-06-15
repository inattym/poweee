/**
 * Wet-bulb temperature and snow density physics.
 *
 * References:
 *   Stull (2011) — Wet-bulb from RH and T, J. Appl. Meteor. Climatol. 50:2267-2269
 *   Hedstrom & Pomeroy (1998) — Snow density parameterization, Hydrol. Proc. 12:1611-1625
 *   Helfricht et al. (2018) — Sub-daily new snow density, HESS 22:2655-2668
 *   Alcott & Steenburgh (2010) — SLR at Alta, Weather & Forecasting 25(1)
 */

/**
 * Stull (2011) wet-bulb approximation.
 * Accurate to ±0.3°C for RH > 5%.
 *
 * Spec Eq. 5
 *
 * @param tempC  Dry-bulb temperature in Celsius
 * @param rhPct  Relative humidity in percent (0–100)
 * @returns Wet-bulb temperature in Celsius
 */
export function computeWetBulb(tempC: number, rhPct: number): number {
  const T = tempC;
  const RH = Math.max(5, Math.min(100, rhPct)); // clamp RH to valid range

  return (
    T * Math.atan(0.151977 * Math.sqrt(RH + 8.313659)) +
    Math.atan(T + RH) -
    Math.atan(RH - 1.676331) +
    0.00391838 * Math.pow(RH, 1.5) * Math.atan(0.023101 * RH) -
    4.686035
  );
}

/**
 * Hedstrom-Pomeroy (1998) fresh snow density parameterization.
 * r² = 0.84 against field observations.
 *
 * Spec Eq. 7
 *
 * Representative values:
 *   T = -15°C → ρ = 68 kg/m³ (SLR ~15:1, Utah blower)
 *   T = -5°C  → ρ = 75 kg/m³ (SLR ~13:1)
 *   T = 0°C   → ρ = 119 kg/m³ (SLR ~8:1)
 *   T = +2°C  → ρ = 178 kg/m³ (SLR ~6:1, Sierra cement)
 *
 * @param tempC  Temperature in Celsius (use wet-bulb for better accuracy)
 * @returns Fresh snow density in kg/m³
 */
export function freshSnowDensity(tempC: number): number {
  return 67.92 + 51.25 * Math.exp(tempC / 2.59);
}

/**
 * Wind-corrected effective snow density.
 * Wind packing increases effective density above a calm threshold.
 *
 * Spec Eq. 8
 *
 * @param rhoNew  Fresh snow density from Hedstrom-Pomeroy (kg/m³)
 * @param windMs  Wind speed in m/s
 * @param u0      Calm threshold (default: 5 m/s ≈ 11 mph)
 * @param kWind   Packing coefficient (default: 0.04 per m/s)
 * @returns Effective density in kg/m³
 */
export function effectiveDensity(
  rhoNew: number,
  windMs: number,
  u0 = 5,
  kWind = 0.04
): number {
  return rhoNew * (1 + kWind * Math.max(0, windMs - u0));
}
