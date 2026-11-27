import { addDays, weekStart, type DayType } from "./streak";

export const WEEKLY_CAP_INR = 2400;

/** Cost of the nth consecutive miss: free, 400, 800, then doubling. */
export function missCost(n: number): number {
  if (n <= 1) return 0;
  return 400 * 2 ** (n - 2);
}

export type StakeWeek = { week_start: string; misses: number; owed_inr: number };

/**
 * Walks every day from the first closed day to `until` (inclusive). A day with no type is a
 * miss; a kept day resets the ladder. Each week's total is capped.
 */
export function stakeLedger(types: Map<string, DayType>, until: string): StakeWeek[] {
  const first = [...types.keys()].sort()[0];
  if (!first) return [];
  const weeks = new Map<string, StakeWeek>();
  let run = 0;
  for (let d = first; d <= until; d = addDays(d, 1)) {
    const key = weekStart(d);
    const week = weeks.get(key) ?? { week_start: key, misses: 0, owed_inr: 0 };
    if (types.has(d)) {
      run = 0;
    } else {
      run++;
      week.misses++;
      week.owed_inr = Math.min(WEEKLY_CAP_INR, week.owed_inr + missCost(run));
    }
    weeks.set(key, week);
  }
  return [...weeks.values()];
}
