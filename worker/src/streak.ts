/** The three ways a day is kept. */
export type KeptType = "full" | "light" | "floor";
export const KEPT_TYPES: KeptType[] = ["full", "light", "floor"];
/**
 * What a day can be marked as. "off" is a day off: travelling or away, with
 * nothing expected. It is neither kept nor missed, so the streak and the fines step over it.
 */
export type DayType = KeptType | "off";
export const DAY_TYPES: DayType[] = [...KEPT_TYPES, "off"];

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The first and last day of the calendar month containing `date`. Days off are counted by month. */
export function monthBounds(date: string): { first: string; last: string } {
  const first = `${date.slice(0, 7)}-01`;
  const next = new Date(`${first}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { first, last: addDays(next.toISOString().slice(0, 10), -1) };
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const at = Date.parse(date);
  // 1 January 1970 was a Thursday, the fourth day of its week.
  return new Date(at - ((((at / 86_400_000 + 3) % 7) + 7) % 7) * 86_400_000).toISOString().slice(0, 10);
}

export type Standing = {
  /** Consecutive kept days ending today (if closed) or yesterday. Days off in between are stepped over. */
  streak: number;
  /** Consecutive missed days immediately before `date`, stepping over days off. */
  misses_before_today: number;
  /** Emergency floors used this week (Monday to Sunday), not counting `date`. */
  floors_this_week: number;
  /** True from the program start date onwards. */
  started: boolean;
};

/**
 * `types` maps date to day type for every closed day on or after `start`, the program start
 * date. From `start` onwards a day with no entry is a miss. A day off neither adds to a run of
 * kept days or misses nor ends it.
 */
export function standing(types: Map<string, DayType>, date: string, start: string): Standing {
  const monday = weekStart(date);
  let floors = 0;
  for (let d = monday; d <= addDays(monday, 6); d = addDays(d, 1)) {
    if (d !== date && d >= start && types.get(d) === "floor") floors++;
  }
  if (date < start) return { streak: 0, misses_before_today: 0, floors_this_week: floors, started: false };

  let misses = 0;
  for (let d = addDays(date, -1); d >= start; d = addDays(d, -1)) {
    const type = types.get(d);
    if (type === "off") continue;
    if (type) break;
    misses++;
  }

  let streak = 0;
  for (let d = types.has(date) ? date : addDays(date, -1); d >= start; d = addDays(d, -1)) {
    const type = types.get(d);
    if (type === "off") continue;
    if (!type) break;
    streak++;
  }

  return { streak, misses_before_today: misses, floors_this_week: floors, started: true };
}
