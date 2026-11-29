// Past workouts and per-exercise progress, across the imported Hevy history and the sessions
// logged in this app.
import { Hono } from "hono";
import type { Brief } from "./brief";
import { recordEvents } from "./records";
import { isLocked, validDate } from "./status";

type Env = { DB: D1Database };
type StoredSet = { weight_kg: number | null; reps: number | null; seconds: number | null; distance_m?: number | null };
export type HistoryExercise = { name: string; sets: StoredSet[] };
/** hevy: imported. app: sets ticked here. watch: a run, walk or game recorded by their watch. */
export type HistoryWorkout = { id: string; date: string; title: string; source: "hevy" | "app" | "watch"; exercises: HistoryExercise[] };

/** Every workout on record with its sets, oldest first. */
export async function loadWorkouts(db: D1Database): Promise<HistoryWorkout[]> {
  const [hevy, sets, briefs, activities] = await db.batch([
    db.prepare("SELECT id, date, title, exercises FROM hevy_workout ORDER BY date"),
    db.prepare("SELECT date, exercise_idx, set_idx, exercise_name, reps, weight_kg FROM session_set ORDER BY date, exercise_idx, set_idx"),
    db.prepare("SELECT date, body FROM brief"),
    db.prepare("SELECT id, date, title, minutes, distance_m FROM activity ORDER BY started_at"),
  ]);
  const out: HistoryWorkout[] = [];
  for (const a of activities.results as { id: string; date: string; title: string; minutes: number; distance_m: number | null }[]) {
    out.push({
      id: `watch:${a.id}`,
      date: a.date,
      title: a.title,
      source: "watch",
      exercises: [{ name: a.title, sets: [{ weight_kg: null, reps: null, seconds: Math.round(a.minutes * 60), distance_m: a.distance_m }] }],
    });
  }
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
export const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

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

const ACTIVITY_TITLE: Record<string, string> = {
  running: "Run",
  running_treadmill: "Treadmill run",
  walking: "Walk",
  hiking: "Hike",
  biking: "Ride",
  badminton: "Badminton",
  yoga: "Yoga",
  strength_training: "Strength session",
  swimming_pool: "Swim",
};
type IncomingActivity = { id?: unknown; type?: unknown; title?: unknown; started_at?: unknown; ended_at?: unknown; distance_m?: unknown; source?: unknown };
export type CleanActivity = { id: string; date: string; type: string; title: string; started_at: string; minutes: number; distance_m: number | null; source: string | null };

/** Checks one session sent by the phone. Returns it cleaned, or null if it cannot be trusted. */
export function cleanActivity(a: IncomingActivity, now: number, dateOf: (at: Date) => string): CleanActivity | null {
  if (typeof a.id !== "string" || !a.id || a.id.length > 100) return null;
  if (typeof a.type !== "string" || !/^[a-z_]{1,40}$/.test(a.type)) return null;
  const start = typeof a.started_at === "string" ? Date.parse(a.started_at) : NaN;
  const end = typeof a.ended_at === "string" ? Date.parse(a.ended_at) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > now) return null;
  const minutes = Math.round(((end - start) / 60_000) * 10) / 10;
  // Under three minutes is an accidental start; over a day is a watch left running.
  if (minutes < 3 || minutes > 24 * 60) return null;
  const distance = typeof a.distance_m === "number" && a.distance_m > 0 && a.distance_m < 300_000 ? Math.round(a.distance_m) : null;
  const given = typeof a.title === "string" ? a.title.trim().slice(0, 60) : "";
  const fallback = a.type.replace(/_/g, " ");
  return {
    id: a.id,
    date: dateOf(new Date(start)),
    type: a.type,
    title: given || ACTIVITY_TITLE[a.type] || fallback[0].toUpperCase() + fallback.slice(1),
    started_at: new Date(start).toISOString(),
    minutes,
    distance_m: distance,
    source: typeof a.source === "string" ? a.source.slice(0, 80) : null,
  };
}

/** Words in a planned exercise's name that a watch session of each type can stand for. */
const PLANNED_WORDS: Record<string, RegExp> = {
  running: /\b(run|running|jog|jogging|intervals?|tempo)\b/i,
  running_treadmill: /\b(run|running|jog|jogging|treadmill|intervals?|tempo)\b/i,
  walking: /\b(walk|walking)\b/i,
  hiking: /\b(walk|walking|hike)\b/i,
  biking: /\b(bike|biking|cycle|cycling|ride)\b/i,
  badminton: /\bbadminton\b/i,
  yoga: /\b(yoga|mobility|stretch|stretching)\b/i,
  swimming_pool: /\b(swim|swimming)\b/i,
};

/**
 * Which planned exercise a watch session ticks off: the first one of a matching kind that has
 * no set ticked yet. A warm-up is never matched, so a real run is not spent on "Warm-up: easy jog".
 * Returns its position in the plan, or null.
 */
export function matchPlanned(type: string, planned: { name: string }[], ticked: Set<number>): number | null {
  const words = PLANNED_WORDS[type];
  if (!words) return null;
  const at = planned.findIndex((e, i) => !ticked.has(i) && words.test(e.name) && !/warm[- ]?up|cool[- ]?down/i.test(e.name));
  return at === -1 ? null : at;
}

export function historyRoutes(deps: { dateOf: (at: Date) => string; today: () => string }) {
  const app = new Hono<{ Bindings: Env }>();

  // The phone sends what the watch recorded. Sending the same session again updates it.
  app.put("/activities", async (c) => {
    const body = await c.req.json<{ activities?: unknown }>().catch(() => null);
    if (!Array.isArray(body?.activities) || body.activities.length > 100) return c.json({ error: "Send up to 100 activities." }, 400);
    const clean = (body.activities as IncomingActivity[])
      .map((a) => (a && typeof a === "object" ? cleanActivity(a, Date.now(), deps.dateOf) : null))
      .filter((a): a is CleanActivity => a !== null);
    // Only a session seen for the first time ticks the plan, so a tick the person removes by hand stays removed.
    const known = clean.length
      ? await c.env.DB.prepare(`SELECT id FROM activity WHERE id IN (${clean.map(() => "?").join(", ")})`)
          .bind(...clean.map((a) => a.id))
          .all<{ id: string }>()
      : { results: [] };
    const seen = new Set(known.results.map((r) => r.id));
    const fresh = clean.filter((a) => !seen.has(a.id));
    if (clean.length) {
      await c.env.DB.batch(
        clean.map((a) =>
          c.env.DB.prepare(
            `INSERT INTO activity (id, date, type, title, started_at, minutes, distance_m, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET date = excluded.date, type = excluded.type, title = excluded.title,
               started_at = excluded.started_at, minutes = excluded.minutes, distance_m = excluded.distance_m, source = excluded.source`,
          ).bind(a.id, a.date, a.type, a.title, a.started_at, a.minutes, a.distance_m, a.source),
        ),
      );
    }
    // A recorded run, walk or game ticks the matching item in that day's plan, so it counts
    // toward the day without being ticked by hand. Locked days are left as they are.
    let ticked = 0;
    for (const date of new Set(fresh.map((a) => a.date))) {
      if (isLocked(date, deps.today())) continue;
      const [briefRow, setRows] = await c.env.DB.batch([
        c.env.DB.prepare("SELECT body FROM brief WHERE date = ?").bind(date),
        c.env.DB.prepare("SELECT DISTINCT exercise_idx FROM session_set WHERE date = ?").bind(date),
      ]);
      const body = (briefRow.results[0] as { body: string } | undefined)?.body;
      if (!body) continue;
      const planned = (JSON.parse(body) as Brief).session.exercises;
      const done = new Set((setRows.results as { exercise_idx: number }[]).map((r) => r.exercise_idx));
      for (const { type } of fresh.filter((a) => a.date === date)) {
        const at = matchPlanned(type, planned, done);
        if (at === null) continue;
        await c.env.DB.batch(
          Array.from({ length: planned[at].sets }, (_, set) =>
            c.env.DB.prepare("INSERT OR IGNORE INTO session_set (date, exercise_idx, set_idx, exercise_name) VALUES (?, ?, ?, ?)").bind(date, at, set, planned[at].name),
          ),
        );
        done.add(at);
        ticked++;
      }
    }
    return c.json({ saved: clean.length, ignored: body.activities.length - clean.length, ticked });
  });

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
    const all = await loadWorkouts(c.env.DB);
    const workout = all.find((w) => w.id === c.req.param("id"));
    if (!workout) return c.json({ error: "No such workout." }, 404);
    const { sets, volume_kg } = summarise(workout);
    return c.json({ ...workout, sets, volume_kg, records: recordEvents(all).filter((r) => r.workout_id === workout.id) });
  });

  // Every exercise on record, most-trained first.
  app.get("/exercises", async (c) => {
    const by = new Map<string, { name: string; sessions: number; last_done: string }>();
    for (const w of await loadWorkouts(c.env.DB)) {
      if (w.source === "watch") continue;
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

  // The latest personal records, newest first, and how many there have been in all.
  app.get("/records", async (c) => {
    const events = recordEvents(await loadWorkouts(c.env.DB));
    return c.json({ total: events.length, records: events.slice(-30).reverse() });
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
