// Which days can still be made a day off, or stop being one. Pure, so it is tested without a phone.
import type { Day } from "./api";

type Away = Day["away"];

/** The month's allowance in force on a day: a change to it starts on a Monday. */
export const allowanceOn = (away: Away, date: string): number => away.limits?.filter((l) => l.from <= date).at(-1)?.max ?? away.max_days_off_per_month;

/** Days off marked in a day's calendar month. */
export const usedInMonthOf = (away: Away, date: string): number => away.days_off.filter((d) => d.slice(0, 7) === date.slice(0, 7)).length;

/** What a day is on the Away page: a day off, already kept, past the month's allowance, or free to mark. */
export type AwayDay = "off" | "kept" | "full" | "free";
export function awayDay(away: Away, date: string): AwayDay {
  if (away.days_off.includes(date)) return "off";
  if (away.kept.includes(date)) return "kept";
  return usedInMonthOf(away, date) >= allowanceOn(away, date) ? "full" : "free";
}

/** Whether Home should lead from this day to the Away page: always while it is unlocked, and after that while a day off can still change. */
export const canChangeDayOff = (day: Pick<Day, "date" | "locked" | "status" | "away" | "day_off">): boolean =>
  !day.locked || (day.status === "off" ? !!day.away && day.date >= day.away.from : day.day_off.allowed);
