import { distance, imperial } from "./units";
import { dateKey } from "./clock";
import { Hono } from "hono";
import type { PlannedExercise, PlannedSession } from "./config";
import { resolveId } from "./library";
import type { SetType } from "./workouts";
import { say } from "./text";

type Env = { DB: D1Database; HEVY_API_KEY?: string };

const BASE = "https://api.hevyapp.com/v1";
export const PAGE_SIZE = 10; // the largest page Hevy allows
const PAGES_PER_CALL = 30; // stays under the Worker's limit on outgoing requests

type HevySet = { type?: string; weight_kg?: number | null; reps?: number | null; duration_seconds?: number | null; distance_meters?: number | null };
type HevyWorkout = { id: string; title?: string; start_time?: string; exercises?: { title?: string; sets?: HevySet[] }[] };

export async function hevy<T>(key: string, path: string): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { headers: { "api-key": key, accept: "application/json" } });
  if (!response.ok) {
    throw new Error(say.hevy.hevyAnswered({ status: response.status, value: (await response.text()).slice(0, 200) }));
  }
  return response.json() as Promise<T>;
}

export type LiftSummary = {
  exercise: string;
  sessions: number;
  last_done: string;
  best: string;
  last: string;
};

const describeSet = (s: { weight_kg: number | null; reps: number | null; seconds: number | null }) =>
  s.weight_kg && s.reps ? say.hevy.kgX({ weightKg: Math.round(s.weight_kg * 2) / 2, reps: s.reps }) : s.reps ? say.hevy.reps(s.reps) : s.seconds ? `${s.seconds}s` : "done";

/** Per-exercise history from every imported workout: how often, when last, best set and last working set. */
async function rebuildSummary(db: D1Database) {
  const rows = await db.prepare("SELECT date, exercises FROM hevy_workout ORDER BY date").all<{ date: string; exercises: string }>();
  type Stored = { name: string; sets: { weight_kg: number | null; reps: number | null; seconds: number | null }[] };
  const by = new Map<string, { sessions: number; last_done: string; best: Stored["sets"][number] | null; last: Stored["sets"][number] | null }>();
  // Higher weight wins; with no weight, more reps, then longer holds.
  const score = (s: Stored["sets"][number]) => (s.weight_kg ?? 0) * 1000 + (s.reps ?? 0) + (s.seconds ?? 0) / 1000;
  for (const row of rows.results) {
    for (const ex of JSON.parse(row.exercises) as Stored[]) {
      if (!ex.sets.length) continue;
      const entry = by.get(ex.name) ?? { sessions: 0, last_done: row.date, best: null, last: null };
      entry.sessions++;
      entry.last_done = row.date;
      const top = [...ex.sets].sort((a, b) => score(b) - score(a))[0];
      entry.last = top;
      if (!entry.best || score(top) > score(entry.best)) entry.best = top;
      by.set(ex.name, entry);
    }
  }
  const lifts: LiftSummary[] = [...by]
    .map(([exercise, e]) => ({
      exercise,
      sessions: e.sessions,
      last_done: e.last_done,
      best: e.best ? describeSet(e.best) : "",
      last: e.last ? describeSet(e.last) : "",
    }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 40);
  const span = rows.results.length
    ? { first: rows.results[0].date, last: rows.results[rows.results.length - 1].date, workouts: rows.results.length }
    : null;
  await db
    .prepare("INSERT INTO summary (key, body) VALUES ('lifts', ?) ON CONFLICT (key) DO UPDATE SET body = excluded.body, updated_at = datetime('now')")
    .bind(JSON.stringify({ span, lifts }))
    .run();
  return { span, lifts };
}

export async function pastLifts(db: D1Database): Promise<unknown | null> {
  const row = await db.prepare("SELECT body FROM summary WHERE key = 'lifts'").first<{ body: string }>();
  return row ? JSON.parse(row.body) : null;
}

export const hevyRoutes = new Hono<{ Bindings: Env }>();

// Confirms the key works and says how much there is to import.
hevyRoutes.get("/hevy/status", async (c) => {
  if (!c.env.HEVY_API_KEY) return c.json({ error: say.hevy.noHevyKeyIsSet }, 503);
  try {
    const count = await hevy<{ workout_count: number }>(c.env.HEVY_API_KEY, "/workouts/count");
    const stored = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM hevy_workout").first<{ n: number }>();
    return c.json({ hevy_workouts: count.workout_count, imported: stored?.n ?? 0 });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

// Imports a batch of pages. Call again with the returned next_page until done is true.
hevyRoutes.post("/hevy/import", async (c) => {
  if (!c.env.HEVY_API_KEY) return c.json({ error: say.hevy.noHevyKeyIsSet }, 503);
  const start = Math.max(1, Number(c.req.query("page") ?? 1) || 1);
  let page = start;
  let pageCount = start;
  let imported = 0;
  try {
    for (; page < start + PAGES_PER_CALL && page <= pageCount; page++) {
      const data = await hevy<{ page_count: number; workouts: HevyWorkout[] }>(
        c.env.HEVY_API_KEY,
        `/workouts?page=${page}&pageSize=${PAGE_SIZE}`,
      );
      pageCount = data.page_count;
      const rows = data.workouts.filter((w) => w.id && w.start_time);
      if (rows.length) {
        await c.env.DB.batch(
          rows.map((w) =>
            c.env.DB.prepare(
              "INSERT INTO hevy_workout (id, date, title, exercises) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET date = excluded.date, title = excluded.title, exercises = excluded.exercises",
            ).bind(
              w.id,
              // The calendar day where the person lives, not in UTC: a 05:00 workout belongs to that morning.
              dateKey(new Date(w.start_time!)),
              w.title ?? null,
              JSON.stringify(
                (w.exercises ?? []).map((ex) => ({
                  name: ex.title ?? say.hevy.unknown,
                  sets: (ex.sets ?? [])
                    .filter((s) => s.type !== "warmup")
                    .map((s) => ({
                      weight_kg: s.weight_kg ?? null,
                      reps: s.reps ?? null,
                      seconds: s.duration_seconds ?? null,
                      distance_m: s.distance_meters ?? null,
                    })),
                })),
              ),
            ),
          ),
        );
        imported += rows.length;
      }
    }
  } catch (e) {
    return c.json({ error: (e as Error).message, imported, failed_page: page }, 502);
  }
  const done = page > pageCount;
  const summary = done ? await rebuildSummary(c.env.DB) : null;
  return c.json({ imported, next_page: done ? null : page, page_count: pageCount, done, span: summary?.span ?? null, exercises: summary?.lifts.length ?? null });
});

// Routines saved in Hevy.
type HevyRoutineSet = HevySet & { rep_range?: { start?: number | null; end?: number | null } | null };
export type HevyRoutine = {
  id: string;
  title?: string;
  folder_id?: number | null;
  exercises?: {
    title?: string;
    rest_seconds?: number | null;
    notes?: string | null;
    pinned_notes?: { text?: string }[] | null;
    sets?: HevyRoutineSet[];
  }[];
};

const HEVY_TYPE: Record<string, SetType> = { normal: "normal", warmup: "warmup", dropset: "drop", failure: "failure" };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const seconds = (s: number) => (s % 60 === 0 ? say.hevy.min(s / 60) : say.hevy.sec(s));

/** What a Hevy exercise aims for, from its working sets: "8-12 reps", "10 reps", "45 sec", "2 km". */
function targetOf(sets: HevyRoutineSet[]): string {
  const work = sets.filter((s) => s.type !== "warmup");
  const from = work.length ? work : sets;
  const range = from.find((s) => s.rep_range?.start != null && s.rep_range?.end != null)?.rep_range;
  if (range) return range.start === range.end ? say.hevy.reps2(range.start) : say.hevy.reps3({ start: range.start, end: range.end });
  const reps = from.map((s) => s.reps).filter((r): r is number => typeof r === "number" && r > 0);
  if (reps.length) {
    const lo = Math.min(...reps);
    const hi = Math.max(...reps);
    return lo === hi ? say.hevy.reps4(lo) : say.hevy.reps5({ lo, hi });
  }
  const secs = from.map((s) => s.duration_seconds).find((d): d is number => typeof d === "number" && d > 0);
  if (secs) return seconds(secs);
  const metres = from.map((s) => s.distance_meters).find((d): d is number => typeof d === "number" && d > 0);
  if (metres) return imperial() ? distance(metres) : metres >= 1000 ? say.hevy.km(Math.round(metres / 100) / 10) : `${metres} m`;
  return say.hevy.n812Reps;
}

/** Where a routine is done, from words in its own name or its folder's: gym unless it says home or park. */
function placeOf(...names: (string | null | undefined)[]): PlannedSession["place"] {
  const text = names.filter(Boolean).join(" ").toLowerCase();
  if (/\bhome\b/.test(text)) return "home";
  if (/\bpark\b|\boutdoor/.test(text)) return "park";
  return "gym";
}

/**
 * A Hevy routine as a routine here. Its key comes from Hevy's id, so importing again updates it
 * instead of adding a copy. Exercises are matched to the library by name (Hevy's names are in
 * exercise-names.json); one that is not matched keeps its Hevy name. Returns null for a routine
 * with no exercises. Weights are not copied: the aim for each exercise comes from history.
 */
export function routineFromHevy(r: HevyRoutine, folder?: string | null): PlannedSession | null {
  const exercises: PlannedExercise[] = (r.exercises ?? [])
    .filter((e) => (e.title ?? "").trim())
    .slice(0, 20)
    .map((e) => {
      const sets = (e.sets ?? []).slice(0, 15);
      const name = e.title!.trim().slice(0, 60);
      const id = resolveId(name);
      const types = sets.map((s) => HEVY_TYPE[s.type ?? "normal"] ?? "normal");
      const note = (e.pinned_notes?.length ? e.pinned_notes.map((n) => n.text ?? "").filter(Boolean).join(" ") : (e.notes ?? "")).trim().slice(0, 200);
      const timed = sets.some((s) => (s.duration_seconds ?? 0) > 0) && !sets.some((s) => (s.reps ?? 0) > 0);
      const far = sets.some((s) => (s.distance_meters ?? 0) > 0);
      return {
        name,
        sets: Math.max(1, sets.length),
        target: targetOf(sets),
        rest_seconds: clamp(Math.round(Number.isFinite(e.rest_seconds) ? (e.rest_seconds as number) : 90), 0, 600),
        note,
        ...(id ? { id } : {}),
        // Only when the library cannot say: an unmatched exercise logged by time or distance.
        ...(!id && far ? { kind: "cardio" as const } : !id && timed ? { kind: "duration" as const } : {}),
        ...(types.some((t) => t !== "normal") ? { types } : {}),
      };
    });
  if (!exercises.length) return null;
  const title = (r.title ?? "").trim().slice(0, 60) || say.hevy.hevyRoutine;
  const sets = exercises.reduce((n, e) => n + e.sets, 0);
  return {
    key: `h_${r.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toLowerCase()}`,
    title,
    place: placeOf(title, folder),
    minutes: clamp(Math.round((sets * 2.5) / 5) * 5, 10, 180),
    exercises,
  };
}

/** Every routine and folder in Hevy, a page of ten at a time. */
export async function fetchHevyRoutines(key: string): Promise<{ routine: HevyRoutine; folder: string | null }[]> {
  const folders = new Map<number, string>();
  for (let page = 1, count = 1; page <= count && page <= 20; page++) {
    const data = await hevy<{ page_count: number; routine_folders: { id: number; title: string }[] }>(key, `/routine_folders?page=${page}&pageSize=${PAGE_SIZE}`).catch(
      // Hevy answers 404 when there are no folders at all.
      (e: Error) => (/ 404/.test(e.message) ? { page_count: 0, routine_folders: [] } : Promise.reject(e)),
    );
    count = data.page_count;
    for (const f of data.routine_folders ?? []) folders.set(f.id, f.title);
  }
  const out: { routine: HevyRoutine; folder: string | null }[] = [];
  for (let page = 1, count = 1; page <= count && page <= 20; page++) {
    const data = await hevy<{ page_count: number; routines: HevyRoutine[] }>(key, `/routines?page=${page}&pageSize=${PAGE_SIZE}`).catch((e: Error) =>
      / 404/.test(e.message) ? { page_count: 0, routines: [] } : Promise.reject(e),
    );
    count = data.page_count;
    for (const r of data.routines ?? []) if (r?.id) out.push({ routine: r, folder: r.folder_id != null ? (folders.get(r.folder_id) ?? null) : null });
  }
  return out;
}
