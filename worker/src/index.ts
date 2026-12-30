import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { plannedSets, workingSetCount, noteSystem, writeNote, type Brief } from "./brief";
import { ahead, choices, firstPlan, position, roundOf, atPosition, REST, sessionAt, sessionByKey, type PlanRecord } from "./plan";
import { coachFailure, type FoodImage } from "./coach";
import { estimateFood, FOOD_SYSTEM } from "./food";
import { reviewSystem } from "./review";
import { carriedKcal, suggestedToday } from "./budget";
import { Config, type Asked, eveningTimes, kitNow, profileText, type Person, type PlannedSession, type Rules } from "./config";
import { signedIn, type AccessApp } from "./access";
import { dateKey, nightTime, setZone, todayKey } from "./clock";
import { distance, roundKg, setUnits, unitsRule, weightRange } from "./units";
import { credentials, hasCoach, server, type CoachEnv } from "./server";
import { FALLBACK_TARGETS, kcalFloor, proteinRange } from "./targets";
import { BACKUP_JSON, BACKUP_TABLES, backupRoutes, exportAll, saveBackup } from "./backup";
import { renderPage, type PageDay } from "./page";
import { fastingRoutes, fastNow, type RunningFast } from "./fasting";
import { hevyRoutes } from "./hevy";
import { daySupplements, dosesLine, supplementRoutes } from "./supplements";
import { aimsFrom, applyActivities, historyRoutes, lastTimes, loadWorkouts, trainingByDay } from "./history";
import { markApplied, opId, wasApplied, workoutRoutes } from "./workoutRoutes";
import { EQUIPMENT_NAME, kindFor, loadCustoms, resolveId, type Customs, type Equipment } from "./library";
import { fitExercises } from "./swaps";
import { doorState, guessesLeft, passValue, PIN_MAX_WRONG, type DoorState, PIN_COOKIE, PIN_REMEMBER_DAYS, PIN_WINDOW_MINUTES, readCookie, renderPinPage, sameText } from "./pin";
import { maintenanceState } from "./maintenance";
import { profileRoutes } from "./profile";
import { describeDay, loadLedger, progressRoutes, reviewIfMissing } from "./progress";
import { settingsRoutes } from "./settings";
import {
  autoClose,
  bestClose,
  closeOptions,
  dayStatus,
  dayOffBlocker,
  DAYS_OFF_AHEAD,
  DAYS_OFF_BACK,
  dayOffLocked,
  hasMoved,
  isLocked,
  validDate,
  programPhase,
  setsNeededForFull,
} from "./status";
import {
  addDays,
  DAY_TYPES,
  monthBounds,
  standing,
  weekStart,
  type DayType,
} from "./streak";
import { say } from "./text";

type Env = CoachEnv & {
  DB: D1Database;
  APP_TOKEN: string;
  /** Long random string in the link given to the accountability partner. */
  VIEW_TOKEN?: string;
  /** When set, the partner page asks for this PIN after the link. */
  VIEW_PIN?: string;
  /**
   * Cloudflare Access in front of the partner page: the team's address, the host the page is
   * served on, and the Access application's audience tag. With all three set the page asks for
   * the Access sign-in and no PIN; otherwise it asks for its PIN.
   */
  ACCESS_ISSUER?: string;
  PAGES_HOST?: string;
  ACCESS_AUD_PARTNER?: string;
  HEVY_API_KEY?: string;
  /** Where the weekly copies are kept. Without it the app works and no copies are made. */
  BACKUPS?: R2Bucket;
};
/** `cfg`: the settings as they were when the request arrived. A route that changes them reads them again. */
type AppEnv = { Bindings: Env; Variables: Asked };

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const NO_COACH = say.index.noAiKeyIsSet;
const LOCKED_MESSAGE = say.index.thatDayIsLockedNothing;

/**
 * A closed day has to keep deserving its type. After evidence on it changes (food logged or
 * corrected, a tick, a set, the weigh-in), the rules are checked again:
 * - a day closed for them moves to the best type it now earns, up or down, so a
 *   floor used at midnight is given back once the day earns light or full;
 * - a day the person closed that no longer earns its type drops to the best type it still earns;
 * - a day that earns nothing any more is reopened, with the reason kept on it.
 * So a day can never stay "kept" on evidence that is gone, and is never lost while it earns something.
 * A day off rests on no evidence, so nothing logged on it changes it.
 */
async function reopenIfUnearned(db: D1Database, date: string) {
  const day = await loadDay(db, date);
  if (!day.day_type || day.day_type === "off" || day.locked) return day;
  const by = day.closed_by ?? "hand";
  // A day the person closed keeps the word the person gave about a light day's exercises; one closed for them has no such word.
  const best = by === "auto" ? day.auto_close.type : bestClose(day.close_options);
  const reason = day.close_options.find((o) => o.type === day.day_type)?.blocked_by ?? (by === "auto" ? day.auto_close.held_back : null);
  const move = by === "auto" ? best !== day.day_type : !!reason;
  if (!move) return day;
  if (best && (await closeAs(db, date, best, by))) return loadDay(db, date);
  // The reason is kept on the day and shown until it is closed again, so a reopened day is
  // never a surprise miss.
  const label = { full: say.index.fullDay, light: say.index.lightDay, floor: say.index.emergencyFloor }[day.day_type];
  await db
    .prepare("UPDATE day SET day_type = NULL, closed_by = NULL, reopened_note = ?, updated_at = datetime('now') WHERE date = ?")
    .bind(say.index.thisDayWasClosedAs({ label, reason: reason ?? "" }).trim(), date)
    .run();
  return loadDay(db, date);
}

/**
 * Closes a day as a type, by hand or for them. Closing clears any reopened note. An emergency
 * floor checks the weekly limit inside the update itself, so two closes arriving together cannot
 * both take the last one, and a day off checks the month's allowance the same way. False only
 * when that limit is used up. The caller has checked the day qualifies.
 */
async function closeAs(db: D1Database, date: string, type: DayType, by: "hand" | "auto", onlyIfOpen = false): Promise<boolean> {
  // `onlyIfOpen`: the cron's close, which must not overwrite a close or reopen that landed
  // between its read and its write.
  const open = onlyIfOpen ? say.index.andDayTypeIsNull : "";
  if (type === "off") {
    const cfg = await Config.load(db);
    const month = monthBounds(date);
    const countFrom = [month.first, cfg.get("program", todayKey()).start].sort()[1];
    const marked = await db
      .prepare(
        `UPDATE day SET day_type = 'off', closed_by = ?5, reopened_note = NULL, updated_at = datetime('now')
         WHERE date = ?1${open} AND (SELECT COUNT(*) FROM day WHERE day_type = 'off' AND date >= ?2 AND date <= ?3 AND date != ?1) < ?4`,
      )
      .bind(date, countFrom, month.last, cfg.get("rules", date).max_days_off_per_month, by)
      .run();
    return marked.meta.changes > 0;
  }
  if (type !== "floor") {
    const r = await db
      .prepare(`UPDATE day SET day_type = ?, closed_by = ?, reopened_note = NULL, updated_at = datetime('now') WHERE date = ?${open}`)
      .bind(type, by, date)
      .run();
    return r.meta.changes > 0;
  }
  const monday = weekStart(date);
  const cfg = await Config.load(db);
  const limit = cfg.get("rules", date).max_floors_per_week;
  // Practice floors, before the program start, do not use up the allowance.
  const countFrom = [monday, cfg.get("program", todayKey()).start].sort()[1];
  const closed = await db
    .prepare(
      `UPDATE day SET day_type = 'floor', closed_by = ?5, reopened_note = NULL, updated_at = datetime('now')
       WHERE date = ?1${open} AND (SELECT COUNT(*) FROM day WHERE day_type = 'floor' AND date >= ?2 AND date <= ?3 AND date != ?1) < ?4`,
    )
    .bind(date, countFrom, addDays(monday, 6), limit, by)
    .run();
  return closed.meta.changes > 0;
}

/**
 * Closes yesterday for them if it is still open and its data earns a type: the best one (full,
 * then light if something shows the person moved, then an emergency floor). The cron runs it just after midnight, for the day that
 * has just ended, and just before midnight, for a day the person reopened to correct and left open,
 * which would otherwise lock as a miss. Running only then means it never closes a day while the person
 * is correcting it.
 */
async function closeYesterday(db: D1Database): Promise<{ date: string; closed: DayType | null }> {
  const date = addDays(todayKey(), -1);
  const day = await loadDay(db, date);
  if (day.locked || date < day.program_start) return { date, closed: null };
  // A day closed for them at the first run is brought up to what it earns by the second.
  if (day.day_type) return { date, closed: day.closed_by === "auto" ? (await reopenIfUnearned(db, date)).day_type : null };
  const type = day.auto_close.type;
  if (!type || !(await closeAs(db, date, type, "auto", true))) return { date, closed: null };
  // Evidence may have changed between the read and the write; settle it once more.
  return { date, closed: (await reopenIfUnearned(db, date)).day_type };
}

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

const app = new Hono<AppEnv>();

app.use("*", cors());

app.get("/", (c) => c.text("ok"));

const PAGE_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
/** Wrong PINs at the door inside the window. */
const wrongPins = async (db: D1Database, door: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM pin_attempt WHERE door = ? AND at > datetime('now', '-${PIN_WINDOW_MINUTES} minutes')`).bind(door).first<{ n: number }>())?.n ?? 0;
const LOCKED_PIN = say.index.tooManyWrongPinsTry(PIN_WINDOW_MINUTES);

/**
 * The partner page: it opens with a secret code in its link and then either a Cloudflare
 * Access sign-in or a PIN. With neither set up the page does not exist.
 */
type Door = { prefix: "r"; token?: string; pin?: string; cookie: string; access: AccessApp | null };
const accessApp = (env: Env, aud: string | undefined): AccessApp | null => (env.ACCESS_ISSUER && env.PAGES_HOST && aud ? { issuer: env.ACCESS_ISSUER, aud } : null);
const partnerDoor = (env: Env): Door => ({ prefix: "r", token: env.VIEW_TOKEN, pin: env.VIEW_PIN, cookie: PIN_COOKIE, access: accessApp(env, env.ACCESS_AUD_PARTNER) });
const homeOf = (door: Door) => `/${door.prefix}/${door.token}`;

/** Works out where this visitor stands at a door. The rules are `doorState` in pin.ts. */
async function standingAt(c: Context<AppEnv>, door: Door): Promise<DoorState> {
  const codeOk = !!door.token && sameText(c.req.param("token") ?? "", door.token);
  const pass = codeOk && door.pin ? readCookie(c.req.header("Cookie"), door.cookie) : null;
  const remembered = !!pass && sameText(pass, await passValue(door.token!, door.pin!));
  return doorState({
    codeOk,
    pinSet: !!door.pin,
    openWithoutPin: false,
    remembered,
    // Only counted when it can matter, so an open page costs no extra query.
    wrongInWindow: codeOk && door.pin && !remembered ? await wrongPins(c.env.DB, door.prefix) : 0,
  });
}

/**
 * A door behind Cloudflare Access. The page lives only on the host Access covers: asked for
 * anywhere else (the workers.dev address), a link is sent on to that host, where Access asks
 * for the sign-in. On that host the request must carry Access's token for this door's own
 * application, and then the code in the link still has to be right. No PIN is asked.
 */
async function accessGate(c: Context<AppEnv>, door: Door & { access: AccessApp }): Promise<Response | null> {
  const url = new URL(c.req.url);
  if (url.host !== c.env.PAGES_HOST) {
    return c.req.method === "GET" ? c.redirect(`https://${c.env.PAGES_HOST}${url.pathname}`, 302) : c.text(say.page.notFound, 404);
  }
  if ((await signedIn(c.req.header("Cf-Access-Jwt-Assertion"), door.access)) === null) {
    return c.text(say.page.onlyThroughAccess, 403, PAGE_HEADERS);
  }
  return door.token && sameText(c.req.param("token") ?? "", door.token) ? null : c.text(say.page.notFound, 404);
}

/** Returns the response to send when the visitor may not pass, or null when they may. */
async function gate(c: Context<AppEnv>, door: Door): Promise<Response | null> {
  if (door.access) return accessGate(c, { ...door, access: door.access });
  const state = await standingAt(c, door);
  if (state === "open") return null;
  if (state === "not_found") return c.text(say.page.notFound, 404);
  const locked = state === "locked";
  return c.html(renderPinPage(locked ? LOCKED_PIN : null, locked, homeOf(door)), locked ? 429 : 401, PAGE_HEADERS);
}

/** Handles the PIN box of a door: a right PIN sets that door's cookie; a wrong one is counted. */
async function enterPin(c: Context<AppEnv>, door: Door): Promise<Response> {
  // Behind Access there is no PIN box: whoever may pass is sent to the page, nobody else learns anything.
  if (door.access) return (await accessGate(c, { ...door, access: door.access })) ?? c.redirect(homeOf(door), 303);
  const state = await standingAt(c, door);
  if (state === "not_found") return c.text(say.page.notFound, 404);
  const home = homeOf(door);
  // Already in (remembered, or a page with no PIN): nothing to check.
  if (state === "open") return c.redirect(home, 303);
  if (state === "locked") return c.html(renderPinPage(LOCKED_PIN, true), 429, PAGE_HEADERS);
  const db = c.env.DB;
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const pin = typeof form.pin === "string" ? form.pin.trim() : "";
  // The guess is counted before it is checked, and the count is read back afterwards. Many
  // guesses sent at once therefore each see the others, and no more than the limit are checked.
  const attempt = await db.prepare("INSERT INTO pin_attempt (door) VALUES (?) RETURNING rowid AS id").bind(door.prefix).first<{ id: number }>();
  const made = await wrongPins(db, door.prefix);
  if (made > PIN_MAX_WRONG) return c.html(renderPinPage(LOCKED_PIN, true), 429, PAGE_HEADERS);
  if (!door.token || !door.pin || !sameText(pin, door.pin)) {
    await db.prepare("DELETE FROM pin_attempt WHERE at < datetime('now', '-1 day')").run();
    const left = guessesLeft(made);
    return left === 0
      ? c.html(renderPinPage(LOCKED_PIN, true), 429, PAGE_HEADERS)
      : c.html(renderPinPage(say.index.thatPinIsNotRight(left), false, home), 401, PAGE_HEADERS);
  }
  // A right PIN is not a wrong guess: take its count back.
  if (attempt) await db.prepare("DELETE FROM pin_attempt WHERE rowid = ?").bind(attempt.id).run();
  // Only this door's pages get the cookie, only over HTTPS, and scripts cannot read it.
  c.header(
    "Set-Cookie",
    `${door.cookie}=${await passValue(door.token, door.pin)}; Path=/${door.prefix}; Max-Age=${PIN_REMEMBER_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`,
  );
  return c.redirect(home, 303);
}

app.post("/r/:token", (c) => enterPin(c, partnerDoor(c.env)));

// Read-only progress page for the accountability partner. The secret in the link reaches the
// PIN box; the PIN (remembered on that phone for a month) reaches the page.
app.get("/r/:token", async (c) => {
  const refused = await gate(c, partnerDoor(c.env));
  if (refused) return refused;
  const db = c.env.DB;
  const cfg = await wake(c.env);
  const today = todayKey();
  const person = cfg.get("person", today);
  const programStart = cfg.get("program", today).start;
  const from = addDays(today, -13);
  const [types, days, food, briefs, sets, targets, firstWeight, habitTicks] = await db.batch([
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date >= ?").bind(programStart),
    db.prepare("SELECT date, weight_kg, day_type FROM day WHERE date >= ?").bind(from),
    db.prepare("SELECT date, SUM(protein_g) AS protein_g FROM food_entry WHERE date >= ? GROUP BY date").bind(from),
    db.prepare("SELECT date, body FROM brief WHERE date >= ?").bind(from),
    db.prepare("SELECT date, COUNT(*) AS n FROM session_set WHERE date >= ? AND set_type IS NOT 'warmup' GROUP BY date").bind(from),
    db.prepare("SELECT effective_from, protein_g FROM target_set ORDER BY effective_from"),
    db.prepare("SELECT weight_kg FROM day WHERE weight_kg IS NOT NULL ORDER BY date LIMIT 1"),
    db.prepare("SELECT date, key FROM habit_tick WHERE date >= ?").bind(from),
  ]);
  // Only ticks for habits on that day's list count, so one removed since cannot show as "6 of 3".
  const habitsDone = new Map<string, number>();
  for (const r of habitTicks.results as { date: string; key: string }[]) {
    if (cfg.get("habits", r.date).some((h) => h.key === r.key)) habitsDone.set(r.date, (habitsDone.get(r.date) ?? 0) + 1);
  }
  const typeMap = new Map((types.results as { date: string; day_type: DayType }[]).map((r) => [r.date, r.day_type]));
  const dayBy = new Map((days.results as { date: string; weight_kg: number | null }[]).map((r) => [r.date, r]));
  const foodBy = new Map((food.results as { date: string; protein_g: number }[]).map((r) => [r.date, r.protein_g]));
  const briefBy = new Map((briefs.results as { date: string; body: string }[]).map((r) => [r.date, JSON.parse(r.body) as Brief]));
  const setsBy = new Map((sets.results as { date: string; n: number }[]).map((r) => [r.date, r.n]));
  const targetRows = targets.results as { effective_from: string; protein_g: number }[];
  const targetFor = (d: string) =>
    [...targetRows].reverse().find((t) => t.effective_from <= d)?.protein_g ?? targetRows[0]?.protein_g ?? FALLBACK_TARGETS.protein_g;

  const list: PageDay[] = [];
  for (let d = today; d >= from; d = addDays(d, -1)) {
    const brief = briefBy.get(d);
    list.push({
      date: d,
      day_type: typeMap.get(d) ?? null,
      status: dayStatus(d, typeMap.get(d) ?? null, { today, programStart }),
      weight_kg: dayBy.get(d)?.weight_kg ?? null,
      protein_g: Math.round(foodBy.get(d) ?? 0),
      protein_target: targetFor(d),
      sets_done: setsBy.get(d) ?? 0,
      sets_planned: brief ? plannedSets(brief) : 0,
      session: brief?.session.title ?? null,
      habits_done: habitsDone.get(d) ?? 0,
      habits_total: cfg.get("habits", d).length,
    });
  }
  const snapshot = await loadDay(db, today);
  const ledger = await loadLedger(db, today, cfg);
  const weeks = ledger.weeks.filter((w) => w.remaining_inr > 0).map((w) => ({ ...w, owed_inr: w.remaining_inr }));
  return c.html(
    renderPage({
      today,
      streak: snapshot.standing.streak,
      // A day off today does not end a run of misses; only a kept day does.
      misses_in_a_row: snapshot.day_type && snapshot.day_type !== "off" ? 0 : snapshot.standing.misses_before_today,
      started: snapshot.standing.started,
      weight_avg_7d: snapshot.weight_avg_7d,
      weight_first: (firstWeight.results[0] as { weight_kg: number } | undefined)?.weight_kg ?? null,
      maintenance: snapshot.maintenance,
      owed_inr: ledger.owed_inr,
      weeks,
      days: list,
      program_start: programStart,
      rules: cfg.get("rules", today),
      name: person.name,
      currency: person.currency,
    }),
    200,
    PAGE_HEADERS,
  );
});

/** Reads what every request needs to know first: the person's time zone and units, and whether there is a coach. */
async function wake(env: Env): Promise<Config> {
  const cfg = await Config.load(env.DB);
  // The person row that is in force: their zone is not known yet, so the latest one is used.
  const person = cfg.get("person", "9999-12-31");
  setZone(person.time_zone);
  setUnits(person.units);
  server.coach = hasCoach(env);
  return cfg;
}

app.use("/v1/*", async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  if (!c.env.APP_TOKEN || !sameText(header, `Bearer ${c.env.APP_TOKEN}`)) {
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("cfg", await wake(c.env));
  await next();
});

app.use("/v1/day/:date/*", async (c, next) => {
  const date = c.req.param("date");
  // Nothing in the app looks further ahead, and working out a plan for the year 9999 takes seconds.
  if (!validDate(date) || date > addDays(todayKey(), 400)) return c.json({ error: say.common.badDate }, 400);
  await next();
});

type SetRow = {
  exercise_idx: number;
  set_idx: number;
  reps: number | null;
  weight_kg: number | null;
  set_type: string | null;
  seconds: number | null;
  distance_m: number | null;
  took_seconds: number | null;
};


/**
 * Sets toward a full day: every ticked set of the plan's workout except warm-ups, against the
 * sets the plan asked for. Swapping or adding exercises mid-workout still counts; removing some
 * means making the sets up elsewhere.
 */
function sessionProgress(brief: Brief | null, rows: SetRow[], rules: Rules) {
  const planned = brief ? plannedSets(brief) : 0;
  const done = brief
    ? rows.filter((r) => r.set_type !== "warmup" && r.set_idx < (brief.session.exercises[r.exercise_idx]?.sets ?? 0)).length
    : 0;
  return { done, planned, needed_for_full: setsNeededForFull(planned, rules) };
}

/**
 * The past days whose session from the plan may have been done, for `planRecords`. The database picks
 * the few facts out of each stored plan: reading three years of whole plans took most of the time a
 * request has on Cloudflare's free plan.
 */
const pastPlans = (db: D1Database, before: string) =>
  db
    .prepare(
      `SELECT b.date, json_extract(b.body, '$.key') AS key, json_extract(b.body, '$.planned_sets') AS planned,
         CASE WHEN json_extract(b.body, '$.planned_sets') IS NULL THEN b.body END AS body, d.day_type,
         (SELECT COUNT(*) FROM session_set s WHERE s.date = b.date AND s.set_type IS NOT 'warmup') AS sets
       FROM brief b LEFT JOIN day d ON d.date = b.date
       WHERE b.date < ? AND json_extract(b.body, '$.key') != 'rest'
         AND (d.day_type = 'full' OR EXISTS (SELECT 1 FROM session_set s WHERE s.date = b.date))`,
    )
    .bind(before);

/**
 * Whether each of those sessions was done: closed as full, or enough sets ticked for a full day under
 * that day's rules. Feeds plan.ts.
 */
function planRecords(rows: unknown[], cfg: Config): PlanRecord[] {
  return (rows as { date: string; key: string; planned: number | null; body: string | null; day_type: string | null; sets: number }[]).map((r) => {
    // A plan from before the count was stored with it.
    const planned = r.planned ?? plannedSets(JSON.parse(r.body!) as Brief);
    return { date: r.date, key: r.key, done: r.day_type === "full" || (planned > 0 && r.sets >= setsNeededForFull(planned, cfg.get("rules", r.date))) };
  });
}

/**
 * A session from the plan as stored in a day's brief: as it is done in `block`, with that
 * block's ramp applied, and fitted to what the person has right now when that is not their usual kit
 * (`has`).
 */
function sessionCopy(s: PlannedSession, block: number, has: Equipment[] | null = null, customs?: Customs): Brief["session"] {
  const at = sessionAt(s, block);
  return { title: at.title, place: at.place, minutes: at.minutes, exercises: fitExercises(at.exercises, has, customs) };
}

/**
 * After what the person has to train with changes: gives `date` its session again, fitted to the kit
 * now in force. Only when the plan is exactly as it was handed out under `before` (the kit in
 * force until now), with nothing ticked and the day open, so nothing the person did or changed is lost.
 */
async function refitPlan(db: D1Database, date: string, before: Equipment[] | null): Promise<void> {
  const row = await db.prepare("SELECT body FROM brief WHERE date = ?").bind(date).first<{ body: string }>();
  if (!row) return;
  const stored = JSON.parse(row.body) as Brief;
  if (!stored.key) return;
  const day = await loadDay(db, date);
  if (day.day_type || day.locked || day.workout.status !== "planned" || day.session_sets.length) return;
  const cfg = await Config.load(db);
  const session = sessionByKey(cfg.get("training", date), stored.key);
  if (!session) return;
  const customs = await loadCustoms(db);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(JSON.parse(JSON.stringify(b)));
  if (!same(stored.session, sessionCopy(session, day.plan.round, before, customs))) return;
  const copy = sessionCopy(session, day.plan.round, kitNow(cfg, date)?.has ?? null, customs);
  await db.prepare("UPDATE brief SET body = ? WHERE date = ?").bind(JSON.stringify({ ...stored, session: copy, planned_sets: workingSetCount(copy.exercises) }), date).run();
}

/**
 * Gives today its plan the first time it is opened: the next session in the order on a
 * training day, the rest-day walk otherwise. A day that already has a plan, or is closed, is
 * left alone. Only today: the days ahead are a forecast until they arrive.
 */
async function ensurePlan(db: D1Database, date: string, known?: Config): Promise<void> {
  if (date !== todayKey()) return;
  const existing = await db.prepare("SELECT 1 AS x FROM brief WHERE date = ?").bind(date).first();
  if (existing) return;
  // A day off marked ahead still gets its plan, so it is there if the person undoes the day off.
  const closed = await db.prepare("SELECT day_type FROM day WHERE date = ? AND day_type IS NOT NULL AND day_type != 'off'").bind(date).first();
  if (closed) return;
  const cfg = known ?? (await Config.load(db));
  const training = cfg.get("training", date);
  const n = position(training, planRecords((await pastPlans(db, date).all()).results, cfg), date);
  const key = firstPlan(training, date, n);
  const session = sessionByKey(training, key);
  if (!session) return;
  const now = kitNow(cfg, date);
  const copy = sessionCopy(session, roundOf(training, n), now?.has ?? null, now ? await loadCustoms(db) : undefined);
  const body: Brief = { key, session: copy, planned_sets: workingSetCount(copy.exercises), opening: "", focus: "", protein_plan: "" };
  // OR IGNORE: two requests opening the day at once give it one plan.
  await db.prepare("INSERT OR IGNORE INTO brief (date, body) VALUES (?, ?)").bind(date, JSON.stringify(body)).run();
  await applyActivities(db, date, todayKey());
}

/** The parts of the person the app's screens use. */
export const shownPerson = (p: Person) => ({ name: p.name, partner: p.partner, currency: p.currency, paid_to: p.paid_to, units: p.units });

/** Everything the app shows about a day. `known`: the settings, when the request has read them already. */
async function loadDay(db: D1Database, date: string, known?: Config) {
  const cfg = known ?? (await Config.load(db));
  const program = cfg.get("program", todayKey());
  const programStart = program.start;
  // The rules and checklist that were in force on this day, not today's.
  const rules = cfg.get("rules", date);
  const checklist = cfg.get("checklist", date);
  const habits = cfg.get("habits", date);
  const monday = weekStart(date);
  const sunday = addDays(monday, 6);
  const month = monthBounds(date);
  const [day, entries, targets, weights, types, brief, sets, ticks, weekFood, weekTargets, lastMeasure, lastBench, weekReview, monthOff, awayDays, doses, skips, fasts, extraWorkouts, watched, plans] = await db.batch([
    db.prepare("SELECT date, weight_kg, notes, day_type, steps, sleep_hours, lights_out, session_started_at, session_finished_at, reopened_note, closed_by FROM day WHERE date = ?").bind(date),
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
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date <= ? AND date >= ?").bind(addDays(weekStart(date), 6), programStart),
    db.prepare("SELECT body FROM brief WHERE date = ?").bind(date),
    db
      .prepare("SELECT exercise_idx, set_idx, reps, weight_kg, set_type, seconds, distance_m, took_seconds FROM session_set WHERE date = ? ORDER BY exercise_idx, set_idx")
      .bind(date),
    db.prepare("SELECT key FROM habit_tick WHERE date = ?").bind(date),
    db.prepare("SELECT date, SUM(kcal) AS kcal FROM food_entry WHERE date >= ? AND date <= ? GROUP BY date").bind(monday, sunday),
    db.prepare("SELECT effective_from, kcal FROM target_set WHERE effective_from <= ? ORDER BY effective_from").bind(sunday),
    db.prepare("SELECT date FROM measurement WHERE waist_cm IS NOT NULL ORDER BY date DESC LIMIT 1"),
    db.prepare("SELECT date FROM benchmark ORDER BY date DESC LIMIT 1"),
    db.prepare("SELECT week_start FROM review WHERE week_start = ?").bind(monday),
    // Days off already marked this month, not counting this day or practice days.
    db.prepare("SELECT COUNT(*) AS n FROM day WHERE day_type = 'off' AND date >= ? AND date <= ? AND date != ?").bind([month.first, programStart].sort()[1], month.last, date),
    // For the Away screen: days off and kept days in every month a day off can reach.
    db.prepare("SELECT date, day_type FROM day WHERE day_type IS NOT NULL AND date >= ? AND date <= ?").bind([monthBounds(addDays(todayKey(), -DAYS_OFF_BACK)).first, programStart].sort()[1], monthBounds(addDays(todayKey(), DAYS_OFF_AHEAD)).last),
    db.prepare("SELECT moment, supplement, status FROM supplement_dose WHERE date = ?").bind(date),
    db.prepare("SELECT thing FROM skip WHERE date = ?").bind(date),
    fastNow(db),
    db
      .prepare(
        `SELECT w.id, w.title, w.started_at, w.finished_at, (SELECT COUNT(*) FROM extra_set s WHERE s.workout_id = w.id) AS sets
         FROM extra_workout w WHERE w.date = ? ORDER BY w.created_at`,
      )
      .bind(date),
    db.prepare("SELECT id, type, title, started_at, minutes, distance_m FROM activity WHERE date = ? ORDER BY started_at").bind(date),
    pastPlans(db, date),
  ]);
  const ticked = new Set((ticks.results as { key: string }[]).map((r) => r.key));
  const doseRows = doses.results as { moment: string; supplement: string; status: string }[];
  const skippedThings = new Set((skips.results as { thing: string }[]).map((r) => r.thing));
  const fast = (fasts.results[0] as RunningFast | undefined) ?? null;
  const extraRows = extraWorkouts.results as { id: string; title: string; started_at: string | null; finished_at: string | null; sets: number }[];
  const dayActivities = watched.results as { id: string; type: string; title: string; started_at: string; minutes: number; distance_m: number | null }[];

  const rows = entries.results as FoodRow[];
  const done = new Set(rows.map((r) => r.checklist_key).filter(Boolean));
  const recent = weights.results as { date: string; weight_kg: number }[];
  const avg = recent.length
    ? roundKg(recent.reduce((s, r) => s + r.weight_kg, 0) / recent.length)
    : null;

  const dayRow = day.results[0] as
    | {
        weight_kg: number | null;
        notes: string | null;
        day_type: DayType | null;
        steps: number | null;
        sleep_hours: number | null;
        lights_out: string | null;
        session_started_at: string | null;
        session_finished_at: string | null;
        reopened_note: string | null;
        closed_by: "hand" | "auto" | null;
      }
    | undefined;
  const typeMap = new Map(
    (types.results as { date: string; day_type: DayType }[]).map((r) => [r.date, r.day_type]),
  );
  const briefRow = brief.results[0] as { body: string } | undefined;
  const storedBrief = briefRow ? (JSON.parse(briefRow.body) as Brief) : null;
  // Each exercise named with its library entry, so the app can show its picture (older plans name them only).
  const parsedBrief = storedBrief
    ? { ...storedBrief, session: { ...storedBrief.session, exercises: storedBrief.session.exercises.map((e) => ({ ...e, id: resolveId(e.name, e.id) })) } }
    : null;
  const setRows = sets.results as SetRow[];
  const today = todayKey();
  const totalProtein = Math.round(rows.reduce((sum, r) => sum + r.protein_g, 0));
  const targetRow = (targets.results[0] as { kcal: number; protein_g: number; steps: number }) ?? FALLBACK_TARGETS;
  const standingNow = standing(typeMap, date, programStart);
  const progress = sessionProgress(parsedBrief, setRows, rules);
  // Where the training plan stands on this day, and the two weeks after it.
  const training = cfg.get("training", date);
  const placeInOrder = position(training, planRecords(plans.results, cfg), date);
  const planKey = parsedBrief?.key ?? null;
  const kitToday = kitNow(cfg, date);
  // Their own exercises matter to the days ahead only while sessions are being fitted to other kit.
  const aheadCustoms = cfg.get("kit_now", date).since ? await loadCustoms(db) : undefined;

  // Calories are budgeted across the week (Monday to Sunday): a big day is absorbed by the
  // days that remain, so one meal out is never a failure on its own.
  const kcalRows = weekTargets.results as { effective_from: string; kcal: number }[];
  const kcalTargetOn = (d: string) => [...kcalRows].reverse().find((t) => t.effective_from <= d)?.kcal ?? targetRow.kcal;
  const eatenBy = new Map((weekFood.results as { date: string; kcal: number }[]).map((r) => [r.date, r.kcal]));
  let weekTarget = 0;
  let eatenBefore = 0;
  let targetFromToday = 0;
  for (let d = monday; d <= sunday; d = addDays(d, 1)) {
    weekTarget += kcalTargetOn(d);
    if (d < date) eatenBefore += eatenBy.get(d) ?? 0;
    else targetFromToday += kcalTargetOn(d);
  }
  const daysLeft = Math.round((Date.parse(sunday) - Date.parse(date)) / 86_400_000) + 1;
  // See budget.ts: going over always counts, coming in under only on a fully logged day.
  const earlier = [];
  for (let d = monday; d < date; d = addDays(d, 1)) {
    earlier.push({ target_kcal: kcalTargetOn(d), eaten_kcal: eatenBy.get(d) ?? null });
  }
  const carried = carriedKcal(earlier);
  const suggested = suggestedToday(targetRow.kcal, earlier, daysLeft, kcalFloor(cfg.get("person", date).sex));

  // Sunday routine: what is due this week.
  const daysSince = (d: string | undefined) => (d ? Math.round((Date.parse(date) - Date.parse(d)) / 86_400_000) : null);
  const sinceMeasure = daysSince((lastMeasure.results[0] as { date: string } | undefined)?.date);
  const sinceBench = daysSince((lastBench.results[0] as { date: string } | undefined)?.date);

  const options = closeOptions({
    date,
    today,
    weight_kg: dayRow?.weight_kg ?? null,
    protein_g: totalProtein,
    protein_target: targetRow.protein_g,
    checklist_ticks: done.size,
    floors_this_week: standingNow.floors_this_week,
    has_plan: parsedBrief != null,
    sets_done: progress.done,
    sets_planned: progress.planned,
  }, rules);
  const offUsed = (monthOff.results[0] as { n: number } | undefined)?.n ?? 0;
  const offBlocker = dayOffBlocker({ date, today, programStart, day_type: dayRow?.day_type ?? null, used_this_month: offUsed }, rules);
  // From a week back, but not into the practice days before counting starts.
  const awayFrom = [addDays(today, -DAYS_OFF_BACK), [programStart, today].sort()[0]].sort()[1];
  const awayUntil = addDays(today, DAYS_OFF_AHEAD);
  const awayLimits: { from: string; max: number }[] = [];
  for (let d = awayFrom; d <= awayUntil; d = addDays(d, 1)) {
    const max = cfg.get("rules", d).max_days_off_per_month;
    if (awayLimits.at(-1)?.max !== max) awayLimits.push({ from: d, max });
  }
  const moved = hasMoved(
    {
      sets: setRows.filter((r) => r.set_type !== "warmup").length + extraRows.reduce((n, w) => n + w.sets, 0),
      watch_sessions: dayActivities.length,
      steps: dayRow?.steps ?? null,
    },
    rules,
  );
  const sessionReminder = cfg.get("reminders", date).session;

  return {
    date,
    week_budget: {
      target_kcal: weekTarget,
      eaten_before_today_kcal: eatenBefore,
      carried_kcal: carried,
      days_left: daysLeft,
      /** Today's calories once the week so far is taken into account. */
      suggested_today_kcal: suggested,
    },
    due: {
      is_sunday: new Date(`${date}T00:00:00Z`).getUTCDay() === 0,
      measurements: sinceMeasure == null || sinceMeasure >= 6,
      benchmarks: sinceBench == null || sinceBench >= 27,
      review: weekReview.results.length === 0,
      days_since_benchmarks: sinceBench,
    },
    phase: programPhase(today, programStart, program.maintenance_from),
    /** The band the person is holding, once maintaining; null while losing weight. */
    maintenance: maintenanceState(program, today, avg, cfg.get("goal", today)),
    status: dayStatus(date, dayRow?.day_type ?? null, {
      today,
      programStart,
    }),
    locked: isLocked(date, today),
    close_options: options,
    /**
     * Whether this day can be marked as a day off, and the month's allowance.
     * `used_this_month` does not count this day.
     */
    day_off: { allowed: offBlocker === null, blocked_by: offBlocker, used_this_month: offUsed, max_per_month: rules.max_days_off_per_month },
    /**
     * Being away, in one place, whichever day this is: the days a day off can
     * be marked or undone on (a week back to 3 weeks ahead), the days off in those months, and
     * the days already kept, which the app does not offer to turn off. `limits` is the month's
     * allowance and the day each number starts, since a change to it waits for a Monday.
     */
    away: {
      from: awayFrom,
      until: awayUntil,
      days_off: (awayDays.results as { date: string; day_type: DayType }[]).filter((r) => r.day_type === "off").map((r) => r.date),
      kept: (awayDays.results as { date: string; day_type: DayType }[]).filter((r) => r.day_type !== "off" && r.date >= awayFrom).map((r) => r.date),
      max_days_off_per_month: cfg.get("rules", today).max_days_off_per_month,
      limits: awayLimits,
    },
    /** Who the app is for, as far as a screen needs to know, and whether there is an AI coach. */
    person: shownPerson(cfg.get("person", date)),
    coach: server.coach,
    /** What it would close itself as if left now, and why light is held back when it is. */
    auto_close: autoClose(options, moved, rules),
    /** What the person has to train with on this day, while that is not their usual kit; null otherwise. */
    kit_now: kitToday ? { ...kitToday, text: kitToday.has.length ? kitToday.has.map((x) => EQUIPMENT_NAME[x]).join(", ") : say.index.noEquipment } : null,
    /** When the person trains, if not straight after waking: evening training, or a session reminder the person set. */
    train_at: sessionReminder.enabled ? { hour: sessionReminder.hour, minute: sessionReminder.minute } : null,
    weight_kg: dayRow?.weight_kg ?? null,
    notes: dayRow?.notes ?? null,
    day_type: dayRow?.day_type ?? null,
    /** Who closed it: the person did, or it closed itself as the best its data earned. */
    closed_by: dayRow?.day_type ? (dayRow.closed_by ?? "hand") : null,
    /** Why a day that had been closed is open again, until it is closed once more. */
    reopened_note: dayRow?.day_type ? null : (dayRow?.reopened_note ?? null),
    steps: dayRow?.steps ?? null,
    /** The fast running now, whichever day this is, so the app can keep its goal reminder. Never part of closing. */
    fast,
    sleep_hours: dayRow?.sleep_hours ?? null,
    lights_out: dayRow?.lights_out ?? null,
    program_start: programStart,
    standing: standingNow,
    // Monday to Sunday of this day's week, for the strip at the top of Home.
    week: Array.from({ length: 7 }, (_, n) => {
      const d = addDays(weekStart(date), n);
      return { date: d, day_type: typeMap.get(d) ?? null, status: dayStatus(d, typeMap.get(d) ?? null, { today, programStart }) };
    }),
    max_floors_per_week: rules.max_floors_per_week,
    /** Protein checklist ticks an emergency floor needs. */
    floor_ticks: rules.floor_ticks,
    brief: parsedBrief,
    session_sets: setRows,
    /** The workout's life: not started, in progress, or finished. */
    workout: {
      status: dayRow?.session_finished_at ? "finished" : dayRow?.session_started_at ? "active" : "planned",
      started_at: dayRow?.session_started_at ?? null,
      finished_at: dayRow?.session_finished_at ?? null,
      // Measured here, so a phone with the wrong time still shows the right duration.
      elapsed_seconds: dayRow?.session_started_at
        ? Math.max(0, Math.round(((dayRow.session_finished_at ? Date.parse(dayRow.session_finished_at) : Date.now()) - Date.parse(dayRow.session_started_at)) / 1000))
        : 0,
    },
    /** The training plan around this day. See plan.ts. */
    plan: {
      /** This day's plan: a session key, "rest", or null for a plan from before the training plan. */
      key: planKey,
      is_rest: planKey === REST,
      /** The next session in the order, still to be done. */
      next: { key: atPosition(training, placeInOrder), title: sessionByKey(training, atPosition(training, placeInOrder))?.title ?? "" },
      /** Sessions done so far, and which block (one time through the order) this is. */
      done_count: placeInOrder,
      round: roundOf(training, placeInOrder),
      order_length: training.order.length,
      /** "Block 1, week A" for a session from the order; null for rest or an optional session. */
      label: planKey != null && planKey === atPosition(training, placeInOrder)
        ? say.index.block({ round: roundOf(training, placeInOrder), week: sessionByKey(training, planKey)?.week })
        : null,
      /** What this day's plan can be changed to, with names. */
      choices: choices(training, placeInOrder, planKey).map((key) => ({ key, title: sessionByKey(training, key)!.title, optional: training.optional.includes(key) })),
      // Each day ahead as it will be done: fitted to what the person has on that day.
      ahead: ahead(training, date, placeInOrder, planKey).map((d) => ({ ...d, exercises: fitExercises(d.exercises, kitNow(cfg, d.date)?.has ?? null, aheadCustoms) })),
      days: training.days,
    },
    session_progress: progress,
    /** Workouts done besides the plan. They never count toward closing the day. */
    extras: extraRows.map((w) => ({
      id: w.id,
      title: w.title,
      sets: w.sets,
      status: w.finished_at ? "finished" : w.started_at ? "active" : "planned",
      // Measured here, like the plan's workout, so the minimised bar resumes at the right time.
      elapsed_seconds: w.started_at && !w.finished_at ? Math.max(0, Math.round((Date.now() - Date.parse(w.started_at)) / 1000)) : 0,
    })),
    weight_avg_7d: avg,
    weight_days_in_avg: recent.length,
    /** What the watch recorded on this day: runs, walks, games. */
    activities: dayActivities,
    targets: targetRow,
    totals: {
      kcal: rows.reduce((sum, r) => sum + r.kcal, 0),
      protein_g: totalProtein,
    },
    entries: rows,
    checklist: checklist.map((item) => ({ ...item, done: done.has(item.key) })),
    // Daily habits: ticked, seen by the coach and on the
    // partner page, but not part of whether the day can be closed.
    habits: habits.map((h) => ({ ...h, done: ticked.has(h.key), skipped: !ticked.has(h.key) && skippedThings.has(`habit:${h.key}`) })),
    /** What the person chose not to do on this day: reminder jobs ("whey", "meal", "check", "sunday") and "habit:<key>". */
    skipped: [...skippedThings],
    /** What is due on this day, moment by moment, with what has been taken. */
    supplements: daySupplements(cfg.get("supplements", date), date, doseRows),
  };
}

app.get("/v1/day/:date", async (c) => {
  const date = c.req.param("date");
  if (!validDate(date)) return c.json({ error: say.common.badDate }, 400);
  const cfg = c.get("cfg");
  const day = await loadDay(c.env.DB, date, cfg);
  // Once a day: today has no plan until it is first opened.
  if (day.brief || date !== todayKey()) return c.json(day);
  await ensurePlan(c.env.DB, date, cfg);
  return c.json(await loadDay(c.env.DB, date, cfg));
});

app.put("/v1/day/:date", async (c) => {
  const date = c.req.param("date");
  if (!validDate(date)) return c.json({ error: say.common.badDate }, 400);
  const body = await c.req.json<{
    weight_kg?: number | null;
    notes?: string | null;
    day_type?: DayType | null;
    steps?: number | null;
    sleep_hours?: number | null;
    lights_out?: string | null;
  }>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: say.index.sendTheFieldsToChange }, 400);
  // Refused before anything is written. All a locked day still takes is a day off, marked or undone, for a week.
  if (isLocked(date, todayKey())) {
    const now = (await c.env.DB.prepare("SELECT day_type FROM day WHERE date = ?").bind(date).first<{ day_type: DayType | null }>())?.day_type ?? null;
    const dayOff = Object.keys(body).length === 1 && (body.day_type === "off" || (body.day_type === null && now === "off"));
    const refused = dayOff ? dayOffLocked({ date, today: todayKey(), day_type: now }) : LOCKED_MESSAGE;
    if (refused) return c.json({ error: refused }, 409);
  }
  if (body.weight_kg != null && !(body.weight_kg > 30 && body.weight_kg < 250)) {
    return c.json({ error: say.index.enterAWeightFrom(weightRange(30, 250)) }, 400);
  }
  if (
    (body.steps != null && !(body.steps >= 0 && body.steps < 200000)) ||
    (body.sleep_hours != null && !(body.sleep_hours >= 0 && body.sleep_hours <= 24)) ||
    (body.lights_out != null && !/^\d{2}:\d{2}$/.test(body.lights_out))
  ) {
    return c.json({ error: say.index.stepsSleepHoursOrLights }, 400);
  }
  if (body.day_type != null && !DAY_TYPES.includes(body.day_type)) {
    return c.json({ error: say.index.dayTypeMustBeFull }, 400);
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
      null,
      0,
      body.steps != null ? Math.round(body.steps) : null,
      "steps" in body ? 1 : 0,
      body.sleep_hours ?? null,
      "sleep_hours" in body ? 1 : 0,
      body.lights_out ?? null,
      "lights_out" in body ? 1 : 0,
    )
    .run();

  // The day type is the one guarded transition: everything else sent in the same request is
  // saved first, then the rules are checked against the day as it now stands.
  if ("day_type" in body) {
    if (body.day_type != null) {
      const current = await loadDay(c.env.DB, date, c.get("cfg"));
      const blocked = body.day_type === "off" ? current.day_off.blocked_by : current.close_options.find((o) => o.type === body.day_type)?.blocked_by;
      if (blocked) return c.json({ error: blocked, day: current }, 409);
    }
    if (body.day_type == null) {
      await c.env.DB.prepare("UPDATE day SET day_type = NULL, closed_by = NULL, updated_at = datetime('now') WHERE date = ?").bind(date).run();
    } else if (!(await closeAs(c.env.DB, date, body.day_type, "hand"))) {
      const rules = c.get("cfg").get("rules", date);
      return c.json(
        {
          error:
            body.day_type === "off"
              ? say.index.youHaveUsedAllDays(rules.max_days_off_per_month)
              : say.index.youHaveUsedAllEmergency(rules.max_floors_per_week),
        },
        409,
      );
    }
    return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
  }
  // Clearing or changing the weigh-in on a closed day can take away what it was closed on.
  return c.json(await reopenIfUnearned(c.env.DB, date));
});

app.post("/v1/day/:date/log", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{ text?: string; image?: FoodImage }>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: say.index.textOrImageRequired }, 400);
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  if (!body.text?.trim() && !body.image) return c.json({ error: say.index.textOrImageRequired }, 400);
  if ((body.text?.length ?? 0) > 2000) return c.json({ error: say.index.thatIsTooLongDescribe }, 400);
  if (body.image && !IMAGE_TYPES.includes(body.image.media_type)) {
    return c.json({ error: say.index.unsupportedImageType }, 400);
  }
  if (!hasCoach(c.env)) {
    return c.json({ error: NO_COACH }, 503);
  }

  let result;
  try {
    const cfg = c.get("cfg");
    const before = await loadDay(c.env.DB, date, c.get("cfg"));
    result = await estimateFood(
      credentials(c.env),
      body,
      profileText(cfg.get("profile", date), cfg.get("goal", date), before.maintenance, eveningTimes(cfg, date), kitNow(cfg, date), cfg.get("person", date)),
      {
        ticked: before.checklist.filter((i) => i.done).map((i) => say.index.gProtein({ label: i.label, quantity: i.quantity, proteinG: i.protein_g })),
        logged: before.entries.filter((e) => e.source !== "checklist").map((e) => say.index.descriptionAndQuantity({ description: e.description, quantity: e.quantity })),
      },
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
  // Food logged can lift a day closed for them at midnight to a better type.
  return c.json({ added: result.entries, note: result.note, day: await reopenIfUnearned(c.env.DB, date) });
});

// Everything the coach is told besides the day's numbers, word for word, to read and not to change.
// The one part that can be changed is its voice, in Settings.
app.get("/v1/coach/told", async (c) => {
  const today = todayKey();
  const cfg = c.get("cfg");
  const day = await loadDay(c.env.DB, today);
  const person = cfg.get("person", today);
  const voice = cfg.get("voice", today).text;
  const about = profileText(cfg.get("profile", today), cfg.get("goal", today), day.maintenance, eveningTimes(cfg, today), kitNow(cfg, today), person);
  return c.json({
    about,
    note: noteSystem(voice) + unitsRule(),
    review: reviewSystem(person, { floor: kcalFloor(person.sex), ...proteinRange(day.weight_avg_7d) }, voice) + unitsRule(),
    food: FOOD_SYSTEM,
  });
});

const WEEKDAYS = [say.index.sunday, say.index.monday, say.index.tuesday, say.index.wednesday, say.index.thursday, say.index.friday, say.index.saturday];
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

// Writes the coach's note for the day (opening, focus, protein) once. Pass { refresh: true } to
// write it again. The session is the plan's and is never touched here.
app.post("/v1/day/:date/brief", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{ refresh?: boolean }>().catch(() => ({}) as { refresh?: boolean });
  if (!validDate(date)) return c.json({ error: say.common.badDate }, 400);
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  await ensurePlan(c.env.DB, date, c.get("cfg"));
  const today = await loadDay(c.env.DB, date, c.get("cfg"));
  if (!today.brief) return c.json({ error: say.index.thereIsNoPlanFor }, 409);
  if (today.brief.opening && !body.refresh) return c.json(today);
  if (!hasCoach(c.env)) {
    return c.json({ error: NO_COACH }, 503);
  }

  const from = addDays(date, -7);
  const briefCfgEarly = c.get("cfg");
  const habitRows = await c.env.DB.prepare("SELECT date, key FROM habit_tick WHERE date >= ? AND date < ?")
    .bind(from, date)
    .all<{ date: string; key: string }>();
  const habitLabels = new Map(briefCfgEarly.get("habits", date).map((h) => [h.key, h.label]));
  const habitsBy = new Map<string, string[]>();
  for (const r of habitRows.results) {
    // A tick for a habit no longer on the list is left out, not shown by its raw key.
    const label = habitLabels.get(r.key);
    if (label) habitsBy.set(r.date, [...(habitsBy.get(r.date) ?? []), label]);
  }
  const pastDoses = await c.env.DB.prepare("SELECT date, moment, supplement, status FROM supplement_dose WHERE date >= ? AND date < ?")
    .bind(from, date)
    .all<{ date: string; moment: string; supplement: string; status: string }>();
  const pastSkips = await c.env.DB.prepare("SELECT date, thing FROM skip WHERE date >= ? AND date < ?").bind(from, date).all<{ date: string; thing: string }>();
  /** What the person chose to skip on a past day, in words: "Whey", "Stretching". */
  const skippedOn = (on: string) =>
    pastSkips.results
      .filter((r) => r.date === on)
      .map((r) => (r.thing.startsWith("habit:") ? habitLabels.get(r.thing.slice(6)) : SKIP_LABEL[r.thing]))
      .filter((label): label is string => !!label);
  /** "4 of 5" for a past day, or null when nothing was due. */
  const supplementsOn = (on: string) => {
    const day = daySupplements(briefCfgEarly.get("supplements", on), on, pastDoses.results.filter((r) => r.date === on));
    return dosesLine(day);
  };
  const [days, food, briefs, pastSets] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT date, weight_kg, day_type, steps, sleep_hours, lights_out FROM day WHERE date >= ? AND date < ?").bind(from, date),
    c.env.DB.prepare(
      "SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g FROM food_entry WHERE date >= ? AND date < ? GROUP BY date",
    ).bind(from, date),
    c.env.DB.prepare("SELECT date, body FROM brief WHERE date >= ? AND date < ?").bind(from, date),
    // Warm-ups never count, here as in every other count of sets done.
    c.env.DB.prepare("SELECT date, COUNT(*) AS n FROM session_set WHERE date >= ? AND date < ? AND set_type IS NOT 'warmup' GROUP BY date").bind(from, date),
  ]);
  const setsBy = new Map((pastSets.results as { date: string; n: number }[]).map((r) => [r.date, r.n]));
  // What the person trained each day, extra workouts and Hevy included, from the one place history is read.
  const customs = await loadCustoms(c.env.DB);
  const workouts = await loadWorkouts(c.env.DB);
  const trained = trainingByDay(workouts, from, addDays(date, -1));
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

  const watched = await c.env.DB.prepare("SELECT date, title, minutes, distance_m FROM activity WHERE date >= ? AND date <= ? ORDER BY started_at")
    .bind(from, date)
    .all<{ date: string; title: string; minutes: number; distance_m: number | null }>();
  const describeWatched = (on: string) =>
    watched.results
      .filter((a) => a.date === on)
      .map((a) => say.index.fromWatch({ title: a.title, minutes: Math.round(a.minutes), distance: a.distance_m ? distance(a.distance_m) : null }));

  // Only days the app knows something about; an untouched day before the person started is not a miss.
  const history = [];
  for (let d = from; d < date; d = addDays(d, 1)) {
    if (!dayBy.has(d) && !foodBy.has(d) && !briefBy.has(d) && !today.standing.started) continue;
    history.push({
      date: d,
      weekday: weekday(d),
      weight_kg: dayBy.get(d)?.weight_kg ?? null,
      day_type: describeDay(d, (dayBy.get(d)?.day_type as DayType | null | undefined) ?? null, todayKey(), today.program_start),
      kcal: foodBy.get(d)?.kcal ?? 0,
      protein_g: Math.round(foodBy.get(d)?.protein_g ?? 0),
      planned_session: briefBy.get(d)?.session.title ?? null,
      habits_done: habitsBy.get(d) ?? [],
      supplements_taken: supplementsOn(d),
      skipped: skippedOn(d),
      steps: dayBy.get(d)?.steps ?? null,
      sleep_hours: dayBy.get(d)?.sleep_hours ?? null,
      lights_out: dayBy.get(d)?.lights_out ?? null,
      sets_done: setsBy.get(d) ?? 0,
      sets_planned: briefBy.get(d) ? plannedSets(briefBy.get(d)!) : 0,
      logged: trained.get(d)?.logged ?? [],
      extra_workouts: trained.get(d)?.extra ?? [],
      from_watch: describeWatched(d),
    });
  }

  const briefCfg = c.get("cfg");
  const session = today.brief.session;
  // The same last time and aim the workout screen shows (workoutRoutes.ts).
  const planned = session.exercises.map((e) => ({ ...e, kind: kindFor(e, customs) }));
  const aims = aimsFrom(planned, lastTimes(workouts, planned, date, `app:${date}`, customs));
  let note;
  try {
    note = await writeNote(
      credentials(c.env),
      {
        date,
        weekday: weekday(date),
        weight_kg: today.weight_kg,
        weight_avg_7d: today.weight_avg_7d,
        week_budget: today.week_budget,
        voice: briefCfg.get("voice", date).text,
        profile: profileText(briefCfg.get("profile", date), briefCfg.get("goal", date), today.maintenance, eveningTimes(briefCfg, date), kitNow(briefCfg, date), briefCfg.get("person", date)),
        maintenance: today.maintenance,
        watch_today: describeWatched(date),
        last_night: { sleep_hours: today.sleep_hours, lights_out: today.lights_out },
        targets: today.targets,
        misses_before_today: today.standing.misses_before_today,
        floors_this_week: today.standing.floors_this_week,
        streak: today.standing.streak,
        session_today: {
          title: session.title,
          exercises: session.exercises.map((e, i) => say.index.exerciseAndAim({ name: e.name, sets: e.sets, target: e.target, aim: aims[i]?.text })),
        },
        coming_up: today.plan.ahead.slice(0, 4).map((d) => `${weekday(d.date)}: ${d.title}`),
        history,
      },
    );
  } catch (error) {
    const failure = coachFailure(error);
    if (!failure) throw error;
    return c.json({ error: failure.error }, failure.status);
  }

  // Read again just before writing, so a plan changed while the coach was writing keeps its session.
  const current = await c.env.DB.prepare("SELECT body FROM brief WHERE date = ?").bind(date).first<{ body: string }>();
  if (!current) return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
  const merged: Brief = { ...(JSON.parse(current.body) as Brief), ...note };
  await c.env.DB.prepare("UPDATE brief SET body = ? WHERE date = ?").bind(JSON.stringify(merged), date).run();
  return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
});

// Changes a day's plan: to the next session in the order (training on a rest day), to rest
// (skipping today's session, which moves to the next training day), or to an optional session.
// Sets already ticked belong to the old session, so they are cleared.
app.post("/v1/day/:date/plan", async (c) => {
  const date = c.req.param("date");
  if (!validDate(date)) return c.json({ error: say.common.badDate }, 400);
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  if (date > todayKey()) return c.json({ error: say.index.thatDayHasNotCome }, 409);
  const body = await c.req.json<{ key?: unknown }>().catch(() => null);
  await ensurePlan(c.env.DB, date, c.get("cfg"));
  const day = await loadDay(c.env.DB, date, c.get("cfg"));
  if (day.day_type) return c.json({ error: say.index.thisDayIsAlreadyClosed }, 409);
  if (typeof body?.key !== "string") return c.json({ error: say.index.sayWhichSession }, 400);
  if (body.key === day.plan.key) return c.json(day);
  const cfg = c.get("cfg");
  // Today's choices, or any routine in the library done instead (it does not move the order).
  const isRoutine = body.key !== REST && sessionByKey(cfg.get("training", date), body.key) != null;
  if (!day.plan.choices.some((choice) => choice.key === body.key) && !isRoutine) return c.json({ error: say.index.thatSessionIsNotOne }, 409);
  const session = sessionByKey(cfg.get("training", date), body.key)!;
  const block = day.plan.round;
  const note = day.brief ? { opening: day.brief.opening, focus: day.brief.focus, protein_plan: day.brief.protein_plan } : { opening: "", focus: "", protein_plan: "" };
  const now = kitNow(cfg, date);
  const copy = sessionCopy(session, block, now?.has ?? null, now ? await loadCustoms(c.env.DB) : undefined);
  const next: Brief = { ...note, key: body.key, session: copy, planned_sets: workingSetCount(copy.exercises) };
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO brief (date, body) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET body = excluded.body, created_at = datetime('now')",
    ).bind(date, JSON.stringify(next)),
    c.env.DB.prepare("DELETE FROM session_set WHERE date = ?").bind(date),
    c.env.DB.prepare("UPDATE day SET session_started_at = NULL, session_finished_at = NULL WHERE date = ?").bind(date),
    // The ticks are gone, so what the watch recorded may tick the new plan.
    c.env.DB.prepare("UPDATE activity SET applied = 0 WHERE date = ?").bind(date),
  ]);
  await applyActivities(c.env.DB, date, todayKey());
  return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
});

// Starts the workout (or resumes a finished one), and finishes it.
app.post("/v1/day/:date/session/:action{start|finish}", async (c) => {
  const date = c.req.param("date");
  const action = c.req.param("action");
  if (isLocked(date, todayKey())) return c.json({ error: say.index.thatDayIsLocked }, 409);
  const day = await loadDay(c.env.DB, date, c.get("cfg"));
  if (!day.brief) return c.json({ error: say.index.thereIsNoPlanTo }, 409);
  const now = new Date().toISOString();
  if (action === "start") {
    // Resuming carries the clock on from where it stopped: the start time moves forward by
    // however long the workout sat finished, so that gap is not counted as training.
    const { started_at, finished_at } = day.workout;
    const start =
      started_at && finished_at
        ? new Date(Date.parse(started_at) + (Date.now() - Date.parse(finished_at))).toISOString()
        : (started_at ?? now);
    await c.env.DB.prepare(
      `INSERT INTO day (date, session_started_at) VALUES (?1, ?2)
       ON CONFLICT (date) DO UPDATE SET session_started_at = ?2, session_finished_at = NULL, updated_at = datetime('now')`,
    )
      .bind(date, start)
      .run();
  } else {
    if (!day.workout.started_at) return c.json({ error: say.index.theWorkoutHasNotBeen }, 409);
    await c.env.DB.prepare("UPDATE day SET session_finished_at = ?, updated_at = datetime('now') WHERE date = ?").bind(now, date).run();
  }
  return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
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
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  const day = await loadDay(c.env.DB, date, c.get("cfg"));
  const exercise = Number.isInteger(body?.exercise) ? day.brief?.session.exercises[body.exercise] : undefined;
  const okNumber = (v: unknown, max: number) => v == null || (typeof v === "number" && v >= 0 && v <= max);
  if (!okNumber(body.reps, 1000) || !okNumber(body.weight_kg, 1000)) {
    return c.json({ error: say.index.repsOrWeightOutOf }, 400);
  }
  if (!exercise || !Number.isInteger(body.set) || !(body.set >= 0 && body.set < exercise.sets)) {
    return c.json({ error: say.index.noSuchSetInTodays }, 404);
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
  return c.json(await reopenIfUnearned(c.env.DB, date));
});

/** The `done` a tick asks for, or null from an app too old to say, which means the other way round from now. */
async function wantedDone(req: { json: <T>() => Promise<T> }): Promise<boolean | null> {
  const body = await req.json<{ done?: unknown } | null>().catch(() => null);
  return typeof body?.done === "boolean" ? body.done : null;
}

app.post("/v1/day/:date/habit/:key", async (c) => {
  const date = c.req.param("date");
  const key = c.req.param("key");
  const cfg = c.get("cfg");
  if (!cfg.get("habits", date).some((h) => h.key === key)) return c.json({ error: say.index.unknownHabit }, 404);
  if (isLocked(date, todayKey())) return c.json({ error: say.index.thatDayIsLocked }, 409);
  const done = await wantedDone(c.req);
  const removed = done === true ? null : await c.env.DB.prepare("DELETE FROM habit_tick WHERE date = ? AND key = ?").bind(date, key).run();
  if (done ?? !removed?.meta.changes) {
    await c.env.DB.prepare("INSERT OR IGNORE INTO habit_tick (date, key) VALUES (?, ?)").bind(date, key).run();
  }
  // Doing it, or un-doing it, replaces a skip.
  await c.env.DB.prepare("DELETE FROM skip WHERE date = ? AND thing = ?").bind(date, `habit:${key}`).run();
  return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
});

// Records supplements as taken, skipped, or neither. With `supplement` it is that one; without,
// everything due at the moment. `status` is "taken", "skipped" or "none"; the older `taken`
// true or false still works.
app.post("/v1/day/:date/supplement", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{ moment?: unknown; supplement?: unknown; taken?: unknown; status?: unknown }>().catch(() => null);
  const status = body?.status === "taken" || body?.status === "skipped" || body?.status === "none" ? body.status : typeof body?.taken === "boolean" ? (body.taken ? "taken" : "none") : null;
  if (!body || typeof body.moment !== "string" || !status || (body.supplement !== undefined && typeof body.supplement !== "string")) {
    return c.json({ error: say.index.sendTheMomentAStatus }, 400);
  }
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  const db = c.env.DB;
  const current = await db.prepare("SELECT moment, supplement, status FROM supplement_dose WHERE date = ?").bind(date).all<{ moment: string; supplement: string; status: string }>();
  const due = daySupplements((await Config.load(db)).get("supplements", date), date, current.results).moments.find((m) => m.key === body.moment);
  // Skipping a whole moment leaves alone what has already been taken.
  const wanted = due?.items.filter((i) => (body.supplement === undefined ? !(status === "skipped" && i.taken) : i.key === body.supplement)) ?? [];
  if (!due?.items.length || (body.supplement !== undefined && !wanted.length)) return c.json({ error: say.index.nothingIsDueThen }, 404);
  if (wanted.length) {
    await db.batch(
      wanted.map((i) =>
        status === "none"
          ? db.prepare("DELETE FROM supplement_dose WHERE date = ? AND moment = ? AND supplement = ?").bind(date, body.moment, i.key)
          : db
              .prepare(
                `INSERT INTO supplement_dose (date, moment, supplement, status) VALUES (?, ?, ?, ?)
                 ON CONFLICT (date, moment, supplement) DO UPDATE SET status = excluded.status, taken_at = datetime('now')`,
              )
              .bind(date, body.moment, i.key, status),
      ),
    );
  }
  return c.json(await loadDay(db, date));
});

/** The reminder jobs that can be skipped for a day, and what the coach is told they are. The weigh-in and closing the day cannot be skipped: not doing either is a missed day. */
const SKIP_LABEL: Record<string, string> = { whey: say.index.whey, meal: say.index.loggingTheFirstMeal, check: say.index.theProteinTarget, sunday: say.index.theSundayReview };

// Records that the person is not doing something today, or takes that back. `thing` is one of the
// reminder jobs above or "habit:<key>". It answers that thing's reminders; it is never evidence
// for closing a day.
app.post("/v1/day/:date/skip", async (c) => {
  const date = c.req.param("date");
  const body = await c.req.json<{ thing?: unknown; skipped?: unknown }>().catch(() => null);
  if (!body || typeof body.thing !== "string" || typeof body.skipped !== "boolean") return c.json({ error: say.index.sendTheThingAndWhether }, 400);
  const cfg = c.get("cfg");
  const known = body.thing in SKIP_LABEL || (body.thing.startsWith("habit:") && cfg.get("habits", date).some((h) => `habit:${h.key}` === body.thing));
  if (!known) return c.json({ error: say.index.thatCannotBeSkipped }, 404);
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  await (body.skipped
    ? c.env.DB.prepare("INSERT OR IGNORE INTO skip (date, thing) VALUES (?, ?)").bind(date, body.thing)
    : c.env.DB.prepare("DELETE FROM skip WHERE date = ? AND thing = ?").bind(date, body.thing)
  ).run();
  return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
});

// Food typed in by hand, with its own numbers: for when there is no AI key, no signal to it, or
// the person already knows them.
app.post("/v1/day/:date/food", async (c) => {
  const date = c.req.param("date");
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  if (date > todayKey()) return c.json({ error: say.index.thatDayHasNotCome }, 409);
  const body = await c.req.json<{ id?: unknown; description?: unknown; quantity?: unknown; kcal?: unknown; protein_g?: unknown }>().catch(() => null);
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if (!description || description.length > 120) return c.json({ error: say.index.theNameNeeds1To }, 400);
  const quantity = typeof body?.quantity === "string" ? body.quantity.trim() : "";
  if (quantity.length > 60) return c.json({ error: say.index.theQuantityCanBeUp }, 400);
  const { kcal, protein_g } = body!;
  if (typeof kcal !== "number" || !(kcal >= 0 && kcal <= 5000) || typeof protein_g !== "number" || !(protein_g >= 0 && protein_g <= 300)) {
    return c.json({ error: say.index.caloriesMustBe0To }, 400);
  }
  // The phone sends it again when it lost the answer; it may already have been saved.
  const id = opId(body!.id);
  if (id && (await wasApplied(c.env.DB, id))) return c.json(await loadDay(c.env.DB, date, c.get("cfg")));
  try {
    await c.env.DB.batch([
      ...(id ? markApplied(c.env.DB, id) : []),
      c.env.DB.prepare("INSERT INTO food_entry (date, description, quantity, kcal, protein_g, source) VALUES (?, ?, ?, ?, ?, 'manual')").bind(date, description, quantity || null, Math.round(kcal), Math.round(protein_g * 10) / 10),
    ]);
  } catch (error) {
    // Both copies arrived at once: the other one was saved.
    if (!id || !(await wasApplied(c.env.DB, id))) throw error;
  }
  return c.json(await reopenIfUnearned(c.env.DB, date));
});

app.post("/v1/day/:date/checklist/:key", async (c) => {
  const date = c.req.param("date");
  const item = c.get("cfg").get("checklist", date).find((i) => i.key === c.req.param("key"));
  if (!item) return c.json({ error: say.index.unknownChecklistItem }, 404);
  if (isLocked(date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  const done = await wantedDone(c.req);
  const removed = done === true ? null : await c.env.DB.prepare("DELETE FROM food_entry WHERE date = ? AND checklist_key = ?").bind(date, item.key).run();
  if (done ?? !removed?.meta.changes) {
    await c.env.DB.prepare(
      // OR IGNORE: two overlapping taps must not fail on the one-tick-per-item rule.
      "INSERT OR IGNORE INTO food_entry (date, description, quantity, kcal, protein_g, source, checklist_key) VALUES (?, ?, ?, ?, ?, 'checklist', ?)",
    )
      .bind(date, item.label, item.quantity, item.kcal, item.protein_g, item.key)
      .run();
  }
  return c.json(await reopenIfUnearned(c.env.DB, date));
});

app.patch("/v1/food/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req
    .json<{ description?: string; quantity?: string | null; kcal?: number; protein_g?: number }>()
    .catch(() => null);
  const inRange = (v: unknown, max: number) => v === undefined || (typeof v === "number" && v >= 0 && v <= max);
  if (!body || typeof body !== "object" || !inRange(body.kcal, 5000) || !inRange(body.protein_g, 300)) {
    return c.json({ error: say.index.caloriesMustBe0To }, 400);
  }
  const description = body.description === undefined ? undefined : typeof body.description === "string" ? body.description.trim() : null;
  if (description !== undefined && (!description || description.length > 120)) {
    return c.json({ error: say.index.theNameNeeds1To }, 400);
  }
  const quantity =
    body.quantity === undefined ? undefined : body.quantity === null ? null : typeof body.quantity === "string" ? body.quantity.trim() : false;
  if (quantity === false || (typeof quantity === "string" && quantity.length > 60)) {
    return c.json({ error: say.index.theQuantityCanBeUp }, 400);
  }
  const row = await c.env.DB.prepare("SELECT * FROM food_entry WHERE id = ?").bind(id).first<FoodRow>();
  if (!row) return c.json({ error: say.index.notFound }, 404);
  if (isLocked(row.date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  // A checklist tick carries the checklist's own numbers; it is changed by editing the checklist.
  if (row.source === "checklist") return c.json({ error: say.index.aChecklistTickCannotBe }, 409);
  await c.env.DB.prepare("UPDATE food_entry SET description = ?, quantity = ?, kcal = ?, protein_g = ? WHERE id = ?")
    .bind(
      description ?? row.description,
      quantity === undefined ? row.quantity : quantity || null,
      Math.round(body.kcal ?? row.kcal),
      body.protein_g === undefined ? row.protein_g : Math.round(body.protein_g * 10) / 10,
      id,
    )
    .run();
  return c.json(await reopenIfUnearned(c.env.DB, row.date));
});

app.delete("/v1/food/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT date FROM food_entry WHERE id = ?").bind(id).first<{ date: string }>();
  if (!row) return c.json({ error: say.index.notFound }, 404);
  if (isLocked(row.date, todayKey())) return c.json({ error: LOCKED_MESSAGE }, 409);
  await c.env.DB.prepare("DELETE FROM food_entry WHERE id = ?").bind(id).run();
  return c.json(await reopenIfUnearned(c.env.DB, row.date));
});

app.get("/v1/weights", async (c) => {
  const days = Math.max(1, Math.min(Math.floor(Number(c.req.query("days") ?? 30)) || 30, 400));
  const rows = await c.env.DB.prepare(
    "SELECT date, weight_kg FROM day WHERE weight_kg IS NOT NULL ORDER BY date DESC LIMIT ?",
  )
    .bind(days)
    .all();
  return c.json({ weights: rows.results.reverse() });
});

app.route("/v1", hevyRoutes);
app.route("/v1", backupRoutes());

// Everything on record, as one JSON file, for backup. Photos are not included: they never leave the phone.
app.get("/v1/export", async (c) =>
  c.json(await exportAll(c.env.DB), 200, { "Content-Disposition": `attachment; filename="fit-export-${todayKey()}.json"` }),
);

// Replaces everything with the contents of an export file. Destructive, so it needs an explicit
// confirmation and is not offered in the app, only by `npm run restore`.
app.post("/v1/import", async (c) => {
  const body = await c.req.json<{ confirm?: string; data?: Record<string, unknown> }>().catch(() => null);
  if (body?.confirm !== "replace-everything" || !body.data || body.data.version !== 1) {
    return c.json({ error: say.index.sendConfirmReplaceEverythingData }, 400);
  }
  const counts: Record<string, number> = {};
  const db = c.env.DB;
  const stage = (table: string) => `${table}__restore`;
  // Check the whole file before touching anything.
  const plan: { table: string; columns: string[]; rows: Record<string, unknown>[] }[] = [];
  for (const table of BACKUP_TABLES) {
    const rows = body.data[table];
    // An older export may lack a table added since; leave that table as it is.
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) return c.json({ error: say.index.inTheFileIsNot(table) }, 400);
    if ((rows as unknown[]).some((row) => !row || typeof row !== "object")) return c.json({ error: say.index.hasARowThatIs(table) }, 400);
    // These columns hold JSON. One that cannot be read would stop the app, and the next restore with it.
    for (const [column, shape] of Object.entries(BACKUP_JSON[table] ?? {})) {
      const bad = (rows as Record<string, unknown>[]).findIndex((row) => !shape(row[column], row));
      if (bad >= 0) return c.json({ error: say.index.hasADamagedInRow({ table, column, bad: bad + 1 }) }, 400);
    }
    const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    const all = info.results.map((r) => r.name);
    const columns = [...new Set((rows as object[]).flatMap((row) => Object.keys(row)))];
    const unknown = columns.filter((col) => !all.includes(col));
    if (unknown.length) return c.json({ error: say.index.hasColumnsThisVersionDoes({ table, unknown: unknown.join(", ") }) }, 400);
    plan.push({ table, columns, rows: rows as Record<string, unknown>[] });
  }

  // Step 1: copy the file into staging tables. The real tables are not touched, so a failure
  // here (a bad row, a dropped connection) leaves the data exactly as it was.
  try {
    for (const { table, columns, rows } of plan) {
      await db.batch([
        db.prepare(`DROP TABLE IF EXISTS ${stage(table)}`),
        db.prepare(`CREATE TABLE ${stage(table)} AS SELECT * FROM ${table} WHERE 0`),
      ]);
      if (!rows.length) {
        counts[table] = 0;
        continue;
      }
      const insert = `INSERT INTO ${stage(table)} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
      for (let n = 0; n < rows.length; n += 80) {
        await db.batch(rows.slice(n, n + 80).map((row) => db.prepare(insert).bind(...columns.map((col) => row[col] ?? null))));
      }
      counts[table] = rows.length;
    }
    // Step 2: one transaction replaces every table from its staging copy. Either all of them
    // change or, if any row breaks a rule of the real table, none do.
    await db.batch(
      plan.flatMap(({ table, columns }) => [
        db.prepare(`DELETE FROM ${table}`),
        // Only the columns in the file, so one added since the backup was made takes its default.
        ...(columns.length ? [db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) SELECT ${columns.join(", ")} FROM ${stage(table)}`)] : []),
      ]),
    );
  } catch (error) {
    await db.batch(plan.map(({ table }) => db.prepare(`DROP TABLE IF EXISTS ${stage(table)}`))).catch(() => {});
    return c.json({ error: say.index.nothingWasChangedTheRestore((error as Error).message) }, 400);
  }
  await db.batch(plan.map(({ table }) => db.prepare(`DROP TABLE IF EXISTS ${stage(table)}`)));
  return c.json({ restored: counts });
});

app.route("/v1", settingsRoutes({ todayKey, refitPlan }));
app.route("/v1", profileRoutes({ todayKey }));
app.route("/v1", supplementRoutes({ todayKey }));
app.route("/v1", historyRoutes({ dateOf: dateKey, today: todayKey }));
app.route("/v1", workoutRoutes({ todayKey, loadDay, reopenIfUnearned, ensurePlan }));
app.route("/v1", fastingRoutes({ now: () => Date.now() }));
app.route("/v1", progressRoutes({ todayKey, coachFailure }));

/**
 * The night's work. The trigger fires every half hour (wrangler.jsonc) and this does nothing
 * except in the half hour before and the half hour after midnight where the person lives
 * (`nightTime` in clock.ts), so it runs twice a night: once just before midnight, once just after.
 * - Every run closes yesterday if it is still open and earns a type.
 * - On Sunday at 23:30 the week's review is written if the person has not written it, and at 00:05 on
 *   Monday it is tried again if that failed.
 * - Early on Monday a copy of everything is saved.
 * One job failing never stops the next.
 */
async function nightly(env: Env) {
  const job = async (name: string, work: () => Promise<unknown>) => {
    try {
      console.log(name, JSON.stringify(await work()));
    } catch (error) {
      console.error(`${name} failed`, (error as Error).message);
    }
  };
  await wake(env);
  if (!nightTime(new Date())) return;
  await job("auto-close", () => closeYesterday(env.DB));
  const today = todayKey();
  const weekdayNumber = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (weekdayNumber === 0 || weekdayNumber === 1) await job("auto-review", () => reviewIfMissing(env, { todayKey, coachFailure }));
  const bucket = env.BACKUPS;
  if (weekdayNumber === 1 && bucket) {
    // The 23:30 run on Monday finds the copy made at 00:05 and leaves it.
    await job("backup", async () => ((await bucket.head(`weekly/fit-${today}.json`)) ? say.index.alreadySaved : saveBackup(env.DB, bucket, today)));
  }
}

// The first match sorts all the routes. Done here, like the clock's formatters, it is not part of a request.
app.router.match("GET", "/");

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(nightly(env));
  },
} satisfies ExportedHandler<Env>;
