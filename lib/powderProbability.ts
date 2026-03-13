export function computePowderProbability(
  snowfallLast12hCm: number | null,
  snowfallLast3hCm: number | null,
  hasTrafficAnomaly: boolean,
  hasTrafficBuild: boolean
): number | null {
  if (snowfallLast12hCm === null || snowfallLast3hCm === null) return null;

  // --- Snow evidence ---
  // Sanitize snowfall inputs (guard against negative or undefined upstream data)
  const s12 = Math.max(0, snowfallLast12hCm ?? 0);
  const s3 = Math.max(0, snowfallLast3hCm ?? 0);

  const S12 = Math.min(1, s12 / 12);
  const S3 = Math.min(1, s3 / 6);

  // Combined snow evidence (recent + total refresh)
  const S = 0.6 * S12 + 0.4 * S3;

  // --- Demand evidence ---
  const B = hasTrafficBuild ? 1 : 0;
  const A = hasTrafficAnomaly ? 1 : 0;

  const E = 0.5 * B + 0.5 * A;

  // --- Final probability ---
  const probability = 100 * Math.min(1, 0.65 * S + 0.35 * E);

  const pct = Math.round(probability);

  // If essentially no snow and no demand signal, return 0
  if (snowfallLast12hCm < 2 && !A && !B) return 0;

  return pct;
}
