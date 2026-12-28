// The maintenance phase: what changes once the goal is reached. Day rules, streak and stake do
// not change; only what weight is aiming for.
import type { Goal, Program } from "./config";

/** Weight is held within this many kilograms either side of the weight maintenance began at. */
export const MAINTENANCE_BAND_KG = 1;
/** A starting estimate of maintenance calories per kilogram of bodyweight, for a lightly active person who trains. */
export const MAINTENANCE_KCAL_PER_KG = 31;
/** Weigh-ins needed in the last seven days before the average is trusted to say the goal is reached. */
export const GOAL_WEIGH_INS = 4;

/** Where the 7-day average sits against the band. unknown: no weigh-ins this week. */
export type BandPosition = "inside" | "above" | "below" | "unknown";

export type MaintenanceState = {
  since: string;
  hold_kg: number;
  low_kg: number;
  high_kg: number;
  position: BandPosition;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The first calorie target of maintenance, before the coach has a week of data to tune it. */
export function maintenanceKcal(weightKg: number): number {
  return Math.max(1800, Math.min(3200, Math.round((weightKg * MAINTENANCE_KCAL_PER_KG) / 50) * 50));
}

/** Null while the person is still losing weight. */
export function maintenanceState(program: Program, today: string, average7d: number | null, goal: Goal): MaintenanceState | null {
  if (!program.maintenance_from || today < program.maintenance_from) return null;
  const hold = program.maintenance_hold_kg ?? goal.weight_kg;
  if (hold == null) return null;
  const low = round1(hold - MAINTENANCE_BAND_KG);
  const high = round1(hold + MAINTENANCE_BAND_KG);
  const position: BandPosition = average7d == null ? "unknown" : average7d > high ? "above" : average7d < low ? "below" : "inside";
  return { since: program.maintenance_from, hold_kg: round1(hold), low_kg: low, high_kg: high, position };
}

/** True when the 7-day average, on enough weigh-ins, is at or under the goal weight and the person is still cutting. */
export function goalReached(program: Program, today: string, average7d: number | null, weighIns: number, goal: Goal): boolean {
  if (today < program.start || (program.maintenance_from && today >= program.maintenance_from)) return false;
  return average7d != null && goal.weight_kg != null && weighIns >= GOAL_WEIGH_INS && average7d <= goal.weight_kg;
}
