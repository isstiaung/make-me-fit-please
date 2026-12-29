// Past workouts and per-exercise progress, across the imported Hevy history and the sessions
// logged in this app.
import { Hono } from "hono";
import type { Brief } from "./brief";
import { exerciseById, loadCustoms, resolveId, type Customs, type ExerciseKind } from "./library";
import { keyOf } from "./names";
import { aimFor, type Aim } from "./progression";
import { distance, load as loadWords } from "./units";
import { recordEvents } from "./records";
import { isLocked, validDate } from "./status";
import { addDays } from "./streak";
import type { SessionExercise, SetType } from "./workouts";
import { say } from "./text";

export { keyOf };

type Env = { DB: D1Database };
export type StoredSet = {
  weight_kg: number | null;
  reps: number | null;
  seconds: number | null;
  distance_m?: number | null;
  /** Missing on imported sets and older ones, which count as normal sets. */
  set_type?: SetType;
  took_seconds?: number | null;
};
/** `id` is the library exercise it stands for, when known (see library.ts). */
export type HistoryExercise = { name: string; id?: string | null; sets: StoredSet[] };
/** hevy: imported. app: the day's planned session. extra: an extra workout here. watch: a run, walk or game recorded by their watch. */
export type HistoryWorkout = {
  id: string;
  date: string;
  title: string;
  source: "hevy" | "app" | "extra" | "watch";
  exercises: HistoryExercise[];
  /** Minutes from start to finish, when the app timed it. */
  minutes?: number | null;
};

type SetDbRow = {
  exercise_idx: number;
  set_idx: number;
  exercise_name: string;
  exercise_id: string | null;
  set_type: SetType | null;
  reps: number | null;
  weight_kg: number | null;
  seconds: number | null;
  distance_m: number | null;
  took_seconds: number | null;
};
const SET_COLUMNS = say.history.exerciseIdxSetIdxExercise;
type PackedSet = [number, number, string, string | null, SetType | null, number | null, number | null, number | null, number | null, number | null];
/** Every set of a workout as one row, so years of sets are quick to read: a row each took most of the request. */
const packedSets = (table: string, owner: string, where: string) => `SELECT ${owner} AS owner, json_group_array(json_array(${SET_COLUMNS})) AS sets FROM ${table} WHERE ${where} GROUP BY ${owner} ORDER BY ${owner}`;
const unpack = (sets: string): SetDbRow[] =>
  (JSON.parse(sets) as PackedSet[]).map(([exercise_idx, set_idx, exercise_name, exercise_id, set_type, reps, weight_kg, seconds, distance_m, took_seconds]) => ({
    exercise_idx, set_idx, exercise_name, exercise_id, set_type, reps, weight_kg, seconds, distance_m, took_seconds,
  }));

const minutesBetween = (start: string | null, end: string | null) =>
  start && end ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 60_000)) : null;

/** A workout's sets grouped into exercises in the order they were done. */
function groupSets(rows: SetDbRow[]): HistoryExercise[] {
  const byIdx = new Map<number, HistoryExercise>();
  for (const r of [...rows].sort((a, b) => a.exercise_idx - b.exercise_idx || a.set_idx - b.set_idx)) {
    const e = byIdx.get(r.exercise_idx) ?? { name: r.exercise_name, id: r.exercise_id, sets: [] };
    e.sets.push({
      weight_kg: r.weight_kg,
      reps: r.reps,
      seconds: r.seconds,
      distance_m: r.distance_m,
      set_type: r.set_type ?? "normal",
      took_seconds: r.took_seconds,
    });
    byIdx.set(r.exercise_idx, e);
  }
  return [...byIdx.values()];
}

/** Every workout on record with its sets, oldest first. `since` leaves out those before that date. */
export async function loadWorkouts(db: D1Database, since = ""): Promise<HistoryWorkout[]> {
  const [hevy, sets, briefs, activities, extras, extraSets, days] = await db.batch([
    // The import has no time of day, so two workouts on one date keep the order they were stored in.
    db.prepare("SELECT id, date, title, exercises FROM hevy_workout WHERE date >= ? ORDER BY date, rowid").bind(since),
    db.prepare(packedSets("session_set", "date", "date >= ?")).bind(since),
    db.prepare("SELECT date, json_extract(body, '$.session.title') AS title FROM brief WHERE date >= ?").bind(since),
    db.prepare("SELECT id, date, title, minutes, distance_m FROM activity WHERE date >= ? ORDER BY started_at").bind(since),
    db.prepare("SELECT id, date, title, started_at, finished_at FROM extra_workout WHERE date >= ? ORDER BY date, created_at").bind(since),
    db.prepare(packedSets("extra_set", "workout_id", "workout_id IN (SELECT id FROM extra_workout WHERE date >= ?)")).bind(since),
    db.prepare("SELECT date, session_started_at, session_finished_at FROM day WHERE session_started_at IS NOT NULL AND date >= ?").bind(since),
  ]);
  const out: HistoryWorkout[] = [];
  for (const a of activities.results as { id: string; date: string; title: string; minutes: number; distance_m: number | null }[]) {
    out.push({
      id: `watch:${a.id}`,
      date: a.date,
      title: a.title,
      source: "watch",
      exercises: [{ name: a.title, sets: [{ weight_kg: null, reps: null, seconds: Math.round(a.minutes * 60), distance_m: a.distance_m }] }],
      minutes: Math.round(a.minutes),
    });
  }
  for (const row of hevy.results as { id: string; date: string; title: string | null; exercises: string }[]) {
    out.push({
      id: `hevy:${row.id}`,
      date: row.date,
      title: row.title ?? say.history.workout,
      source: "hevy",
      exercises: (JSON.parse(row.exercises) as HistoryExercise[]).filter((e) => e.sets.length),
    });
  }
  const titleBy = new Map(
    (briefs.results as { date: string; title: string }[]).map((r) => [r.date, r.title]),
  );
  const timedBy = new Map(
    (days.results as { date: string; session_started_at: string; session_finished_at: string | null }[]).map((r) => [r.date, minutesBetween(r.session_started_at, r.session_finished_at)]),
  );
  // A run or walk the watch recorded also ticks the plan's item with an empty set; that day is
  // already listed as the watch's workout, so the tick alone is not listed (or counted) again.
  const watchDates = new Set((activities.results as { date: string }[]).map((a) => a.date));
  const blank = (r: SetDbRow) => r.weight_kg == null && r.reps == null && r.seconds == null && r.distance_m == null;
  for (const { owner: date, sets: packed } of sets.results as { owner: string; sets: string }[]) {
    const rows = unpack(packed);
    if (watchDates.has(date) && rows.every(blank)) continue;
    out.push({ id: `app:${date}`, date, title: titleBy.get(date) ?? say.history.session, source: "app", exercises: groupSets(rows), minutes: timedBy.get(date) ?? null });
  }
  const extraRows = new Map((extraSets.results as { owner: string; sets: string }[]).map((r) => [r.owner, unpack(r.sets)]));
  for (const w of extras.results as { id: string; date: string; title: string; started_at: string | null; finished_at: string | null }[]) {
    const rows = extraRows.get(w.id);
    if (!rows?.length) continue;
    out.push({ id: `extra:${w.id}`, date: w.date, title: w.title, source: "extra", exercises: groupSets(rows), minutes: minutesBetween(w.started_at, w.finished_at) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The one name an exercise goes by in history, so "Push Up" from Hevy and "Push-ups" logged
 * here are the same exercise: its library id when known, else its folded name.
 */
export const identityOf = (e: { name: string; id?: string | null }, customs?: Customs): string => resolveId(e.name, e.id, customs) ?? `name:${keyOf(e.name)}`;

/** Sets that count for bests and charts: warm-up sets do not. */
export const working = <T extends { set_type?: SetType }>(sets: T[]) => sets.filter((s) => s.set_type !== "warmup");

/**
 * What the person did the last time the person did each exercise, before `before` (a workout id to leave out
 * and a date not to look past): the date and its working sets, or null. Looked up by identity,
 * so Hevy history counts.
 */
export function lastTimes(workouts: HistoryWorkout[], exercises: Pick<SessionExercise, "name" | "id">[], date: string, skipId: string, customs?: Customs) {
  const wanted = exercises.map((e) => identityOf(e, customs));
  const found = new Map<string, { date: string; sets: StoredSet[] }>();
  for (let i = workouts.length - 1; i >= 0 && found.size < new Set(wanted).size; i--) {
    const w = workouts[i];
    if (w.date > date || w.id === skipId || w.source === "watch") continue;
    for (const e of w.exercises) {
      const key = identityOf(e, customs);
      if (!wanted.includes(key) || found.has(key)) continue;
      const sets = w.exercises.filter((x) => identityOf(x, customs) === key).flatMap((x) => x.sets);
      found.set(key, { date: w.date, sets });
    }
  }
  return wanted.map((key) => found.get(key) ?? null);
}

/**
 * The same, read from the database. A workout asks for it at every set, and nearly every exercise was
 * done in the last two months, so the years before are read only when one is missing.
 */
export async function lastDone(db: D1Database, exercises: Pick<SessionExercise, "name" | "id">[], date: string, skipId: string, customs?: Customs) {
  if (!exercises.length) return [];
  const recent = lastTimes(await loadWorkouts(db, addDays(date, -60)), exercises, date, skipId, customs);
  return recent.every(Boolean) ? recent : lastTimes(await loadWorkouts(db), exercises, date, skipId, customs);
}

/**
 * What to aim for on each exercise, from its last time (`lastTimes`): working sets only, and a
 * hold builds on its seconds the way everything else builds on reps. The workout screen and
 * the coach's note both use this, so they never disagree.
 */
export function aimsFrom(
  exercises: { sets: number; target: string; add_kg?: number; kind?: ExerciseKind; types?: SetType[] }[],
  last: ({ date: string; sets: StoredSet[] } | null)[],
): (Aim | null)[] {
  return exercises.map((e, i) => {
    const before = last[i];
    if (!before) return null;
    const sets = working(before.sets).map((s) => ({ reps: e.kind === "duration" ? s.seconds : s.reps, weight_kg: s.weight_kg }));
    // The warm-ups an exercise plans are not sets the person has to match, so they are not asked for here either.
    const asked = e.sets - (e.types ?? []).slice(0, e.sets).filter((t) => t === "warmup").length;
    return sets.length ? aimFor({ ...e, sets: asked }, { date: before.date, sets }) : null;
  });
}

/** One set in words for the coach: "60kg x 5", "45 sec", "12", or "done" when no number was logged. */
function setWords(s: StoredSet): string {
  const load = [s.weight_kg != null ? loadWords(s.weight_kg) : null, s.reps != null ? `${s.reps}` : null].filter(Boolean).join(" x ");
  if (load) return load;
  const time = s.seconds != null ? (s.seconds >= 120 ? say.history.min(Math.round(s.seconds / 60)) : say.history.sec(s.seconds)) : null;
  return [time, s.distance_m ? distance(s.distance_m) : null].filter(Boolean).join(", ") || "done";
}

export type DayTraining = {
  /** The day's planned session as logged, exercise by exercise. */
  logged: string[];
  /** Everything the person did besides the plan: extra workouts here and any imported from Hevy. */
  extra: string[];
};

/** What the person trained on each day from `from` to `to`, in words for the coach. Warm-up sets are left out, as they are from every count. */
export function trainingByDay(workouts: HistoryWorkout[], from: string, to: string): Map<string, DayTraining> {
  const out = new Map<string, DayTraining>();
  for (const w of workouts) {
    if (w.date < from || w.date > to || w.source === "watch") continue;
    const lines = w.exercises.flatMap((e) => {
      const sets = working(e.sets);
      return sets.length ? [{ n: sets.length, text: `${e.name}: ${sets.map(setWords).join(", ")}` }] : [];
    });
    if (!lines.length) continue;
    const day = out.get(w.date) ?? { logged: [], extra: [] };
    if (w.source === "app") day.logged.push(...lines.map((l) => l.text));
    else {
      const n = lines.reduce((sum, l) => sum + l.n, 0);
      day.extra.push(say.history.titleAndNAndLines({ title: w.title, n, lines: lines.map((l) => l.text).join("; ") }));
    }
    out.set(w.date, day);
  }
  return out;
}

export const volumeOf = (sets: StoredSet[]) => working(sets).reduce((kg, s) => kg + (s.weight_kg ?? 0) * (s.reps ?? 0), 0);

/** One line about a workout, for lists, the calendar and lifetime totals. */
export function summarise(w: HistoryWorkout) {
  const sets = w.exercises.flatMap((e) => e.sets);
  return { id: w.id, date: w.date, title: w.title, source: w.source, exercises: w.exercises.length, sets: sets.length, volume_kg: Math.round(volumeOf(sets)) };
}
export type WorkoutSummary = ReturnType<typeof summarise>;

/**
 * The heaviest single the person could likely lift, from their best loaded set (Epley: weight x (1 + reps / 30)).
 * Only sets of 1 to 12 reps are used; higher reps say little about a single. Null when none are loaded.
 */
export function bestOneRepMax(sets: StoredSet[]): number | null {
  const estimates = working(sets)
    .filter((s) => s.weight_kg && s.reps && s.reps >= 1 && s.reps <= 12)
    .map((s) => (s.reps === 1 ? s.weight_kg! : s.weight_kg! * (1 + s.reps! / 30)));
  return estimates.length ? Math.round(Math.max(...estimates) * 10) / 10 : null;
}

/** The set that counts as the best of a session: heaviest, then most reps, then longest. */
export function bestSet(sets: StoredSet[]): StoredSet | null {
  const score = (s: StoredSet) => (s.weight_kg ?? 0) * 1000 + (s.reps ?? 0) + (s.seconds ?? 0) / 1000;
  return sets.length ? [...sets].sort((a, b) => score(b) - score(a))[0] : null;
}


/** One exercise over time: a point per session it appeared in. */
export function exerciseSeries(workouts: HistoryWorkout[], name: string, id?: string | null, customs?: Customs) {
  const wanted = identityOf({ name, id }, customs);
  const points = [];
  for (const w of workouts) {
    if (w.source === "watch") continue;
    const sets = working(w.exercises.filter((e) => identityOf(e, customs) === wanted).flatMap((e) => e.sets));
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
      e1rm_kg: bestOneRepMax(sets),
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
  running: say.history.run,
  running_treadmill: say.history.treadmillRun,
  walking: say.history.walk,
  hiking: say.history.hike,
  biking: say.history.ride,
  badminton: say.history.badminton,
  yoga: say.history.yoga,
  strength_training: say.history.strengthSession,
  swimming_pool: say.history.swim,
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

/** Words in a planned item's name that a watch session of each type can stand for. */
const PLANNED_WORDS: Record<string, RegExp> = {
  running: /\b(run|running|jog|jogging)\b/i,
  running_treadmill: /\b(run|running|jog|jogging|treadmill)\b/i,
  walking: /\b(walk|walking)\b/i,
  hiking: /\b(walk|walking|hike)\b/i,
  biking: /\b(bike|biking|cycle|cycling|ride)\b/i,
  badminton: /\bbadminton\b/i,
  yoga: /\b(yoga|mobility)\b/i,
  swimming_pool: /\b(swim|swimming)\b/i,
};
/** Strength moves that happen to contain one of those words, and the warm-up, which a real session must not be spent on. */
const NOT_CARDIO = /warm[- ]?up|cool[- ]?down|lunge|farmer|carry|bear|crab|duck|squat|press|push|pull|curl|raise|plank|deadlift/i;

/**
 * Which planned item a watch session ticks off: the first of a matching kind that has no set
 * ticked yet. Only an item planned as a single set can match, which is how the coach writes a
 * run or a walk; "Walking lunges, 3 sets" is strength and never matches. Returns its position
 * in the plan, or null.
 */
export function matchPlanned(type: string, planned: { name: string; sets: number }[], ticked: Set<number>): number | null {
  const words = PLANNED_WORDS[type];
  if (!words) return null;
  const at = planned.findIndex((e, i) => !ticked.has(i) && e.sets === 1 && words.test(e.name) && !NOT_CARDIO.test(e.name));
  return at === -1 ? null : at;
}

/**
 * Lets the watch sessions of one day tick the matching items in that day's plan. Each session
 * is applied at most once (`applied`), whenever it first finds a plan to match: when it
 * arrives, or later when the plan is written. A tick the person then removes by hand stays removed.
 * Returns how many sessions ticked something. A locked day or a day with no plan is left alone.
 */
export async function applyActivities(db: D1Database, date: string, today: string): Promise<number> {
  if (isLocked(date, today)) return 0;
  const [briefRow, setRows, waiting] = await db.batch([
    db.prepare("SELECT body FROM brief WHERE date = ?").bind(date),
    db.prepare("SELECT DISTINCT exercise_idx FROM session_set WHERE date = ?").bind(date),
    db.prepare("SELECT id, type FROM activity WHERE date = ? AND applied = 0 ORDER BY started_at").bind(date),
  ]);
  const body = (briefRow.results[0] as { body: string } | undefined)?.body;
  if (!body) return 0;
  const planned = (JSON.parse(body) as Brief).session.exercises;
  const done = new Set((setRows.results as { exercise_idx: number }[]).map((r) => r.exercise_idx));
  let ticked = 0;
  for (const { id, type } of waiting.results as { id: string; type: string }[]) {
    const at = matchPlanned(type, planned, done);
    if (at === null) continue;
    // The tick and the mark that it has been applied are written together.
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO session_set (date, exercise_idx, set_idx, exercise_name) VALUES (?, ?, 0, ?)").bind(date, at, planned[at].name),
      db.prepare("UPDATE activity SET applied = 1 WHERE id = ?").bind(id),
    ]);
    done.add(at);
    ticked++;
  }
  return ticked;
}

export function historyRoutes(deps: { dateOf: (at: Date) => string; today: () => string }) {
  const app = new Hono<{ Bindings: Env }>();

  // The phone sends what the watch recorded. Sending the same session again updates it.
  app.put("/activities", async (c) => {
    const body = await c.req.json<{ activities?: unknown }>().catch(() => null);
    if (!Array.isArray(body?.activities) || body.activities.length > 100) return c.json({ error: say.history.sendUpTo100Activities }, 400);
    const clean = (body.activities as IncomingActivity[])
      .map((a) => (a && typeof a === "object" ? cleanActivity(a, Date.now(), deps.dateOf) : null))
      .filter((a): a is CleanActivity => a !== null);
    const known = clean.length
      ? await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM activity WHERE id IN (${clean.map(() => "?").join(", ")})`)
          .bind(...clean.map((a) => a.id))
          .first<{ n: number }>()
      : { n: 0 };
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
    // toward the day without being ticked by hand.
    let ticked = 0;
    for (const date of new Set(clean.map((a) => a.date))) ticked += await applyActivities(c.env.DB, date, deps.today());
    // `added` is how many had not been seen before, so the app knows whether anything changed.
    return c.json({ saved: clean.length, added: clean.length - (known?.n ?? 0), ignored: body.activities.length - clean.length, ticked });
  });

  // Newest first. A line per workout is small, so the app asks for the whole list at once;
  // `limit` and `before` are there for anything that wants a page.
  app.get("/workouts", async (c) => {
    const limit = Math.max(1, Math.min(Math.floor(Number(c.req.query("limit") ?? 2000)) || 2000, 2000));
    const before = c.req.query("before");
    if (before !== undefined && !validDate(before)) return c.json({ error: say.common.badDate }, 400);
    const all = (await loadWorkouts(c.env.DB)).reverse();
    const from = before ? all.filter((w) => w.date < before) : all;
    // A page never ends part-way through a date, so paging by date cannot skip a workout.
    let end = Math.min(limit, from.length);
    while (end > 0 && end < from.length && from[end].date === from[end - 1].date) end++;
    const page = from.slice(0, end);
    return c.json({
      total: all.length,
      workouts: page.map(summarise),
      // Pass this back as `before` for the next page; null when there is no more.
      next_before: from.length > end ? page[page.length - 1].date : null,
    });
  });

  app.get("/workouts/:id", async (c) => {
    const all = await loadWorkouts(c.env.DB);
    const workout = all.find((w) => w.id === c.req.param("id"));
    if (!workout) return c.json({ error: say.history.noSuchWorkout }, 404);
    const { sets, volume_kg } = summarise(workout);
    return c.json({ ...workout, sets, volume_kg, records: recordEvents(all, await loadCustoms(c.env.DB)).filter((r) => r.workout_id === workout.id) });
  });

  // Every exercise on record, most-trained first, with the library entry it stands for.
  app.get("/exercises", async (c) => {
    const customs = await loadCustoms(c.env.DB);
    const by = new Map<string, { name: string; id: string | null; sessions: number; last_done: string }>();
    for (const w of await loadWorkouts(c.env.DB)) {
      if (w.source === "watch") continue;
      for (const key of new Set(w.exercises.map((e) => identityOf(e, customs)))) {
        const entry = by.get(key) ?? { name: w.exercises.find((e) => identityOf(e, customs) === key)!.name, id: key.startsWith("name:") ? null : key, sessions: 0, last_done: w.date };
        entry.sessions++;
        entry.last_done = w.date;
        // The latest name the person used for it.
        entry.name = w.exercises.find((e) => identityOf(e, customs) === key)!.name;
        by.set(key, entry);
      }
    }
    return c.json({ exercises: [...by.values()].map((e) => ({ ...e, name: exerciseById(e.id, customs)?.name ?? e.name })).sort((a, b) => b.sessions - a.sessions) });
  });

  // The latest personal records, newest first, and how many there have been in all.
  app.get("/records", async (c) => {
    const events = recordEvents(await loadWorkouts(c.env.DB), await loadCustoms(c.env.DB));
    return c.json({ total: events.length, records: events.slice(-30).reverse() });
  });

  // One exercise over time, by library id or by name.
  app.get("/exercise", async (c) => {
    const name = c.req.query("name")?.trim() ?? "";
    const id = c.req.query("id")?.trim() || null;
    if (!name && !id) return c.json({ error: say.history.nameOrIdIsRequired }, 400);
    const customs = await loadCustoms(c.env.DB);
    const series = exerciseSeries(await loadWorkouts(c.env.DB), name || exerciseById(id, customs)?.name || "", id, customs);
    return c.json(series);
  });

  return app;
}
