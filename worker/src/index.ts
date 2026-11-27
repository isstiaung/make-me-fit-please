import Anthropic from "@anthropic-ai/sdk";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { writeBrief, type Brief } from "./brief";
import { estimateFood, RefusedError, type FoodImage } from "./claude";
import { renderPage, type PageDay } from "./page";
import { hevyRoutes, pastLifts } from "./hevy";
import { loadLedger, progressRoutes } from "./progress";
import {
  addDays,
  DAY_TYPES,
  MAX_FLOORS_PER_WEEK,
  standing,
  weekStart,
  type DayType,
} from "./streak";

type Env = {
  DB: D1Database;
  APP_TOKEN: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_AUTH_TOKEN?: string;
  /** Long random string in the link given to the accountability partner. */
  VIEW_TOKEN?: string;
  /** First day that counts. Earlier days are practice. */
  PROGRAM_START?: string;
  HEVY_API_KEY?: string;
};

// Read from configuration on every request; the same for all of them.
let programStart = "2026-12-10";

// The protein anchor from docs/03-training-food-supplements.md. One tap each.
const CHECKLIST = [
  { key: "protein_powder", label: "Protein powder", quantity: "1 scoop", protein_g: 24, kcal: 120 },
  { key: "eggs", label: "3 eggs", quantity: "3 whole eggs", protein_g: 18, kcal: 215 },
] as const;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type FoodRow = {
  id: number;
  date: string;
  description: string;
  quantity: string | null;
  kcal: number;
  protein_g: number;
  source: string;
  checklist_key: string | null;
  created_at: string;
};

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors());

app.use("*", async (c, next) => {
  if (c.env.PROGRAM_START && DATE_RE.test(c.env.PROGRAM_START)) programStart = c.env.PROGRAM_START;
  await next();
});

app.get("/", (c) => c.text("ok"));

// Read-only progress page for the accountability partner. The token in the link is the only key.
app.get("/r/:token", async (c) => {
  if (!c.env.VIEW_TOKEN || c.req.param("token") !== c.env.VIEW_TOKEN) return c.text("Not found", 404);
  const db = c.env.DB;
  const today = todayKey();
  const from = addDays(today, -13);
  const [types, days, food, briefs, sets, targets, firstWeight] = await db.batch([
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date >= ?").bind(programStart),
    db.prepare("SELECT date, weight_kg, day_type FROM day WHERE date >= ?").bind(from),
    db.prepare("SELECT date, SUM(protein_g) AS protein_g FROM food_entry WHERE date >= ? GROUP BY date").bind(from),
    db.prepare("SELECT date, body FROM brief WHERE date >= ?").bind(from),
    db.prepare("SELECT date, COUNT(*) AS n FROM session_set WHERE date >= ? GROUP BY date").bind(from),
    db.prepare("SELECT effective_from, protein_g FROM target_set ORDER BY effective_from"),
    db.prepare("SELECT weight_kg FROM day WHERE weight_kg IS NOT NULL ORDER BY date LIMIT 1"),
  ]);
  const typeMap = new Map((types.results as { date: string; day_type: DayType }[]).map((r) => [r.date, r.day_type]));
  const dayBy = new Map((days.results as { date: string; weight_kg: number | null }[]).map((r) => [r.date, r]));
  const foodBy = new Map((food.results as { date: string; protein_g: number }[]).map((r) => [r.date, r.protein_g]));
  const briefBy = new Map((briefs.results as { date: string; body: string }[]).map((r) => [r.date, JSON.parse(r.body) as Brief]));
  const setsBy = new Map((sets.results as { date: string; n: number }[]).map((r) => [r.date, r.n]));
  const targetRows = targets.results as { effective_from: string; protein_g: number }[];
  const targetFor = (d: string) =>
    [...targetRows].reverse().find((t) => t.effective_from <= d)?.protein_g ?? targetRows[0]?.protein_g ?? 120;
  const first = [...typeMap.keys()].sort()[0];

  const list: PageDay[] = [];
  for (let d = today; d >= from; d = addDays(d, -1)) {
    const brief = briefBy.get(d);
    list.push({
      date: d,
      day_type: typeMap.get(d) ?? null,
      practice: d < programStart,
      // Today can still be closed, and days before the person started are not misses.
      counted: first !== undefined && d >= first && d < today,
      weight_kg: dayBy.get(d)?.weight_kg ?? null,
      protein_g: Math.round(foodBy.get(d) ?? 0),
      protein_target: targetFor(d),
      sets_done: setsBy.get(d) ?? 0,
      sets_planned: brief ? brief.session.exercises.reduce((n, e) => n + e.sets, 0) : 0,
      session: brief?.session.title ?? null,
    });
  }
  const snapshot = await loadDay(db, today);
  const ledger = await loadLedger(db, today, programStart);
  const weeks = ledger.weeks.filter((w) => !w.settled);
  return c.html(
    renderPage({
      today,
      streak: snapshot.standing.streak,
      misses_in_a_row: snapshot.day_type ? 0 : snapshot.standing.misses_before_today,
      started: snapshot.standing.started,
      weight_avg_7d: snapshot.weight_avg_7d,
      weight_first: (firstWeight.results[0] as { weight_kg: number } | undefined)?.weight_kg ?? null,
      owed_inr: ledger.owed_inr,
      weeks,
      days: list,
      program_start: programStart,
    }),
    200,
    { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  );
});

app.use("/v1/*", async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  if (!c.env.APP_TOKEN || header !== `Bearer ${c.env.APP_TOKEN}`) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
});

app.use("/v1/day/:date/*", async (c, next) => {
  if (!DATE_RE.test(c.req.param("date"))) return c.json({ error: "bad date" }, 400);
  await next();
});

type SetRow = { exercise_idx: number; set_idx: number; reps: number | null; weight_kg: number | null };

// A full day needs this share of the planned sets ticked off.
const FULL_DAY_SET_SHARE = 0.8;
// Full and light days need this share of the protein target; a floor needs this many checklist ticks.
const PROTEIN_SHARE = 0.8;
const FLOOR_CHECKLIST_TICKS = 3;
// Days are judged in the user's timezone. A day can be closed or changed until the end of the next day.
const TIME_ZONE = "Asia/Kolkata";

function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());
}

function sessionProgress(brief: Brief | null, rows: SetRow[]) {
  const planned = brief ? brief.session.exercises.reduce((n, e) => n + e.sets, 0) : 0;
  const done = brief
    ? rows.filter((r) => r.set_idx < (brief.session.exercises[r.exercise_idx]?.sets ?? 0)).length
    : 0;
  return { done, planned, needed_for_full: Math.ceil(planned * FULL_DAY_SET_SHARE) };
}

function coachFailure(error: unknown): { error: string; status: 422 | 429 | 502 | 503 } | null {
  if (error instanceof RefusedError) return { error: error.message, status: 422 };
  if (error instanceof Anthropic.AuthenticationError) {
    return { error: "coach credentials rejected", status: 503 };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { error: "coach is busy, try again in a minute", status: 429 };
  }
  if (error instanceof Anthropic.APIError) {
    console.error("anthropic error", error.status, error.message);
    return { error: "coach request failed", status: 502 };
  }
  return null;
}

async function loadDay(db: D1Database, date: string) {
  const [day, entries, targets, weights, types, brief, sets] = await db.batch([
    db.prepare("SELECT date, weight_kg, notes, day_type, steps, sleep_hours, lights_out FROM day WHERE date = ?").bind(date),
    db.prepare("SELECT * FROM food_entry WHERE date = ? ORDER BY id").bind(date),
    db
      .prepare(
        "SELECT kcal, protein_g, steps FROM target_set WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1",
      )
      .bind(date),
    db
      .prepare(
        "SELECT date, weight_kg FROM day WHERE weight_kg IS NOT NULL AND date <= ? AND date > date(?, '-7 days') ORDER BY date",
      )
      .bind(date, date),
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date <= ? AND date >= ?").bind(date, programStart),
    db.prepare("SELECT body FROM brief WHERE date = ?").bind(date),
    db
      .prepare("SELECT exercise_idx, set_idx, reps, weight_kg FROM session_set WHERE date = ? ORDER BY exercise_idx, set_idx")
      .bind(date),
  ]);

  const rows = entries.results as FoodRow[];
  const done = new Set(rows.map((r) => r.checklist_key).filter(Boolean));
  const recent = weights.results as { date: string; weight_kg: number }[];
  const avg = recent.length
    ? Math.round((recent.reduce((s, r) => s + r.weight_kg, 0) / recent.length) * 10) / 10
    : null;

  const dayRow = day.results[0] as
    | {
        weight_kg: number | null;
        notes: string | null;
        day_type: DayType | null;
        steps: number | null;
        sleep_hours: number | null;
        lights_out: string | null;
      }
    | undefined;
  const typeMap = new Map(
    (types.results as { date: string; day_type: DayType }[]).map((r) => [r.date, r.day_type]),
  );
  const briefRow = brief.results[0] as { body: string } | undefined;
  const parsedBrief = briefRow ? (JSON.parse(briefRow.body) as Brief) : null;
  const setRows = sets.results as SetRow[];

  return {
    date,
    weight_kg: dayRow?.weight_kg ?? null,
    notes: dayRow?.notes ?? null,
    day_type: dayRow?.day_type ?? null,
    steps: dayRow?.steps ?? null,
    sleep_hours: dayRow?.sleep_hours ?? null,
    lights_out: dayRow?.lights_out ?? null,
    program_start: programStart,
    standing: standing(typeMap, date),
    max_floors_per_week: MAX_FLOORS_PER_WEEK,
    brief: parsedBrief,
    session_sets: setRows,
    session_progress: sessionProgress(parsedBrief, setRows),
    weight_avg_7d: avg,
    weight_days_in_avg: recent.length,
    targets: (targets.results[0] as { kcal: number; protein_g: number; steps: number }) ?? {
      kcal: 2000,
      protein_g: 120,
      steps: 8000,
    },
    totals: {
      kcal: rows.reduce((s, r) => s + r.kcal, 0),
      protein_g: Math.round(rows.reduce((s, r) => s + r.protein_g, 0)),
    },
    entries: rows,
    checklist: CHECKLIST.map((item) => ({ ...item, done: done.has(item.key) })),
  };
}

app.get("/v1/day/:date", async (c) => {
  const date = c.req.param("date");
  if (!DATE_RE.test(date)) return c.json({ error: "bad date" }, 400);
  return c.json(await loadDay(c.env.DB, date));
});

app.put("/v1/day/:date", async (c) => {
  const date = c.req.param("date");
  if (!DATE_RE.test(date)) return c.json({ error: "bad date" }, 400);
  const body = await c.req.json<{
    weight_kg?: number | null;
    notes?: string | null;
    day_type?: DayType | null;
    steps?: number | null;
    sleep_hours?: number | null;
    lights_out?: string | null;
  }>();
  if (body.weight_kg != null && !(body.weight_kg > 30 && body.weight_kg < 250)) {
    return c.json({ error: "weight_kg out of range" }, 400);
  }
  if (
    (body.steps != null && !(body.steps >= 0 && body.steps < 200000)) ||
    (body.sleep_hours != null && !(body.sleep_hours >= 0 && body.sleep_hours <= 24)) ||
    (body.lights_out != null && !/^\d{2}:\d{2}$/.test(body.lights_out))
  ) {
    return c.json({ error: "steps, sleep_hours or lights_out out of range" }, 400);
  }
  if (body.day_type != null && !DAY_TYPES.includes(body.day_type)) {
    return c.json({ error: "day_type must be full, light or floor" }, 400);
  }
  if (body.day_type != null) {
    // Every tier, including the emergency floor, includes the weigh-in.
    const logged =
      body.weight_kg ??
      (await c.env.DB.prepare("SELECT weight_kg FROM day WHERE date = ?").bind(date).first<{ weight_kg: number | null }>())
        ?.weight_kg;
    if (logged == null) {
      return c.json({ error: "Weigh in first. Every kind of day includes the weigh-in." }, 409);
    }
  }
  if ("day_type" in body && date < addDays(todayKey(), -1)) {
    return c.json({ error: "That day is locked. A day can be closed or changed until the end of the next day." }, 409);
  }
  if (body.day_type != null) {
    const current = await loadDay(c.env.DB, date);
    if (body.day_type === "floor") {
      const ticks = current.checklist.filter((i) => i.done).length;
      if (ticks < FLOOR_CHECKLIST_TICKS) {
        return c.json(
          { error: `An emergency floor needs ${FLOOR_CHECKLIST_TICKS} protein checklist items ticked. You have ${ticks}.` },
          409,
        );
      }
    } else {
      const need = Math.ceil(current.targets.protein_g * PROTEIN_SHARE);
      if (current.totals.protein_g < need) {
        return c.json(
          { error: `A ${body.day_type} day needs at least ${need}g protein logged. You have ${current.totals.protein_g}g.` },
          409,
        );
      }
    }
    if (body.day_type === "full") {
      const p = current.session_progress;
      if (!current.brief) {
        return c.json({ error: "There is no plan for this day, so it cannot be a full day. Close it as a light day." }, 409);
      }
      if (p.done < p.needed_for_full) {
        return c.json(
          { error: `A full day needs ${p.needed_for_full} of the ${p.planned} planned sets ticked off. You have ${p.done}.` },
          409,
        );
      }
    }
  }
  if (body.day_type === "floor") {
    const monday = weekStart(date);
    const used = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM day WHERE day_type = 'floor' AND date >= ? AND date <= ? AND date != ?",
    )
      .bind(monday, addDays(monday, 6), date)
      .first<{ n: number }>();
    if ((used?.n ?? 0) >= MAX_FLOORS_PER_WEEK) {
      return c.json(
        { error: `You have used both emergency floors this week. Today needs a light day or more to count.` },
        409,
      );
    }
  }
  await c.env.DB.prepare(
    `INSERT INTO day (date, weight_kg, notes, day_type, steps, sleep_hours, lights_out)
     VALUES (?1, ?2, ?3, ?6, ?8, ?10, ?12)
     ON CONFLICT (date) DO UPDATE SET
       weight_kg = CASE WHEN ?4 THEN ?2 ELSE weight_kg END,
       notes = CASE WHEN ?5 THEN ?3 ELSE notes END,
       day_type = CASE WHEN ?7 THEN ?6 ELSE day_type END,
       steps = CASE WHEN ?9 THEN ?8 ELSE steps END,
       sleep_hours = CASE WHEN ?11 THEN ?10 ELSE sleep_hours END,
       lights_out = CASE WHEN ?13 THEN ?12 ELSE lights_out END,
       updated_at = datetime('now')`,
  )
    .bind(
      date,
      body.weight_kg ?? null,
      body.notes ?? null,
      "weight_kg" in body ? 1 : 0,
      "notes" in body ? 1 : 0,
      body.day_type ?? null,
      "day_type" in body ? 1 : 0,
      body.steps != null ? Math.round(body.steps) : null,
      "steps" in body ? 1 : 0,
      body.sleep_hours ?? null,
      "sleep_hours" in body ? 1 : 0,
      body.lights_out ?? null,
      "lights_out" in body ? 1 : 0,
    )
    .run();
  return c.json(await loadDay(c.env.DB, date));
});

app.post("/v1/day/:date/log", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{ text?: string; image?: FoodImage }>();
  if (!body.text?.trim() && !body.image) return c.json({ error: "text or image required" }, 400);
  if (body.image && !IMAGE_TYPES.includes(body.image.media_type)) {
    return c.json({ error: "unsupported image type" }, 400);
  }
  if (!c.env.ANTHROPIC_API_KEY && !c.env.ANTHROPIC_AUTH_TOKEN) {
    return c.json({ error: "coach is not configured" }, 503);
  }

  let result;
  try {
    result = await estimateFood(
      { apiKey: c.env.ANTHROPIC_API_KEY, authToken: c.env.ANTHROPIC_AUTH_TOKEN },
      body,
    );
  } catch (error) {
    const failure = coachFailure(error);
    if (!failure) throw error;
    return c.json({ error: failure.error }, failure.status);
  }

  const source = body.image ? "ai_photo" : "ai_text";
  if (result.entries.length) {
    await c.env.DB.batch(
      result.entries.map((e) =>
        c.env.DB.prepare(
          "INSERT INTO food_entry (date, description, quantity, kcal, protein_g, source) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(date, e.description, e.quantity, e.kcal, e.protein_g, source),
      ),
    );
  }
  return c.json({ added: result.entries, note: result.note, day: await loadDay(c.env.DB, date) });
});

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

// Writes the morning brief once per day. Pass { refresh: true } to rewrite it.
app.post("/v1/day/:date/brief", async (c) => {
  const date = c.req.param("date");
  const body = await c.req
    .json<{ refresh?: boolean; place?: "gym" | "home" | "park"; short?: boolean }>()
    .catch(() => ({}) as { refresh?: boolean; place?: "gym" | "home" | "park"; short?: boolean });
  if (body.place && !["gym", "home", "park"].includes(body.place)) {
    return c.json({ error: "place must be gym, home or park" }, 400);
  }
  const today = await loadDay(c.env.DB, date);
  const swap =
    body.place || body.short
      ? { place: body.place, short: body.short, rewrite: today.brief != null }
      : undefined;
  if (today.brief && !body.refresh && !swap) return c.json(today);
  if (today.day_type) {
    return c.json({ error: "This day is already closed. Reopen it before changing the plan." }, 409);
  }
  if (!c.env.ANTHROPIC_API_KEY && !c.env.ANTHROPIC_AUTH_TOKEN) {
    return c.json({ error: "coach is not configured" }, 503);
  }

  const from = addDays(date, -7);
  const [days, food, briefs, pastSets] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT date, weight_kg, day_type, steps, sleep_hours, lights_out FROM day WHERE date >= ? AND date < ?").bind(from, date),
    c.env.DB.prepare(
      "SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g FROM food_entry WHERE date >= ? AND date < ? GROUP BY date",
    ).bind(from, date),
    c.env.DB.prepare("SELECT date, body FROM brief WHERE date >= ? AND date < ?").bind(from, date),
    c.env.DB.prepare(
      "SELECT date, exercise_idx, set_idx, exercise_name, reps, weight_kg FROM session_set WHERE date >= ? AND date < ? ORDER BY date, exercise_idx, set_idx",
    ).bind(from, date),
  ]);
  type PastSet = SetRow & { date: string; exercise_name: string };
  const setsBy = new Map<string, PastSet[]>();
  for (const row of pastSets.results as PastSet[]) {
    setsBy.set(row.date, [...(setsBy.get(row.date) ?? []), row]);
  }
  // "Back squat: 60kg x 5, 60kg x 5" per exercise, so the coach can progress from real numbers.
  const describe = (rows: PastSet[]) => {
    const byExercise = new Map<string, string[]>();
    for (const r of rows) {
      const set = [r.weight_kg != null ? `${r.weight_kg}kg` : null, r.reps != null ? `${r.reps}` : null]
        .filter(Boolean)
        .join(" x ");
      byExercise.set(r.exercise_name, [...(byExercise.get(r.exercise_name) ?? []), set || "done"]);
    }
    return [...byExercise].map(([name, done]) => `${name}: ${done.join(", ")}`);
  };
  const dayBy = new Map(
    (days.results as {
      date: string;
      weight_kg: number | null;
      day_type: string | null;
      steps: number | null;
      sleep_hours: number | null;
      lights_out: string | null;
    }[]).map((r) => [r.date, r]),
  );
  const foodBy = new Map((food.results as { date: string; kcal: number; protein_g: number }[]).map((r) => [r.date, r]));
  const briefBy = new Map((briefs.results as { date: string; body: string }[]).map((r) => [r.date, JSON.parse(r.body) as Brief]));

  // Only days the app knows something about; an untouched day before the person started is not a miss.
  const history = [];
  for (let d = from; d < date; d = addDays(d, 1)) {
    if (!dayBy.has(d) && !foodBy.has(d) && !briefBy.has(d) && !today.standing.started) continue;
    history.push({
      date: d,
      weekday: weekday(d),
      weight_kg: dayBy.get(d)?.weight_kg ?? null,
      day_type: dayBy.get(d)?.day_type ?? (today.standing.started ? "miss" : "not closed"),
      kcal: foodBy.get(d)?.kcal ?? 0,
      protein_g: Math.round(foodBy.get(d)?.protein_g ?? 0),
      planned_session: briefBy.get(d)?.session.title ?? null,
      steps: dayBy.get(d)?.steps ?? null,
      sleep_hours: dayBy.get(d)?.sleep_hours ?? null,
      lights_out: dayBy.get(d)?.lights_out ?? null,
      sets_done: setsBy.get(d)?.length ?? 0,
      sets_planned: briefBy.get(d)?.session.exercises.reduce((n, e) => n + e.sets, 0) ?? 0,
      logged: describe(setsBy.get(d) ?? []),
    });
  }

  let brief: Brief;
  try {
    brief = await writeBrief(
      { apiKey: c.env.ANTHROPIC_API_KEY, authToken: c.env.ANTHROPIC_AUTH_TOKEN },
      {
        date,
        weekday: weekday(date),
        weight_kg: today.weight_kg,
        weight_avg_7d: today.weight_avg_7d,
        last_night: { sleep_hours: today.sleep_hours, lights_out: today.lights_out },
        targets: today.targets,
        misses_before_today: today.standing.misses_before_today,
        floors_this_week: today.standing.floors_this_week,
        streak: today.standing.streak,
        swap,
        past_training: await pastLifts(c.env.DB),
        history,
      },
    );
  } catch (error) {
    const failure = coachFailure(error);
    if (!failure) throw error;
    return c.json({ error: failure.error }, failure.status);
  }

  // Logged sets point at positions in the old plan, so a new plan starts clean.
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO brief (date, body) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET body = excluded.body, created_at = datetime('now')",
    ).bind(date, JSON.stringify(brief)),
    c.env.DB.prepare("DELETE FROM session_set WHERE date = ?").bind(date),
  ]);
  return c.json(await loadDay(c.env.DB, date));
});

// Ticks a set of today's session on or off. Ticking again with new numbers updates it.
app.post("/v1/day/:date/session/set", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{
    exercise: number;
    set: number;
    done: boolean;
    reps?: number | null;
    weight_kg?: number | null;
  }>();
  const day = await loadDay(c.env.DB, date);
  const exercise = day.brief?.session.exercises[body.exercise];
  if (!exercise || !(body.set >= 0 && body.set < exercise.sets)) {
    return c.json({ error: "no such set in today's plan" }, 404);
  }
  if (body.done) {
    await c.env.DB.prepare(
      `INSERT INTO session_set (date, exercise_idx, set_idx, exercise_name, reps, weight_kg) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (date, exercise_idx, set_idx) DO UPDATE SET reps = excluded.reps, weight_kg = excluded.weight_kg`,
    )
      .bind(date, body.exercise, body.set, exercise.name, body.reps ?? null, body.weight_kg ?? null)
      .run();
  } else {
    await c.env.DB.prepare("DELETE FROM session_set WHERE date = ? AND exercise_idx = ? AND set_idx = ?")
      .bind(date, body.exercise, body.set)
      .run();
  }
  return c.json(await loadDay(c.env.DB, date));
});

app.post("/v1/day/:date/checklist/:key", async (c) => {
  const date = c.req.param("date");
  const item = CHECKLIST.find((i) => i.key === c.req.param("key"));
  if (!item) return c.json({ error: "unknown checklist item" }, 404);
  const removed = await c.env.DB.prepare(
    "DELETE FROM food_entry WHERE date = ? AND checklist_key = ?",
  )
    .bind(date, item.key)
    .run();
  if (!removed.meta.changes) {
    await c.env.DB.prepare(
      "INSERT INTO food_entry (date, description, quantity, kcal, protein_g, source, checklist_key) VALUES (?, ?, ?, ?, ?, 'checklist', ?)",
    )
      .bind(date, item.label, item.quantity, item.kcal, item.protein_g, item.key)
      .run();
  }
  return c.json(await loadDay(c.env.DB, date));
});

app.patch("/v1/food/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ description?: string; kcal?: number; protein_g?: number }>();
  const row = await c.env.DB.prepare("SELECT * FROM food_entry WHERE id = ?").bind(id).first<FoodRow>();
  if (!row) return c.json({ error: "not found" }, 404);
  await c.env.DB.prepare("UPDATE food_entry SET description = ?, kcal = ?, protein_g = ? WHERE id = ?")
    .bind(
      body.description ?? row.description,
      Math.round(body.kcal ?? row.kcal),
      body.protein_g ?? row.protein_g,
      id,
    )
    .run();
  return c.json(await loadDay(c.env.DB, row.date));
});

app.delete("/v1/food/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT date FROM food_entry WHERE id = ?").bind(id).first<{ date: string }>();
  if (!row) return c.json({ error: "not found" }, 404);
  await c.env.DB.prepare("DELETE FROM food_entry WHERE id = ?").bind(id).run();
  return c.json(await loadDay(c.env.DB, row.date));
});

app.get("/v1/weights", async (c) => {
  const days = Math.min(Number(c.req.query("days") ?? 30) || 30, 400);
  const rows = await c.env.DB.prepare(
    "SELECT date, weight_kg FROM day WHERE weight_kg IS NOT NULL ORDER BY date DESC LIMIT ?",
  )
    .bind(days)
    .all();
  return c.json({ weights: rows.results.reverse() });
});

app.route("/v1", hevyRoutes);
app.route("/v1", progressRoutes({ todayKey, coachFailure, programStart: () => programStart }));

export default app;
