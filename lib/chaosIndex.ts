export function computeChaosIndex(
  currentTravelMinutes: number | null,
  baselineFreeFlowMinutes: number,
  restrictionSeverity: number
): number | null {
  // If we don't yet have a route time
  if (currentTravelMinutes === null) {
    return null;
  }

  const T = currentTravelMinutes;
  const T0 = baselineFreeFlowMinutes;

  // Guard against missing or invalid baselines
  if (!T0 || T0 <= 0) {
    return null;
  }

  // Hard closure override
  if (restrictionSeverity >= 1) {
    return 100;
  }

  const ratio = T / T0;
  const delayFraction = ratio - 1;

  // Normalized travel-time penalty
  // Saturates at a 150% delay above baseline instead of 100%
  const X = Math.max(0, Math.min(1, delayFraction / 1.5));

  // Clamp restriction severity into [0, 1]
  const R = Math.max(0, Math.min(1, restrictionSeverity));

  // Chaos Index v1.5
  const chaos = 100 * Math.min(1, 0.7 * X + 0.3 * R);

  return Math.round(chaos);
}


