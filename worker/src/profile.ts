// The "You" tab: lifetime training history and the month calendar, built from the imported
// Hevy workouts and the sessions logged in this app.
import { inWords } from "./units";
import { Hono } from "hono";
import type { Asked } from "./config";
import { pastLifts, type LiftSummary } from "./hevy";
import { loadWorkouts, summarise, type WorkoutSummary } from "./history";
import { dayStatus } from "./status";
import { addDays, weekStart, type DayType } from "./streak";
import { say } from "./text";

type Env = { DB: D1Database };
type Deps = { todayKey: () => string };

/** Every workout on record, oldest first: imported ones plus days with sets ticked in this app. */
const allWorkouts = async (db: D1Database): Promise<WorkoutSummary[]> => (await loadWorkouts(db)).map(summarise);

/** Longest run of consecutive weeks (Monday to Sunday) with at least one workout. */
function longestWeekRun(dates: string[]): number {
  const weeks = [...new Set(dates.map(weekStart))].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const w of weeks) {
    run = previous && addDays(previous, 7) === w ? run + 1 : 1;
    best = Math.max(best, run);
    previous = w;
  }
  return best;
}

export function profileRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env; Variables: Asked }>();

  app.get("/profile", async (c) => {
    const today = deps.todayKey();
    const workouts = await allWorkouts(c.env.DB);
    const lifts = (await pastLifts(c.env.DB)) as { lifts: LiftSummary[] } | null;
    const dates = workouts.map((w) => w.date);
    const days = new Set(dates);

    const years = new Map<string, number>();
    const months = new Map<string, number>();
    const weekdays = [0, 0, 0, 0, 0, 0, 0]; // Monday first
    for (const d of days) {
      years.set(d.slice(0, 4), (years.get(d.slice(0, 4)) ?? 0) + 1);
      months.set(d.slice(0, 7), (months.get(d.slice(0, 7)) ?? 0) + 1);
      weekdays[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]++;
    }
    // The last 12 calendar months, including empty ones, so a gap shows as a gap.
    const last12: { month: string; workouts: number }[] = [];
    const cursor = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    cursor.setUTCMonth(cursor.getUTCMonth() - 11);
    for (let n = 0; n < 12; n++) {
      const key = cursor.toISOString().slice(0, 7);
      last12.push({ month: key, workouts: months.get(key) ?? 0 });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const last = dates[dates.length - 1] ?? null;

    return c.json({
      today,
      first_workout: dates[0] ?? null,
      last_workout: last,
      days_since_last: last ? Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000) : null,
      totals: {
        workouts: days.size,
        sets: workouts.reduce((n, w) => n + w.sets, 0),
        volume_kg: workouts.reduce((n, w) => n + w.volume_kg, 0),
        longest_week_run: longestWeekRun(dates),
        best_month: [...months].sort((a, b) => b[1] - a[1])[0] ?? null,
      },
      years: [...years].sort().map(([year, n]) => ({ year, workouts: n })),
      months: last12,
      weekdays,
      top_exercises: (lifts?.lifts ?? []).slice(0, 12).map((l) => ({ ...l, best: inWords(l.best), last: inWords(l.last) })),
      recent: workouts.slice(-6).reverse(),
    });
  });

  // One calendar month: how each day was closed, and what was trained on it.
  app.get("/calendar/:month", async (c) => {
    const month = c.req.param("month");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return c.json({ error: say.profile.monthMustLookLike2026 }, 400);
    const today = deps.todayKey();
    const cfg = c.get("cfg");
    const programStart = cfg.get("program", today).start;
    const from = `${month}-01`;
    const next = new Date(`${from}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const to = addDays(next.toISOString().slice(0, 10), -1);

    const [days, workouts] = await Promise.all([
      c.env.DB.prepare("SELECT date, weight_kg, day_type FROM day WHERE date >= ? AND date <= ?").bind(from, to).all<{
        date: string;
        weight_kg: number | null;
        day_type: DayType | null;
      }>(),
      allWorkouts(c.env.DB),
    ]);
    const dayBy = new Map(days.results.map((r) => [r.date, r]));
    const workoutBy = new Map(workouts.filter((w) => w.date >= from && w.date <= to).map((w) => [w.date, w]));
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      // Types before the program start are practice and are not shown as kept.
      const type = d >= programStart ? (dayBy.get(d)?.day_type ?? null) : null;
      const w = workoutBy.get(d);
      out.push({
        date: d,
        status: dayStatus(d, type, { today, programStart }),
        day_type: type,
        weight_kg: dayBy.get(d)?.weight_kg ?? null,
        workout: w ? { id: w.id, title: w.title, sets: w.sets, exercises: w.exercises } : null,
      });
    }
    return c.json({
      month,
      days: out,
      workouts: workoutBy.size,
      kept: out.filter((d) => d.status === "kept").length,
      missed: out.filter((d) => d.status === "miss").length,
    });
  });

  return app;
}
