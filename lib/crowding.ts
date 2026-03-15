/**
 * Crowding / Demand Model — Pillar 3 of poweee v2.
 *
 * Captures human demand as an independent signal that affects only
 * the recommendation, never Snow Opportunity.
 *
 * Demand = w_e * max(0, z_t/z*) + w_d * D_dow + w_h * D_hol
 *
 * Spec Eq. 21
 */

// ── Day-of-week factors ──────────────────────────────────────────

/** Day factors (0 = Sunday, 6 = Saturday in JS Date) */
const DOW_FACTORS: Record<number, number> = {
  0: 0.3, // Sunday
  1: 0.0, // Monday
  2: 0.0,
  3: 0.0,
  4: 0.0, // Thursday
  5: 0.0, // Friday
  6: 0.5, // Saturday
};

// ── Holiday detection ────────────────────────────────────────────

/** Major US holidays relevant to ski traffic (month-day format) */
const MAJOR_HOLIDAYS = [
  "01-01", // New Year's Day
  "01-20", // MLK Day (approximate)
  "02-17", // Presidents' Day (approximate)
  "12-25", // Christmas
  "12-26", // Day after Christmas
  "12-31", // New Year's Eve
];

/** Utah school break windows (approximate month ranges) */
function isSchoolBreak(date: Date): boolean {
  const month = date.getMonth() + 1; // 1-indexed
  const day = date.getDate();

  // Winter break: Dec 20 – Jan 3
  if ((month === 12 && day >= 20) || (month === 1 && day <= 3)) return true;

  // Presidents' week: mid-Feb (roughly Feb 14-22)
  if (month === 2 && day >= 14 && day <= 22) return true;

  // Spring break: mid-March (roughly Mar 10-17)
  if (month === 3 && day >= 10 && day <= 17) return true;

  return false;
}

function isHoliday(date: Date): { major: boolean; schoolBreak: boolean } {
  const mmdd = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return {
    major: MAJOR_HOLIDAYS.includes(mmdd),
    schoolBreak: isSchoolBreak(date),
  };
}

// ── Types ────────────────────────────────────────────────────────

export interface CrowdingInput {
  /** Normalized EWMA residual (z_t / z*). Positive = building. */
  normalizedEwma?: number;
  /** Current date/time for day-of-week and holiday detection */
  now?: Date;
}

export interface CrowdingOutput {
  /** Demand score 0–1 */
  demandScore: number;
  /** Human-readable label */
  label: "Low crowds" | "Moderate" | "High demand" | "Extreme (powder rush)";
}

// ── Weights (Spec §5) ────────────────────────────────────────────

const W_EWMA = 0.5;
const W_DOW = 0.3;
const W_HOL = 0.2;

// ── Main computation ─────────────────────────────────────────────

/**
 * Compute crowding/demand score.
 *
 * Demand = w_e * max(0, z_t/z*) + w_d * D_dow + w_h * D_hol
 *
 * Spec Eq. 21
 */
export function computeCrowding(input: CrowdingInput = {}): CrowdingOutput {
  const now = input.now ?? new Date();
  const ewmaComponent = Math.max(0, input.normalizedEwma ?? 0);
  const dowFactor = DOW_FACTORS[now.getDay()] ?? 0;
  const { major, schoolBreak } = isHoliday(now);

  const holFactor = major ? 0.7 : schoolBreak ? 0.3 : 0;

  const demand = Math.min(
    1,
    W_EWMA * ewmaComponent + W_DOW * dowFactor + W_HOL * holFactor
  );

  let label: CrowdingOutput["label"];
  if (demand <= 0.25) label = "Low crowds";
  else if (demand <= 0.55) label = "Moderate";
  else if (demand <= 0.80) label = "High demand";
  else label = "Extreme (powder rush)";

  return {
    demandScore: Math.round(demand * 1000) / 1000,
    label,
  };
}
