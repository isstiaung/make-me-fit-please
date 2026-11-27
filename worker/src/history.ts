// Past workouts and per-exercise progress, across the imported Hevy history and the sessions
// logged in this app.
import { Hono } from "hono";
import type { Brief } from "./brief";
import { validDate } from "./status";

type Env = { DB: D1Database };
type StoredSet = { weight_kg: number | null; reps: number | null; seconds: number | null; distance_m?: number | null };
export type HistoryExercise = { name: string; sets: StoredSet[] };
export type HistoryWorkout = { id: string; date: string; title: string; source: "hevy" | "app"; exercises: HistoryExercise[] };

/** Every workout on record with its sets, oldest first. */
export async function loadWorkouts(db: D1Database): Promise<HistoryWorkout[]> {
  const [hevy, sets, briefs] = await db.batch([
    db.prepare("SELECT id, date, title, exercises FROM hevy_workout ORDER BY date"),
    db.prepare("SELECT date, exercise_idx, set_idx, exercise_name, reps, weight_kg FROM session_set ORDER BY date, exercise_idx, set_idx"),
    db.prepare("SELECT date, body FROM brief"),
  ]);
  const out: HistoryWorkout[] = [];
  for (const row of hevy.results as { id: string; date: string; title: string | null; exercises: string }[]) {
    out.push({
      id: `hevy:${row.id}`,
      date: row.date,
      title: row.title ?? "Workout",
      source: "hevy",
      exercises: (JSON.parse(row.exercises) as HistoryExercise[]).filter((e) => e.sets.length),
    });
  }
  const titleBy = new Map(
    (briefs.results as { date: string; body: string }[]).map((r) => [r.date, (JSON.parse(r.body) as Brief).session.title]),
  );
  const byDate = new Map<string, Map<string, StoredSet[]>>();
  for (const r of sets.results as { date: string; exercise_name: string; reps: number | null; weight_kg: number | null }[]) {
    const day = byDate.get(r.date) ?? new Map<string, StoredSet[]>();
    day.set(r.exercise_name, [...(day.get(r.exercise_name) ?? []), { weight_kg: r.weight_kg, reps: r.reps, seconds: null }]);
    byDate.set(r.date, day);
  }
  for (const [date, day] of byDate) {
    out.push({
      id: `app:${date}`,
      date,
      title: titleBy.get(date) ?? "Session",
      source: "app",
      exercises: [...day].map(([name, s]) => ({ name, sets: s })),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export const volumeOf = (sets: StoredSet[]) => sets.reduce((kg, s) => kg + (s.weight_kg ?? 0) * (s.reps ?? 0), 0);

/** One line about a workout, for lists, the calendar and lifetime totals. */
export function summarise(w: HistoryWorkout) {
  const sets = w.exercises.flatMap((e) => e.sets);
  return { id: w.id, date: w.date, title: w.title, source: w.source, exercises: w.exercises.length, sets: sets.length, volume_kg: Math.round(volumeOf(sets)) };
}
export type WorkoutSummary = ReturnType<typeof summarise>;

/** The set that counts as the best of a session: heaviest, then most reps, then longest. */
export function bestSet(sets: StoredSet[]): StoredSet | null {
  const score = (s: StoredSet) => (s.weight_kg ?? 0) * 1000 + (s.reps ?? 0) + (s.seconds ?? 0) / 1000;
  return sets.length ? [...sets].sort((a, b) => score(b) - score(a))[0] : null;
}

/** Hevy and the coach name the same lift differently in case and spacing only often enough to be worth folding. */
const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

/** One exercise over time: a point per session it appeared in. */
export function exerciseSeries(workouts: HistoryWorkout[], name: string) {
  const wanted = keyOf(name);
  const points = [];
  for (const w of workouts) {
    const sets = w.exercises.filter((e) => keyOf(e.name) === wanted).flatMap((e) => e.sets);
    const best = bestSet(sets);
    if (!best) continue;
    points.push({
      date: w.date,
      workout_id: w.id,
      weight_kg: best.weight_kg,
      reps: best.reps,
      seconds: best.seconds,
      sets: sets.length,
      volume_kg: Math.round(volumeOf(sets)),
    });
  }
  // Charted by load when the exercise is ever loaded, otherwise by reps, otherwise by time.
  const measure: "weight_kg" | "reps" | "seconds" = points.some((p) => p.weight_kg)
    ? "weight_kg"
    : points.some((p) => p.reps)
      ? "reps"
      : "seconds";
  return { name, measure, points };
}

export function historyRoutes() {
  const app = new Hono<{ Bindings: Env }>();

  // Newest first. A line per workout is small, so the app asks for the whole list at once;
  // `limit` and `before` are there for anything that wants a page.
  app.get("/workouts", async (c) => {
    const limit = Math.max(1, Math.min(Math.floor(Number(c.req.query("limit") ?? 2000)) || 2000, 2000));
    const before = c.req.query("before");
    if (before !== undefined && !validDate(before)) return c.json({ error: "bad date" }, 400);
    const all = (await loadWorkouts(c.env.DB)).reverse();
    const from = before ? all.filter((w) => w.date < before) : all;
    const page = from.slice(0, limit);
    return c.json({
      total: all.length,
      workouts: page.map(summarise),
      // Pass this back as `before` for the next page; null when there is no more.
      next_before: from.length > limit ? page[page.length - 1].date : null,
    });
  });

  app.get("/workouts/:id", async (c) => {
    const workout = (await loadWorkouts(c.env.DB)).find((w) => w.id === c.req.param("id"));
    if (!workout) return c.json({ error: "No such workout." }, 404);
    const { sets, volume_kg } = summarise(workout);
    return c.json({ ...workout, sets, volume_kg });
  });

  // Every exercise on record, most-trained first.
  app.get("/exercises", async (c) => {
    const by = new Map<string, { name: string; sessions: number; last_done: string }>();
    for (const w of await loadWorkouts(c.env.DB)) {
      for (const key of new Set(w.exercises.map((e) => keyOf(e.name)))) {
        const name = w.exercises.find((e) => keyOf(e.name) === key)!.name;
        const entry = by.get(key) ?? { name, sessions: 0, last_done: w.date };
        entry.sessions++;
        entry.last_done = w.date;
        by.set(key, entry);
      }
    }
    return c.json({ exercises: [...by.values()].sort((a, b) => b.sessions - a.sessions) });
  });

  app.get("/exercise", async (c) => {
    const name = c.req.query("name")?.trim();
    if (!name) return c.json({ error: "name is required" }, 400);
    const series = exerciseSeries(await loadWorkouts(c.env.DB), name);
    if (!series.points.length) return c.json({ error: "No sessions recorded for that exercise." }, 404);
    return c.json(series);
  });

  return app;
}
