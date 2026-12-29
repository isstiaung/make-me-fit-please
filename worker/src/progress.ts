import { Hono } from "hono";
import { plannedSets, type Brief } from "./brief";
import { Config, eveningTimes, kitNow, money, profileText, type Person } from "./config";
import { credentials, hasCoach, server } from "./server";
import { plainReview } from "./summary";
import { loadWorkouts, summarise, trainingByDay, type HistoryWorkout } from "./history";
import { goalReached, maintenanceState } from "./maintenance";
import { recordEvents } from "./records";
import { daySupplements, dosesLine } from "./supplements";
import { clampTargets, writeReview, type Review } from "./review";
import { stakeLedger } from "./stake";
import { dayStatus, programPhase, validDate } from "./status";
import { addDays, standing, weekStart, type DayType } from "./streak";
import { FALLBACK_TARGETS } from "./targets";

/** How a day is described to the coach: its type if kept, otherwise its status. */
export function describeDay(date: string, type: DayType | null, today: string, programStart: string): string {
  const status = dayStatus(date, type, { today, programStart });
  return status === "kept" && type ? type : status;
}

/**
 * US Navy body-fat estimate, in centimetres: waist, neck and height, and for women the hips
 * too. Null when a number it needs is missing, or when no sex is set, because the two formulas
 * give very different answers and guessing one would be wrong for half of people.
 */
export function bodyFatPct(m: { waist_cm: number | null; neck_cm: number | null; hip_cm?: number | null }, person: Pick<Person, "height_cm" | "sex">): number | null {
  const { waist_cm: waist, neck_cm: neck, hip_cm: hip } = m;
  const height = person.height_cm;
  if (!waist || !neck || !height || !person.sex) return null;
  const girth = person.sex === "female" ? waist + (hip ?? 0) - neck : waist - neck;
  if (girth <= 0 || (person.sex === "female" && !hip)) return null;
  const pct =
    person.sex === "female"
      ? 495 / (1.29579 - 0.35004 * Math.log10(girth) + 0.221 * Math.log10(height)) - 450
      : 495 / (1.0324 - 0.19077 * Math.log10(girth) + 0.15456 * Math.log10(height)) - 450;
  return Math.round(pct * 10) / 10;
}

type Env = { DB: D1Database; ANTHROPIC_API_KEY?: string; ANTHROPIC_AUTH_TOKEN?: string; COACH_MODEL?: string };
type Deps = {
  todayKey: () => string;
  coachFailure: (e: unknown) => { error: string; status: 422 | 429 | 502 | 503 } | null;
};

const DATE_RE = { test: validDate };
const num = (v: unknown, min: number, max: number) =>
  v == null || v === "" ? null : typeof v === "number" && v >= min && v <= max ? v : undefined;

export async function loadLedger(db: D1Database, today: string, cfg: Config) {
  const start = cfg.get("program", today).start;
  const [types, settled] = await db.batch([
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date >= ?").bind(start),
    db.prepare("SELECT week_start, amount_inr, settled_at FROM stake_settlement"),
  ]);
  const typeMap = new Map((types.results as { date: string; day_type: DayType }[]).map((r) => [r.date, r.day_type]));
  const paid = new Map((settled.results as { week_start: string; amount_inr: number }[]).map((r) => [r.week_start, r.amount_inr]));
  // Yesterday can still be closed today, so only locked days count.
  // A payment covers the amount that was owed when it was made. A fine that lands in the week
  // afterwards (Saturday and Sunday lock after a Sunday review) is still owed.
  const weeks = stakeLedger(typeMap, start, addDays(today, -2), (d) => cfg.get("rules", d)).map((w) => {
    const paid_inr = Math.min(paid.get(w.week_start) ?? 0, w.owed_inr);
    const remaining_inr = w.owed_inr - paid_inr;
    return { ...w, paid_inr, remaining_inr, settled: w.owed_inr > 0 && remaining_inr === 0 };
  });
  return {
    typeMap,
    weeks,
    owed_inr: weeks.reduce((n, w) => n + w.remaining_inr, 0),
  };
}

type TargetRow = { effective_from: string; kcal: number; protein_g: number; steps: number; source?: string | null };

/**
 * The targets a review of the week before `nextMonday` starts from: the latest row before that
 * Monday, or the row on that Monday itself when the person set it (by hand or by starting maintenance)
 * and not an earlier run of the review. A Monday row with no source is from before sources
 * were recorded and is taken to be the review's. `rows` may be in any order.
 *
 * `from` is what an earlier run of the same review started from. That run writes over the row a
 * person set for that Monday, so when nothing left is as recent, asking again starts from the same place.
 */
export function currentTargets(rows: TargetRow[], nextMonday: string, from: TargetRow | null = null): TargetRow {
  const chosen = (t: TargetRow) => t.source === "hand" || t.source === "maintenance";
  const before = rows
    .filter((t) => t.effective_from < nextMonday || (t.effective_from === nextMonday && chosen(t)))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  if (from && (!before[0] || from.effective_from > before[0].effective_from)) return from;
  return before[0] ?? [...rows].sort((a, b) => a.effective_from.localeCompare(b.effective_from))[0] ?? { effective_from: nextMonday, ...FALLBACK_TARGETS };
}

async function loadProgress(db: D1Database, today: string) {
  const cfg = await Config.load(db);
  const program = cfg.get("program", today);
  const start = program.start;
  const [weights, measurements, benchmarks, reviews, targets] = await db.batch([
    db.prepare("SELECT date, weight_kg FROM day WHERE weight_kg IS NOT NULL AND date > date(?, '-120 days') ORDER BY date").bind(today),
    db.prepare("SELECT date, waist_cm, neck_cm, hip_cm FROM measurement ORDER BY date DESC LIMIT 30"),
    db.prepare("SELECT * FROM benchmark ORDER BY date DESC LIMIT 12"),
    db.prepare("SELECT week_start, body, created_at FROM review ORDER BY week_start DESC LIMIT 8"),
    db.prepare("SELECT effective_from, kcal, protein_g, steps, reason, source FROM target_set ORDER BY effective_from DESC LIMIT 6"),
  ]);
  const ledger = await loadLedger(db, today, cfg);
  const w = weights.results as { date: string; weight_kg: number }[];
  // 7-day average ending on each weigh-in date.
  const trend = w.map((row) => {
    const from = addDays(row.date, -6);
    const win = w.filter((x) => x.date >= from && x.date <= row.date);
    return { date: row.date, weight_kg: row.weight_kg, avg_7d: Math.round((win.reduce((s, x) => s + x.weight_kg, 0) / win.length) * 10) / 10 };
  });
  // The same 7-day average the day screen shows: weigh-ins from the last seven days, today included.
  const lastWeek = w.filter((x) => x.date > addDays(today, -7) && x.date <= today);
  const average = lastWeek.length ? Math.round((lastWeek.reduce((s, x) => s + x.weight_kg, 0) / lastWeek.length) * 10) / 10 : null;
  const monday = weekStart(today);
  const week = [];
  for (let d = monday; d <= addDays(monday, 6); d = addDays(d, 1)) {
    const type = ledger.typeMap.get(d) ?? null;
    week.push({ date: d, day_type: type, status: dayStatus(d, type, { today, programStart: start }) });
  }
  return {
    today,
    program_start: start,
    week_start: monday,
    week,
    standing: standing(ledger.typeMap, today, start),
    goal: cfg.get("goal", today),
    person: (({ name, partner, currency, paid_to, sex }) => ({ name, partner, currency, paid_to, sex }))(cfg.get("person", today)),
    /** Whether fines are switched on. */
    fines: cfg.get("rules", today).stake_second_miss_inr > 0,
    second_miss: cfg.get("rules", today).stake_second_miss_inr,
    coach: server.coach,
    phase: programPhase(today, start, program.maintenance_from),
    /** The band the person is holding, once maintaining; null while losing weight. */
    maintenance: maintenanceState(program, today, average, cfg.get("goal", today)),
    /** Their 7-day average is at the goal weight, so maintenance can sensibly begin. */
    goal_reached: goalReached(program, today, average, lastWeek.length, cfg.get("goal", today)),
    weights: trend,
    measurements: (measurements.results as { date: string; waist_cm: number | null; neck_cm: number | null }[]).map((m) => ({
      ...m,
      body_fat_pct: bodyFatPct(m, cfg.get("person", today)),
    })),
    benchmarks: benchmarks.results,
    reviews: (reviews.results as { week_start: string; body: string }[]).map((r) => ({
      week_start: r.week_start,
      ...(JSON.parse(r.body) as Review & { /** Written for them on Sunday night. */ auto?: boolean }),
    })),
    targets: targets.results,
    stake: { weeks: ledger.weeks.filter((x) => x.owed_inr > 0 || x.misses > 0).reverse(), owed_inr: ledger.owed_inr },
  };
}

/**
 * The Monday of the week a review written now is for. On a Monday, if last week was never
 * reviewed, it is last week's: it was simply written after midnight, and its targets start
 * today, not a week from now. The same when last week's wrote itself: asking for one on Monday
 * replaces it, with the waist and photos the person has since added.
 */
async function reviewWeek(db: D1Database, today: string): Promise<string> {
  const thisMonday = weekStart(today);
  if (today !== thisMonday) return thisMonday;
  const lastMonday = addDays(thisMonday, -7);
  const last = await db.prepare("SELECT body FROM review WHERE week_start = ?").bind(lastMonday).first<{ body: string }>();
  return last && !(JSON.parse(last.body) as { auto?: boolean }).auto ? thisMonday : lastMonday;
}

type Failure = { error: string; status: 422 | 429 | 502 | 503 };

/**
 * Has the coach review the week, or without an AI key sums it up in plain numbers, and stores it with next week's targets. `auto` marks one
 * written for them on Sunday night. Returns null when it is written, or why it could not be.
 */
export async function writeWeekReview(env: Env, deps: Deps, auto = false): Promise<Failure | null> {
  const db = env.DB;
  const today = deps.todayKey();
  const monday = await reviewWeek(db, today);
  const from = addDays(today, -20);
  const progress = await loadProgress(db, today);
  const programStart = (await Config.load(db)).get("program", today).start;
  const habitRows = await db.prepare("SELECT date, key FROM habit_tick WHERE date >= ?").bind(from).all<{ date: string; key: string }>();
  const habitCfg = await Config.load(db);
  // Only ticks for habits on that day's list count.
  const habitsBy = new Map<string, number>();
  for (const r of habitRows.results) {
    if (habitCfg.get("habits", r.date).some((h) => h.key === r.key)) habitsBy.set(r.date, (habitsBy.get(r.date) ?? 0) + 1);
  }
  const pastDoses = await db.prepare("SELECT date, moment, supplement, status FROM supplement_dose WHERE date >= ?").bind(from).all<{ date: string; moment: string; supplement: string; status: string }>();
  const skipCounts = await db.prepare("SELECT date, COUNT(*) AS n FROM skip WHERE date >= ? GROUP BY date").bind(from).all<{ date: string; n: number }>();
  const skipsBy = new Map(skipCounts.results.map((r) => [r.date, r.n]));
  const doseCfg = await Config.load(db);
  const supplementsOn = (on: string) => {
    const day = daySupplements(doseCfg.get("supplements", on), on, pastDoses.results.filter((r) => r.date === on));
    return dosesLine(day);
  };
  const [days, food, briefs, sets] = await db.batch([
    db.prepare("SELECT date, weight_kg, day_type, steps, sleep_hours, lights_out FROM day WHERE date >= ?").bind(from),
    db.prepare("SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g FROM food_entry WHERE date >= ? GROUP BY date").bind(from),
    db.prepare("SELECT date, body FROM brief WHERE date >= ?").bind(from),
    db.prepare("SELECT date, COUNT(*) AS n FROM session_set WHERE date >= ? AND set_type IS NOT 'warmup' GROUP BY date").bind(from),
  ]);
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
  const setsBy = new Map((sets.results as { date: string; n: number }[]).map((r) => [r.date, r.n]));
  // Extra workouts and watch sessions never decide a day, but they are training the person did.
  const trained = trainingByDay(await loadWorkouts(db), from, today);
  const watched = await db.prepare("SELECT date, title, minutes, distance_m FROM activity WHERE date >= ? ORDER BY started_at").bind(from).all<{ date: string; title: string; minutes: number; distance_m: number | null }>();
  const first = [...dayBy.keys()].sort()[0];
  const daily = [];
  for (let d = first && first > from ? first : from; d <= today; d = addDays(d, 1)) {
    const brief = briefBy.get(d);
    daily.push({
      date: d,
      weight_kg: dayBy.get(d)?.weight_kg ?? null,
      // The same status the app and the partner page use: practice and still-open days are not misses.
      closed_as: describeDay(d, (dayBy.get(d)?.day_type as DayType | null | undefined) ?? null, today, programStart),
      steps: dayBy.get(d)?.steps ?? null,
      sleep_hours: dayBy.get(d)?.sleep_hours ?? null,
      lights_out: dayBy.get(d)?.lights_out ?? null,
      habits_ticked: habitsBy.get(d) ?? 0,
      supplements_taken: supplementsOn(d),
      things_skipped: skipsBy.get(d) ?? 0,
      kcal_logged: foodBy.get(d)?.kcal ?? 0,
      protein_logged_g: Math.round(foodBy.get(d)?.protein_g ?? 0),
      session: brief?.session.title ?? null,
      sets_done: setsBy.get(d) ?? 0,
      sets_planned: brief ? plannedSets(brief) : 0,
      extra_workouts: trained.get(d)?.extra ?? [],
      from_watch: watched.results.filter((a) => a.date === d).map((a) => `${a.title}: ${Math.round(a.minutes)} min${a.distance_m ? `, ${(a.distance_m / 1000).toFixed(1)} km` : ""}`),
    });
  }
  // What next week's targets are judged against: the latest targets before the Monday this
  // review sets. That includes a change made by hand or by starting maintenance that begins
  // tomorrow, and leaves out the row an earlier run of this review wrote for that Monday.
  const rows = progress.targets as { effective_from: string; kcal: number; protein_g: number; steps: number }[];
  // `from` in a stored review is what that run started from.
  const reviewOf = (week: string) => progress.reviews.find((r) => r.week_start === week) as { diet_break?: boolean; from?: TargetRow } | undefined;
  const current = currentTargets(rows, addDays(monday, 7), reviewOf(monday)?.from ?? null);
  const lastReview = reviewOf(addDays(monday, -7));
  const thisWeek = progress.stake.weeks.find((w) => w.week_start === monday);

  const reviewCfg = await Config.load(db);
  const person = reviewCfg.get("person", today);
  const weight = progress.weights.length ? progress.weights[progress.weights.length - 1].avg_7d : null;
  let review: Review;
  try {
    const inWeek = daily.filter((d) => d.date >= monday && d.date <= addDays(monday, 6));
    const mean = (rows: (number | null)[]) => { const known = rows.filter((x): x is number => x != null); return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null; };
    const thisAvg = mean(inWeek.map((d) => d.weight_kg));
    const lastAvg = mean(daily.filter((d) => d.date >= addDays(monday, -7) && d.date < monday).map((d) => d.weight_kg));
    const logged = inWeek.filter((d) => d.protein_logged_g > 0);
    review = !hasCoach(env) ? plainReview(
      {
        kept: inWeek.filter((d) => ["full", "light", "floor"].includes(d.closed_as)).length,
        missed: inWeek.filter((d) => d.closed_as === "miss").length,
        off: inWeek.filter((d) => d.closed_as === "off").length,
        weight_change_kg: thisAvg == null || lastAvg == null ? null : Math.round((thisAvg - lastAvg) * 10) / 10,
        weigh_ins: inWeek.filter((d) => d.weight_kg != null).length,
        protein_avg_g: logged.length ? Math.round(logged.reduce((n, d) => n + d.protein_logged_g, 0) / logged.length) : null,
        sets: inWeek.reduce((n, d) => n + d.sets_done, 0),
        weekly_loss_kg: reviewCfg.get("goal", today).weekly_loss_kg,
        maintaining: !!progress.maintenance,
        owed: progress.stake.owed_inr > 0 ? money(progress.stake.owed_inr, person.currency) : null,
        partner: person.partner,
      },
      { kcal: current.kcal, protein_g: current.protein_g, steps: current.steps },
    ) : await writeReview(
      credentials(env),
      {
        today,
        week_start: monday,
        current_targets: { kcal: current.kcal, protein_g: current.protein_g, steps: current.steps },
        ...(progress.maintenance ? { maintenance: progress.maintenance } : {}),
        weight_trend: progress.weights.slice(-21),
        daily,
        measurements: progress.measurements.slice(0, 6),
        benchmarks: progress.benchmarks.slice(0, 3),
        streak_days: progress.standing.streak,
        ...(progress.stake.owed_inr > 0 || thisWeek?.owed_inr ? { owed_this_week: money(thisWeek?.owed_inr ?? 0, person.currency), owed_unpaid_total: money(progress.stake.owed_inr, person.currency) } : {}),
        previous_reviews: progress.reviews.filter((r) => r.week_start < monday).slice(0, 2).map((r) => ({ week_start: r.week_start, verdict: r.verdict, change: r.change, diet_break: r.diet_break })),
      },
      profileText(reviewCfg.get("profile", today), reviewCfg.get("goal", today), progress.maintenance, eveningTimes(reviewCfg, today), kitNow(reviewCfg, today), person),
      person,
      weight,
    );
  } catch (error) {
    const failure = deps.coachFailure(error);
    if (!failure) throw error;
    return failure;
  }

  // There is no deficit to take a break from once the person is maintaining, whatever the coach returned.
  if (progress.maintenance) review.diet_break = false;
  // Coming off a maintenance week, calories may return to the deficit in one step.
  // Judged by last week's review: an earlier run of this one says nothing about the week just ended.
  const leavingBreak = !progress.maintenance && lastReview?.diet_break === true && !review.diet_break;
  // Without a coach the targets stay exactly where the person set them.
  if (hasCoach(env)) review.targets = clampTargets(current, review.targets, review.diet_break, leavingBreak, { sex: person.sex, weight_kg: weight }, lastReview?.from?.kcal ?? null);
  // Next week's targets are always written, changed or not, so rewriting the review
  // replaces what an earlier run set and never removes a row it did not create.
  const nextMonday = addDays(monday, 7);
  await db.batch([
    db.prepare("INSERT INTO review (week_start, body) VALUES (?, ?) ON CONFLICT (week_start) DO UPDATE SET body = excluded.body, created_at = datetime('now')").bind(monday, JSON.stringify({ ...review, from: { effective_from: current.effective_from, kcal: current.kcal, protein_g: current.protein_g, steps: current.steps }, ...(auto ? { auto: true } : {}) })),
    db
      .prepare(
        `INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason, source) VALUES (?, ?, ?, ?, ?, 'review')
         ON CONFLICT (effective_from) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g,
           steps = excluded.steps, reason = excluded.reason, source = 'review'`,
      )
      .bind(nextMonday, review.targets.kcal, review.targets.protein_g, review.targets.steps, review.change),
  ]);
  return null;
}

/**
 * Writes the week's review if the person has not, from the nightly cron late on Sunday and again just
 * after midnight. Left alone when the week is already reviewed, when the person skipped
 * the Sunday review, before the program starts, and when there was no weigh-in all week, since
 * there is then nothing to review.
 */
export async function reviewIfMissing(env: Env, deps: Deps): Promise<string> {
  const db = env.DB;
  const today = deps.todayKey();
  const monday = await reviewWeek(db, today);
  // On a Monday whose last week is reviewed, the week in question has only just begun.
  if (monday === today) return "already reviewed";
  const sunday = addDays(monday, 6);
  if (sunday < (await Config.load(db)).get("program", today).start) return "practice";
  const [done, skipped, weighed] = await db.batch([
    db.prepare("SELECT 1 FROM review WHERE week_start = ?").bind(monday),
    db.prepare("SELECT 1 FROM skip WHERE date = ? AND thing = 'sunday'").bind(sunday),
    db.prepare("SELECT 1 FROM day WHERE weight_kg IS NOT NULL AND date >= ? AND date <= ? LIMIT 1").bind(monday, sunday),
  ]);
  if (done.results.length) return "already reviewed";
  if (skipped.results.length) return "skipped by them";
  if (!weighed.results.length) return "nothing to review";
  const failure = await writeWeekReview(env, deps, true);
  if (failure) throw new Error(failure.error);
  return `written for the week of ${monday}`;
}

export function progressRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/progress", async (c) => c.json(await loadProgress(c.env.DB, deps.todayKey())));

  app.put("/measurement/:date", async (c) => {
    const date = c.req.param("date");
    const body = await c.req.json<{ waist_cm?: number | null; neck_cm?: number | null; hip_cm?: number | null }>();
    const waist = num(body.waist_cm, 50, 160);
    const neck = num(body.neck_cm, 25, 60);
    const hip = num(body.hip_cm, 60, 180);
    if (!DATE_RE.test(date) || waist === undefined || neck === undefined || hip === undefined) {
      return c.json({ error: "Enter the measurements in centimetres." }, 400);
    }
    await c.env.DB.prepare(
      "INSERT INTO measurement (date, waist_cm, neck_cm, hip_cm) VALUES (?, ?, ?, ?) ON CONFLICT (date) DO UPDATE SET waist_cm = excluded.waist_cm, neck_cm = excluded.neck_cm, hip_cm = COALESCE(excluded.hip_cm, hip_cm)",
    )
      .bind(date, waist, neck, hip)
      .run();
    return c.json(await loadProgress(c.env.DB, deps.todayKey()));
  });

  app.put("/benchmark/:date", async (c) => {
    const date = c.req.param("date");
    const b = await c.req.json<Record<string, number | null>>();
    const v = {
      pushups: num(b.pushups, 0, 300),
      pullups: num(b.pullups, 0, 100),
      plank_sec: num(b.plank_sec, 0, 3600),
      run_km: num(b.run_km, 0.2, 50),
      run_min: num(b.run_min, 1, 600),
    };
    if (!DATE_RE.test(date) || Object.values(v).some((x) => x === undefined)) {
      return c.json({ error: "One of the benchmark numbers is out of range." }, 400);
    }
    await c.env.DB.prepare(
      `INSERT INTO benchmark (date, pushups, pullups, plank_sec, run_km, run_min) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (date) DO UPDATE SET pushups = excluded.pushups, pullups = excluded.pullups,
         plank_sec = excluded.plank_sec, run_km = excluded.run_km, run_min = excluded.run_min`,
    )
      .bind(date, v.pushups, v.pullups, v.plank_sec, v.run_km, v.run_min)
      .run();
    return c.json(await loadProgress(c.env.DB, deps.todayKey()));
  });

  // Records that everything owed for a week so far has been paid, or removes that record.
  // The wanted state is sent, not toggled, so a double tap or a repeated request changes nothing.
  app.post("/stake/:week/settle", async (c) => {
    const week = c.req.param("week");
    const body = await c.req.json<{ paid?: boolean }>().catch(() => ({}) as { paid?: boolean });
    const ledger = await loadLedger(c.env.DB, deps.todayKey(), await Config.load(c.env.DB));
    const row = ledger.weeks.find((w) => w.week_start === week);
    if (!row) return c.json({ error: "Nothing is owed for that week." }, 404);
    if (body.paid === false) {
      await c.env.DB.prepare("DELETE FROM stake_settlement WHERE week_start = ?").bind(week).run();
    } else {
      await c.env.DB.prepare(
        "INSERT INTO stake_settlement (week_start, amount_inr) VALUES (?, ?) ON CONFLICT (week_start) DO UPDATE SET amount_inr = excluded.amount_inr, settled_at = datetime('now')",
      )
        .bind(week, row.owed_inr)
        .run();
    }
    return c.json(await loadProgress(c.env.DB, deps.todayKey()));
  });

  // Writes the Sunday review for the current week and sets next week's targets.
  app.post("/review", async (c) => {
    const failure = await writeWeekReview(c.env, deps);
    return failure ? c.json({ error: failure.error }, failure.status) : c.json(await loadProgress(c.env.DB, deps.todayKey()));
  });

  // One week as a card the person can share: how the days went, what the person trained, and any records.
  app.get("/recap", async (c) => {
    const today = deps.todayKey();
    const asked = c.req.query("week");
    if (asked !== undefined && (!validDate(asked) || weekStart(asked) !== asked || asked > today)) {
      return c.json({ error: "week must be a Monday, not in the future" }, 400);
    }
    const monday = asked ?? weekStart(today);
    const sunday = addDays(monday, 6);
    const db = c.env.DB;
    const cfg = await Config.load(db);
    const program = cfg.get("program", today);
    const ledger = await loadLedger(db, today, cfg);
    const all = await loadWorkouts(db);
    const weights = await db
      .prepare("SELECT date, weight_kg FROM day WHERE weight_kg IS NOT NULL AND date >= ? AND date <= ? ORDER BY date")
      .bind(addDays(monday, -7), sunday)
      .all<{ date: string; weight_kg: number }>();
    return c.json(
      buildRecap({
        monday,
        today,
        programStart: program.start,
        types: ledger.typeMap,
        workouts: all,
        weights: weights.results,
        streak: standing(ledger.typeMap, today, program.start).streak,
      }),
    );
  });

  return app;
}

/** Everything on the weekly card, worked out from the week's records. Pure, so it is tested. */
export function buildRecap(input: {
  monday: string;
  today: string;
  programStart: string;
  types: Map<string, DayType>;
  workouts: HistoryWorkout[];
  weights: { date: string; weight_kg: number }[];
  streak: number;
}) {
  const { monday, today, programStart, types, workouts, weights } = input;
  const sunday = addDays(monday, 6);
  const days = [];
  for (let d = monday; d <= sunday; d = addDays(d, 1)) days.push({ date: d, status: dayStatus(d, types.get(d) ?? null, { today, programStart }) });
  const inWeek = workouts.filter((w) => w.date >= monday && w.date <= sunday);
  const lifted = inWeek.filter((w) => w.source !== "watch").map(summarise);
  const watched = inWeek.filter((w) => w.source === "watch").flatMap((w) => w.exercises.flatMap((e) => e.sets));
  const average = (rows: { weight_kg: number }[]) => (rows.length ? rows.reduce((s, r) => s + r.weight_kg, 0) / rows.length : null);
  const thisWeek = average(weights.filter((w) => w.date >= monday));
  const lastWeek = average(weights.filter((w) => w.date < monday));
  return {
    week_start: monday,
    days,
    kept: days.filter((d) => d.status === "kept").length,
    missed: days.filter((d) => d.status === "miss").length,
    /** Days off: neither kept nor missed. */
    off: days.filter((d) => d.status === "off").length,
    /** True while every day so far is practice, so the card does not call them kept or missed. */
    practice: days.every((d) => d.status === "practice" || d.status === "future"),
    training_days: new Set(inWeek.map((w) => w.date)).size,
    sessions: lifted.length,
    sets: lifted.reduce((n, w) => n + w.sets, 0),
    volume_kg: lifted.reduce((n, w) => n + w.volume_kg, 0),
    watch_minutes: Math.round(watched.reduce((n, s) => n + (s.seconds ?? 0), 0) / 60),
    watch_km: Math.round(watched.reduce((n, s) => n + (s.distance_m ?? 0), 0) / 100) / 10,
    weight_avg_kg: thisWeek == null ? null : Math.round(thisWeek * 10) / 10,
    /** This week's average against last week's. Null unless both weeks have a weigh-in. */
    weight_change_kg: thisWeek == null || lastWeek == null ? null : Math.round((thisWeek - lastWeek) * 10) / 10,
    records: recordEvents(workouts).filter((r) => r.date >= monday && r.date <= sunday),
    streak: input.streak,
  };
}
