// The weekly calorie budget: what earlier days this week went over or under is spread across
// the days that remain. Going over always counts. Coming in under counts only when the day
// looks fully logged, because a half-logged day is not a day the person under-ate.

import { KCAL_FLOOR } from "./targets";

/** A day counts as fully logged when at least this share of its target was logged. */
export const FULLY_LOGGED_SHARE = 0.7;
/** Spare calories can raise today's number by at most this much above the daily target. */
export const BUDGET_MAX_RAISE_KCAL = 200;

export type LoggedDay = { target_kcal: number; eaten_kcal: number | null };

/** Calories carried into today from the earlier days of the week. Negative means the person went over. */
export function carriedKcal(earlier: LoggedDay[]): number {
  let carried = 0;
  for (const day of earlier) {
    const eaten = day.eaten_kcal ?? 0;
    if (eaten > day.target_kcal) carried += day.target_kcal - eaten;
    else if (eaten >= day.target_kcal * FULLY_LOGGED_SHARE) carried += day.target_kcal - eaten;
    // Otherwise the day was not logged, or only partly: assume it was on target.
  }
  return Math.round(carried);
}

/** `floor` is the person's calorie floor (targets.ts): today's number never goes below it. */
export function suggestedToday(targetToday: number, earlier: LoggedDay[], daysLeft: number, floor = KCAL_FLOOR): number {
  const spread = carriedKcal(earlier) / Math.max(1, daysLeft);
  const raw = targetToday + spread;
  const bounded = Math.max(Math.min(floor, targetToday), Math.min(targetToday + BUDGET_MAX_RAISE_KCAL, raw));
  return Math.round(bounded / 10) * 10;
}
