// The "You" tab: lifetime training history and the month calendar, built from the imported
// Hevy workouts and the sessions logged in this app.
import { Hono } from "hono";
import type { Brief } from "./brief";
import { Config } from "./config";
import { pastLifts, type LiftSummary } from "./hevy";
import { dayStatus } from "./status";
import { addDays, weekStart, type DayType } from "./streak";

type Env = { DB: D1Database };
type Deps = { todayKey: () => string };

type StoredSet = { weight_kg: number | null; reps: number | null; seconds: number | null };
type Workout = { date: string; title: string; exercises: number; sets: number; volume_kg: number; source: "hevy" | "app" };

/** Every workout on record, oldest first: imported ones plus days with sets ticked in this app. */
async function allWorkouts(db: D1Database): Promise<Workout[]> {
  const [hevy, sets, briefs] = await db.batch([
    db.prepare("SELECT date, title, exercises FROM hevy_workout ORDER BY date"),
    db.prepare("SELECT date, exercise_name, reps, weight_kg FROM session_set ORDER BY date"),
    db.prepare("SELECT date, body FROM brief"),
  ]);
  const out: Workout[] = [];
  for (const row of hevy.results as { date: string; title: string | null; exercises: string }[]) {
    const exercises = JSON.parse(row.exercises) as { name: string; sets: StoredSet[] }[];
    const all = exercises.flatMap((e) => e.sets);
    out.push({
      date: row.date,
      title: row.title ?? "Workout",
      exercises: exercises.filter((e) => e.sets.length).length,
      sets: all.length,
      volume_kg: Math.round(all.reduce((kg, s) => kg + (s.weight_kg ?? 0) * (s.reps ?? 0), 0)),
      source: "hevy",
    });
  }
  const titleBy = new Map(
    (briefs.results as { date: string; body: string }[]).map((r) => [r.date, (JSON.parse(r.body) as Brief).session.title]),
  );
  const byDate = new Map<string, { names: Set<string>; sets: number; volume: number }>();
  for (const r of sets.results as { date: string; exercise_name: string; reps: number | null; weight_kg: number | null }[]) {
    const d = byDate.get(r.date) ?? { names: new Set<string>(), sets: 0, volume: 0 };
    d.names.add(r.exercise_name);
    d.sets++;
    d.volume += (r.weight_kg ?? 0) * (r.reps ?? 0);
    byDate.set(r.date, d);
  }
  for (const [date, d] of byDate) {
    out.push({ date, title: titleBy.get(date) ?? "Session", exercises: d.names.size, sets: d.sets, volume_kg: Math.round(d.volume), source: "app" });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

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
  const app = new Hono<{ Bindings: Env }>();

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
      top_exercises: (lifts?.lifts ?? []).slice(0, 12),
      recent: workouts.slice(-6).reverse(),
    });
  });

  // One calendar month: how each day was closed, and what was trained on it.
  app.get("/calendar/:month", async (c) => {
    const month = c.req.param("month");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return c.json({ error: "month must look like 2026-12" }, 400);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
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
        workout: w ? { title: w.title, sets: w.sets, exercises: w.exercises } : null,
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
