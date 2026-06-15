/**
 * Recommendation Layer — poweee v2 utility function.
 *
 * The ONLY place all three pillars combine.
 *
 * U = α_r * SnowOpp - β_r * (AF/100) - γ_r * Demand
 *
 * Spec Eq. 22, §6
 */

import type { SnowOpportunityOutput } from "./snowOpportunity";
import type { AccessFrictionOutput } from "./accessFriction";
import type { CrowdingOutput } from "./crowding";

// ── Types ────────────────────────────────────────────────────────

export interface RecommendationInput {
  snow: SnowOpportunityOutput;
  access: AccessFrictionOutput;
  crowding: CrowdingOutput;
}

export interface RecommendationOutput {
  /** Raw utility value */
  utility: number;
  /** Recommendation label */
  label: string;
  /** Short summary sentence */
  summary: string;
  /** UI color */
  color: "green" | "yellow" | "orange" | "gray" | "red";
}

// ── Weights (Spec §6) ────────────────────────────────────────────

const ALPHA_R = 1.0; // powder reward
const BETA_R = 0.7;  // access cost
const GAMMA_R = 0.3;  // crowd cost

// ── Utility function ─────────────────────────────────────────────

/**
 * Compute recommendation from the three pillars.
 *
 * U = α_r * SnowOpp - β_r * (AF/100) - γ_r * Demand
 *
 * Spec Eq. 22
 */
export function computeRecommendation(
  input: RecommendationInput
): RecommendationOutput {
  const { snow, access, crowding } = input;

  // Hard override: road closed
  if (access.chaos >= 100) {
    return {
      utility: -1,
      label: "Road closed",
      summary: "Road is closed. Wait for reopening.",
      color: "red",
    };
  }

  const U =
    ALPHA_R * snow.probability -
    BETA_R * (access.chaos / 100) -
    GAMMA_R * crowding.demandScore;

  const utility = Math.round(U * 1000) / 1000;

  if (U > 0.4) {
    // Great conditions
    const snowDesc =
      snow.probabilityPct >= 80
        ? "Deep powder expected"
        : "Good powder expected";
    const trafficDesc =
      access.chaos <= 20 ? ", light traffic" : ", some traffic";
    return {
      utility,
      label: "Go!",
      summary: snowDesc + trafficDesc + ".",
      color: "green",
    };
  }

  if (U > 0.15) {
    // Decent but mixed
    const issues: string[] = [];
    if (snow.probabilityPct < 40) issues.push("modest snow");
    if (access.chaos > 40) issues.push("traffic building");
    if (crowding.demandScore > 0.5) issues.push("high demand");
    const detail = issues.length > 0 ? " — " + issues.join(", ") : "";
    return {
      utility,
      label: "Worth considering",
      summary: "Conditions are decent" + detail + ".",
      color: "yellow",
    };
  }

  if (U > -0.1) {
    // Marginal
    const reasons: string[] = [];
    if (snow.probabilityPct < 20) reasons.push("little powder");
    if (access.chaos > 50) reasons.push("heavy traffic");
    if (crowding.demandScore > 0.6) reasons.push("crowds");
    const detail = reasons.length > 0 ? " — " + reasons.join(", ") : "";
    return {
      utility,
      label: "Marginal",
      summary: "Conditions are marginal" + detail + ".",
      color: "orange",
    };
  }

  // Not worth it
  const reasons: string[] = [];
  if (snow.probabilityPct < 10) reasons.push("no powder");
  if (access.chaos > 60) reasons.push("bad traffic");
  const detail = reasons.length > 0 ? " — " + reasons.join(", ") : "";
  return {
    utility,
    label: "Not worth it",
    summary: "Not worth the drive" + detail + ".",
    color: "gray",
  };
}
