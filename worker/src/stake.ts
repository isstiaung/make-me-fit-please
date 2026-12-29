import type { Rules } from "./config";
import { addDays, weekStart, type DayType } from "./streak";

/** Cost of the nth consecutive miss: free, the base amount, then doubling. */
export function missCost(n: number, rules: Pick<Rules, "stake_second_miss_inr">): number {
  if (n <= 1) return 0;
  return rules.stake_second_miss_inr * 2 ** (n - 2);
}

export type StakeWeek = { week_start: string; misses: number; owed_inr: number };

/**
 * Walks every day from the program start to `until` (inclusive). A day with no type is a
 * miss; a kept day resets the ladder; a day off does neither, so the ladder waits where it
 * was. Each week's total is capped. `rulesOn` gives the rules
 * in force on a date, so a rule change never re-prices earlier weeks.
 */
export function stakeLedger(
  types: Map<string, DayType>,
  start: string,
  until: string,
  rulesOn: (date: string) => Rules,
): StakeWeek[] {
  const weeks = new Map<string, StakeWeek>();
  let run = 0;
  let key = weekStart(start);
  let next = addDays(key, 7);
  for (let d = start; d <= until; d = addDays(d, 1)) {
    if (d === next) {
      key = d;
      next = addDays(d, 7);
    }
    const week = weeks.get(key) ?? { week_start: key, misses: 0, owed_inr: 0 };
    const type = types.get(d);
    if (type === "off") {
      // Neither kept nor missed: no fine, and the run of misses is not reset.
    } else if (type) {
      run = 0;
    } else {
      const rules = rulesOn(d);
      run++;
      week.misses++;
      week.owed_inr = Math.min(rulesOn(key).stake_weekly_cap_inr, week.owed_inr + missCost(run, rules));
    }
    weeks.set(key, week);
  }
  return [...weeks.values()];
}
