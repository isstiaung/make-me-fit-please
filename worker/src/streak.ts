export type DayType = "full" | "light" | "floor";
export const DAY_TYPES: DayType[] = ["full", "light", "floor"];
export const MAX_FLOORS_PER_WEEK = 2;

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

export type Standing = {
  /** Consecutive kept days ending today (if closed) or yesterday. */
  streak: number;
  /** Consecutive missed days immediately before `date`. */
  misses_before_today: number;
  /** Emergency floors used this week (Monday to Sunday), not counting `date`. */
  floors_this_week: number;
  /** False until the first day has ever been closed. */
  started: boolean;
};

/**
 * `types` maps date to day type for every closed day. A day with no entry after the
 * first closed day is a miss; days before the first closed day are not counted.
 */
export function standing(types: Map<string, DayType>, date: string): Standing {
  const dates = [...types.keys()].sort();
  const first = dates[0];
  if (!first) return { streak: 0, misses_before_today: 0, floors_this_week: 0, started: false };

  let misses = 0;
  for (let d = addDays(date, -1); d >= first && !types.has(d); d = addDays(d, -1)) misses++;

  let streak = 0;
  let cursor = types.has(date) ? date : addDays(date, -1);
  for (; cursor >= first && types.has(cursor); cursor = addDays(cursor, -1)) streak++;

  const monday = weekStart(date);
  let floors = 0;
  for (let d = monday; d <= addDays(monday, 6); d = addDays(d, 1)) {
    if (d !== date && types.get(d) === "floor") floors++;
  }

  return { streak, misses_before_today: misses, floors_this_week: floors, started: true };
}
