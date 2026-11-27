import { Hono } from "hono";

type Env = { DB: D1Database; HEVY_API_KEY?: string };

const BASE = "https://api.hevyapp.com/v1";
const PAGE_SIZE = 10; // the largest page Hevy allows
const PAGES_PER_CALL = 30; // stays under the Worker's limit on outgoing requests

type HevySet = { type?: string; weight_kg?: number | null; reps?: number | null; duration_seconds?: number | null; distance_meters?: number | null };
type HevyWorkout = { id: string; title?: string; start_time?: string; exercises?: { title?: string; sets?: HevySet[] }[] };

async function hevy<T>(key: string, path: string): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { headers: { "api-key": key, accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`Hevy answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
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
  s.weight_kg && s.reps ? `${Math.round(s.weight_kg * 2) / 2}kg x ${s.reps}` : s.reps ? `${s.reps} reps` : s.seconds ? `${s.seconds}s` : "done";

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
  if (!c.env.HEVY_API_KEY) return c.json({ error: "No Hevy key is set." }, 503);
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
  if (!c.env.HEVY_API_KEY) return c.json({ error: "No Hevy key is set." }, 503);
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
              // The calendar day where the person is, not in UTC: a 05:00 workout belongs to that morning.
              new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(w.start_time!)),
              w.title ?? null,
              JSON.stringify(
                (w.exercises ?? []).map((ex) => ({
                  name: ex.title ?? "Unknown",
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
