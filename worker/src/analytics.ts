// Training analytics: sets per muscle and weekly totals, across the Hevy history and the
// workouts logged here. A working set counts in full for each muscle the exercise mainly works
// and as half for each it works secondarily. Pure, so it is tested without a database.
import { identityOf, volumeOf, working, type HistoryWorkout } from "./history";
import { exerciseById, MUSCLES, type Customs, type Muscle } from "./library";
import { addDays, weekStart } from "./streak";

export type MuscleSets = Record<Muscle, number>;
const empty = (): MuscleSets => Object.fromEntries(MUSCLES.map((m) => [m, 0])) as MuscleSets;

/** Adds one workout's working sets to a tally of sets per muscle. */
export function addMuscleSets(into: MuscleSets, w: HistoryWorkout, customs?: Customs): MuscleSets {
  for (const e of w.exercises) {
    const entry = exerciseById(identityOf(e, customs), customs);
    if (!entry) continue;
    const n = working(e.sets).length;
    for (const m of entry.primary) into[m] += n;
    for (const m of entry.secondary) into[m] += n / 2;
  }
  return into;
}

export type WeekStats = { week_start: string; workouts: number; sets: number; volume_kg: number; minutes: number; muscles: MuscleSets };

/**
 * The last `weeks` weeks, Monday to Sunday, oldest first, ending with the week of `today`; and
 * sets per muscle over the last 7 and 30 days. Watch sessions count as workouts and minutes but
 * have no sets.
 */
export function trainingAnalytics(workouts: HistoryWorkout[], today: string, weeks: number, customs?: Customs) {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const out: WeekStats[] = Array.from({ length: weeks }, (_, i) => ({ week_start: addDays(first, 7 * i), workouts: 0, sets: 0, volume_kg: 0, minutes: 0, muscles: empty() }));
  const last7 = empty();
  const last30 = empty();
  for (const w of workouts) {
    if (w.date > today) continue;
    if (w.source !== "watch") {
      if (w.date > addDays(today, -7)) addMuscleSets(last7, w, customs);
      if (w.date > addDays(today, -30)) addMuscleSets(last30, w, customs);
    }
    if (w.date < first) continue;
    const week = out[Math.floor((Date.parse(weekStart(w.date)) - Date.parse(first)) / (7 * 86_400_000))];
    if (!week) continue;
    week.workouts++;
    week.minutes += w.minutes ?? 0;
    if (w.source === "watch") continue;
    const sets = w.exercises.flatMap((e) => working(e.sets));
    week.sets += sets.length;
    week.volume_kg += Math.round(volumeOf(sets));
    addMuscleSets(week.muscles, w, customs);
  }
  return { weeks: out, last_7_days: last7, last_30_days: last30 };
}
