// The fasting timer: the person starts a fast, picks a goal, and ends it when the person eats. Each fast is a
// row; at most one runs at a time. Fasting is separate from the day: it never changes closing,
// the streak or the stake.
import { Hono } from "hono";

type Env = { DB: D1Database };
type Deps = { now: () => number };

export type Fast = { id: number; started_at: string; ended_at: string | null; goal_hours: number };

export const GOAL_MIN = 10;
export const GOAL_MAX = 72;
/** A start can be set up to two days back, for a fast begun before the person opened the app. */
const BACK_LIMIT_MS = 48 * 3600_000;
/** Longer than a week is a timer left running, not a fast. */
const LONGEST_MS = 7 * 24 * 3600_000;
const DEFAULT_GOAL = 16;

export const hoursOf = (f: Pick<Fast, "started_at" | "ended_at">, now: number) =>
  Math.max(0, ((f.ended_at ? Date.parse(f.ended_at) : now) - Date.parse(f.started_at)) / 3600_000);

const goalOk = (g: unknown): g is number => typeof g === "number" && Number.isFinite(g) && g >= GOAL_MIN && g <= GOAL_MAX;
/** A time with its zone ("Z" or "+05:30"), so it is never read in the server's own zone. */
const iso = (v: unknown): number | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;

/** Checks a fast's times. Returns a sentence saying what is wrong, or null. */
export function timesProblem(start: number, end: number | null, now: number, editing: boolean): string | null {
  if (start > now + 60_000) return "A fast cannot start in the future.";
  if (!editing && start < now - BACK_LIMIT_MS) return "A fast can be started up to two days back.";
  if (end == null && start < now - LONGEST_MS) return "A running fast can go back a week at most.";
  if (end != null) {
    if (end > now + 60_000) return "A fast cannot end in the future.";
    if (end <= start) return "The end has to come after the start.";
    if (end - start > LONGEST_MS) return "A fast can be up to a week long.";
  }
  return null;
}

/** What the timer shows: the running fast, the last fasts, and a few numbers over them. */
export function fastingView(rows: Fast[], now: number) {
  const current = rows.find((f) => f.ended_at == null) ?? null;
  const done = rows.filter((f) => f.ended_at != null).sort((a, b) => b.started_at.localeCompare(a.started_at));
  const week = done.filter((f) => Date.parse(f.ended_at!) > now - 7 * 24 * 3600_000);
  const hours = (f: Fast) => Math.round(hoursOf(f, now) * 10) / 10;
  return {
    current: current ? { ...current, hours: hours(current) } : null,
    recent: done.slice(0, 14).map((f) => ({ ...f, hours: hours(f), reached: hoursOf(f, now) >= f.goal_hours })),
    /** The goal a new fast starts with: the last one's. */
    next_goal: (current ?? done[0])?.goal_hours ?? DEFAULT_GOAL,
    week: {
      fasts: week.length,
      reached: week.filter((f) => hoursOf(f, now) >= f.goal_hours).length,
      average_hours: week.length ? Math.round((week.reduce((n, f) => n + hoursOf(f, now), 0) / week.length) * 10) / 10 : null,
    },
    longest_hours: done.length ? Math.round(Math.max(...done.map((f) => hoursOf(f, now))) * 10) / 10 : null,
  };
}
export type FastingView = ReturnType<typeof fastingView>;

export async function loadFasts(db: D1Database, limit = 60): Promise<Fast[]> {
  const rows = await db.prepare("SELECT id, started_at, ended_at, goal_hours FROM fast ORDER BY started_at DESC LIMIT ?").bind(limit).all<Fast>();
  return rows.results;
}

/** The fast running now, for the day's data, so its goal reminder is kept in step with the rest. */
export async function runningFast(db: D1Database): Promise<Pick<Fast, "id" | "started_at" | "goal_hours"> | null> {
  return (await db.prepare("SELECT id, started_at, goal_hours FROM fast WHERE ended_at IS NULL LIMIT 1").first<Fast>()) ?? null;
}

export function fastingRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();
  const reply = async (db: D1Database) => fastingView(await loadFasts(db), deps.now());

  app.get("/fasts", async (c) => c.json(await reply(c.env.DB)));

  // Starts a fast, now or at a time the person gives (up to two days back).
  app.post("/fasts", async (c) => {
    const body = await c.req.json<{ started_at?: unknown; goal_hours?: unknown }>().catch(() => null);
    const now = deps.now();
    const start = body?.started_at === undefined ? now : iso(body.started_at);
    if (start == null) return c.json({ error: "Give the start as a time." }, 400);
    if (!goalOk(body?.goal_hours)) return c.json({ error: `The goal must be ${GOAL_MIN} to ${GOAL_MAX} hours.` }, 400);
    const problem = timesProblem(start, null, now, false);
    if (problem) return c.json({ error: problem }, 400);
    const last = await c.env.DB.prepare("SELECT MAX(ended_at) AS ended FROM fast WHERE ended_at IS NOT NULL").first<{ ended: string | null }>();
    if (last?.ended && start < Date.parse(last.ended)) return c.json({ error: "A fast cannot start before the last one ended." }, 400);
    const result = await c.env.DB.prepare("INSERT OR IGNORE INTO fast (started_at, goal_hours) VALUES (?, ?)")
      .bind(new Date(start).toISOString(), Math.round(body!.goal_hours as number))
      .run();
    if (!result.meta.changes) return c.json({ error: "A fast is already running. End it first.", ...(await reply(c.env.DB)) }, 409);
    return c.json(await reply(c.env.DB));
  });

  // Ends the running fast, now or at a time the person gives.
  app.post("/fasts/:id/end", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json<{ ended_at?: unknown }>().catch(() => ({}) as { ended_at?: unknown });
    const row = await c.env.DB.prepare("SELECT id, started_at, ended_at, goal_hours FROM fast WHERE id = ?").bind(id).first<Fast>();
    if (!row) return c.json({ error: "No such fast." }, 404);
    if (row.ended_at) return c.json(await reply(c.env.DB));
    const now = deps.now();
    // Ending now a fast left running for over a week ends it at the week, so it can always be ended.
    const end = body?.ended_at === undefined ? Math.min(now, Date.parse(row.started_at) + LONGEST_MS) : iso(body.ended_at);
    if (end == null) return c.json({ error: "Give the end as a time." }, 400);
    const problem = timesProblem(Date.parse(row.started_at), end, now, true);
    if (problem) return c.json({ error: problem }, 400);
    await c.env.DB.prepare("UPDATE fast SET ended_at = ? WHERE id = ? AND ended_at IS NULL").bind(new Date(end).toISOString(), id).run();
    return c.json(await reply(c.env.DB));
  });

  // Corrects a fast: its start, its end (an ended fast only) or its goal.
  app.patch("/fasts/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json<{ started_at?: unknown; ended_at?: unknown; goal_hours?: unknown }>().catch(() => null);
    const row = await c.env.DB.prepare("SELECT id, started_at, ended_at, goal_hours FROM fast WHERE id = ?").bind(id).first<Fast>();
    if (!row) return c.json({ error: "No such fast." }, 404);
    if (!body) return c.json({ error: "Say what to change." }, 400);
    const start = body.started_at === undefined ? Date.parse(row.started_at) : iso(body.started_at);
    const end = body.ended_at === undefined ? (row.ended_at ? Date.parse(row.ended_at) : null) : iso(body.ended_at);
    if (start == null || (body.ended_at !== undefined && end == null)) return c.json({ error: "Give times as times." }, 400);
    if (body.ended_at !== undefined && !row.ended_at) return c.json({ error: "End the fast to set its end." }, 400);
    if (body.goal_hours !== undefined && !goalOk(body.goal_hours)) return c.json({ error: `The goal must be ${GOAL_MIN} to ${GOAL_MAX} hours.` }, 400);
    const problem = timesProblem(start, end, deps.now(), true);
    if (problem) return c.json({ error: problem }, 400);
    // The end is written only when it is being corrected, so a fast ended meanwhile stays ended.
    await c.env.DB.prepare("UPDATE fast SET started_at = ?, ended_at = CASE WHEN ? THEN ? ELSE ended_at END, goal_hours = ? WHERE id = ?")
      .bind(
        new Date(start).toISOString(),
        body.ended_at !== undefined ? 1 : 0,
        end == null ? null : new Date(end).toISOString(),
        body.goal_hours === undefined ? row.goal_hours : Math.round(body.goal_hours as number),
        id,
      )
      .run();
    return c.json(await reply(c.env.DB));
  });

  app.delete("/fasts/:id", async (c) => {
    await c.env.DB.prepare("DELETE FROM fast WHERE id = ?").bind(Number(c.req.param("id"))).run();
    return c.json(await reply(c.env.DB));
  });

  return app;
}
