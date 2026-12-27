import { Hono } from "hono";
import { addDays } from "./streak";
import {
  Config,
  CONFIG_KEYS,
  DEFAULTS,
  EVENING_TIMES,
  kitNow,
  kitOn,
  nextMonday,
  type ChecklistItem,
  type ConfigKey,
  type Evening,
  type Goal,
  type Profile,
  type Program,
  type Reminder,
  type Reminders,
  type Rules,
  type Supplements,
  type Kit,
  type KitNow,
  type Training,
} from "./config";
import { EQUIPMENT, EQUIPMENT_NAME, exerciseById, loadCustoms, missingKit, resolveId, type Customs, type Equipment } from "./library";
import { fitExercise } from "./swaps";
import { trainingProblem } from "./plan";

type Env = { DB: D1Database };
type Deps = {
  todayKey: () => string;
  /** Fits today's plan to a change in what the person has to train with, if the person has not touched it. */
  refitPlan: (db: D1Database, date: string, before: Equipment[] | null) => Promise<void>;
};

import { cleanSupplements } from "./supplements";
import { goalReached, maintenanceKcal, maintenanceState } from "./maintenance";
import { programPhase, validDate } from "./status";
const between = (v: unknown, min: number, max: number): v is number => typeof v === "number" && v >= min && v <= max;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Returns a cleaned value, or a sentence saying what is wrong. */
const VALIDATE: { [K in ConfigKey]: (v: any, today: string, current: (typeof DEFAULTS)[K]) => (typeof DEFAULTS)[K] | string } = {
  rules: (v: Rules, _today, current) =>
    between(v?.protein_share, 0.5, 1) &&
    (v.protein_floor_g === undefined || between(v.protein_floor_g, 40, 200)) &&
    between(v?.set_share, 0.5, 1) &&
    between(v?.floor_ticks, 1, 6) &&
    between(v?.max_floors_per_week, 0, 4) &&
    between(v?.stake_second_miss_inr, 0, 10000) &&
    between(v?.stake_weekly_cap_inr, v.stake_second_miss_inr, 50000) &&
    (v.auto_light_steps === undefined || between(v.auto_light_steps, 1000, 30000)) &&
    (v.max_days_off_per_month === undefined || between(v.max_days_off_per_month, 0, 10))
      ? {
          protein_share: v.protein_share,
          ...(v.protein_floor_g != null ? { protein_floor_g: Math.round(v.protein_floor_g) } : {}),
          set_share: v.set_share,
          floor_ticks: Math.round(v.floor_ticks),
          max_floors_per_week: Math.round(v.max_floors_per_week),
          stake_second_miss_inr: Math.round(v.stake_second_miss_inr),
          stake_weekly_cap_inr: Math.round(v.stake_weekly_cap_inr),
          // An app build from before this rule does not send it; it keeps its value.
          auto_light_steps: Math.round(v.auto_light_steps ?? current.auto_light_steps),
          max_days_off_per_month: Math.round(v.max_days_off_per_month ?? current.max_days_off_per_month),
        }
      : "Shares must be between 50% and 100%, protein to close 40 to 200g, floor ticks 1 to 6, floors a week 0 to 4, steps 1,000 to 30,000, days off a month 0 to 10, and the weekly cap at least the cost of one miss.",
  checklist: (v: ChecklistItem[]) =>
    Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 10 &&
    v.every((i) => text(i?.label, 40) && i.label.trim() && text(i?.quantity ?? "", 40) && between(i?.protein_g, 0, 100) && between(i?.kcal, 0, 1500))
      ? v.map((i, n) => ({
          // Keys stay stable so a tick made before an edit still matches its item.
          key: text(i.key, 40) && i.key ? i.key : `item_${Date.now().toString(36)}_${n}`,
          label: i.label.trim(),
          quantity: (i.quantity ?? "").trim(),
          protein_g: i.protein_g,
          kcal: Math.round(i.kcal),
        }))
      : "The checklist needs 1 to 10 items, each with a name, protein from 0 to 100g and calories from 0 to 1,500.",
  habits: (v: { key: string; label: string; detail: string }[]) =>
    Array.isArray(v) && v.length <= 12 && v.every((h) => text(h?.label, 40) && h.label.trim() && text(h?.detail ?? "", 80))
      ? v.map((h, n) => ({
          key: text(h.key, 40) && h.key ? h.key : `habit_${Date.now().toString(36)}_${n}`,
          label: h.label.trim(),
          detail: (h.detail ?? "").trim(),
        }))
      : "Up to 12 habits, each with a name.",
  supplements: (v: unknown) => cleanSupplements(v),
  goal: (v: Goal, today) =>
    between(v?.weight_kg, 40, 150) && between(v?.body_fat_pct, 5, 35) && between(v?.weekly_loss_kg, 0, 1) && validDate(v?.date) && v.date > today
      ? { weight_kg: v.weight_kg, body_fat_pct: v.body_fat_pct, date: v.date, weekly_loss_kg: v.weekly_loss_kg }
      : "Goal weight must be 40 to 150kg, body fat 5 to 35%, weekly loss 0 to 1kg, and the date in the future.",
  profile: (v: Profile) =>
    text(v?.about, 600) && text(v?.equipment, 800) && text(v?.diet, 600) && text(v?.schedule, 600) && text(v?.notes, 600)
      ? { about: v.about, equipment: v.equipment, diet: v.diet, schedule: v.schedule, notes: v.notes }
      : "Each section can be up to about 600 characters.",
  reminders: (v: Partial<Reminders>, _today, current) => {
    const ids = Object.keys(DEFAULTS.reminders) as (keyof Reminders)[];
    // A reminder the sender does not know about keeps its current setting, so an app build
    // from before a reminder was added can still save the ones it has.
    const next = Object.fromEntries(ids.map((id) => [id, v?.[id] ?? current[id]])) as Reminders;
    const ok = !!v && typeof v === "object" && ids.every((id) => typeof next[id]?.enabled === "boolean" && between(next[id].hour, 0, 23) && between(next[id].minute, 0, 59));
    if (!ok) return "Each reminder needs an on or off setting and a valid time.";
    return Object.fromEntries(ids.map((id) => [id, { enabled: next[id].enabled, hour: Math.round(next[id].hour), minute: Math.round(next[id].minute) }])) as Reminders;
  },
  // Switching it moves reminders and a supplement moment with it, so it has its own route.
  evening: () => "Evening training is switched on and off, not edited.",
  kit_now: () => "What you have right now is switched on and off, not edited.",
  program: (v: Program, today, current) => {
    // Only the start date is set here. Maintenance has its own route, because starting it also sets calories.
    if (today >= current.start) return "The program has started, so its start date can no longer be moved.";
    return validDate(v?.start) && v.start >= today
      ? { ...current, start: v.start }
      : "The start date must be a real date, today or later.";
  },
  kit: (v: Kit) => {
    const places = ["home", "gym", "park", "anywhere"] as const;
    const ok = (list: unknown) => Array.isArray(list) && list.length <= EQUIPMENT.length && list.every((x) => EQUIPMENT.includes(x));
    if (!v || typeof v !== "object" || !places.every((p) => ok(v[p]))) return "Pick equipment from the list for each place.";
    return Object.fromEntries(places.map((p) => [p, [...new Set(v[p])]])) as Kit;
  },
  training: (v: Training) => {
    const problem = trainingProblem(v);
    if (problem) return problem;
    return {
      days: [...new Set(v.days)].sort(),
      order: v.order,
      optional: v.optional,
      sessions: v.sessions.map((s) => ({
        key: s.key,
        title: s.title.trim(),
        place: s.place,
        minutes: s.minutes,
        ...(s.week ? { week: s.week.trim() } : {}),
        exercises: s.exercises.map((e) => ({
          name: e.name.trim(),
          sets: e.sets,
          target: e.target.trim(),
          rest_seconds: e.rest_seconds,
          note: e.note.trim(),
          ...(e.add_kg ? { add_kg: e.add_kg } : {}),
          ...(e.id ? { id: e.id } : {}),
          ...(e.kind ? { kind: e.kind } : {}),
          ...(e.types?.some((t) => t !== "normal") ? { types: e.types } : {}),
          ...(e.ramp ? { ramp: { ...(e.ramp.sets ? { sets: e.ramp.sets } : {}), ...(e.ramp.target ? { target: e.ramp.target } : {}) } } : {}),
        })),
      })),
    };
  },

};

async function snapshot(db: D1Database, today: string) {
  const cfg = await Config.load(db);
  const targets = await db
    .prepare("SELECT effective_from, kcal, protein_g, steps, reason FROM target_set WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1")
    .bind(today)
    .first<{ effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null }>();
  const now = targets ?? { effective_from: today, kcal: 2000, protein_g: 120, steps: 8000, reason: null };
  // The next change already scheduled: one made here, or the coach's targets for next week.
  // A later row with the same numbers (the seeded start, a review that changed nothing) is not a change.
  const targetsPending = await db
    .prepare(
      `SELECT effective_from, kcal, protein_g, steps, reason FROM target_set
       WHERE effective_from > ? AND (kcal != ? OR protein_g != ? OR steps != ?) ORDER BY effective_from LIMIT 1`,
    )
    .bind(today, now.kcal, now.protein_g, now.steps)
    .first<{ effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null }>();
  const weights = await db
    .prepare("SELECT weight_kg FROM day WHERE weight_kg IS NOT NULL AND date > date(?, '-7 days') AND date <= ?")
    .bind(today, today)
    .all<{ weight_kg: number }>();
  const average = weights.results.length
    ? Math.round((weights.results.reduce((sum, r) => sum + r.weight_kg, 0) / weights.results.length) * 10) / 10
    : null;
  const program = cfg.get("program", today);
  const goal = cfg.get("goal", today);
  const pendingRules = cfg.pending("rules", today);
  const pendingChecklist = cfg.pending("checklist", today);
  return {
    today,
    targets: now,
    targets_pending: targetsPending ?? null,
    checklist_pending: pendingChecklist ? { from: pendingChecklist.from, checklist: pendingChecklist.value } : null,
    // Targets and the checklist decide whether today can be closed, so an edit starts tomorrow.
    next_day: addDays(today, 1),
    goal,
    profile: cfg.get("profile", today),
    checklist: cfg.get("checklist", today),
    habits: cfg.get("habits", today),
    supplements: cfg.get("supplements", today),
    reminders: cfg.get("reminders", today),
    /** Evening training: since when, or null in the morning routine; and the times switching it on sets. */
    evening_since: cfg.get("evening", today).since,
    evening_times: EVENING_TIMES,
    training: cfg.get("training", today),
    kit: cfg.get("kit", today),
    /** What the person has to train with right now, while that is not their usual kit; null otherwise. */
    kit_now: kitNow(cfg, today),
    /** Everything the person can say the person has. */
    equipment: EQUIPMENT.map((key) => ({ key, name: EQUIPMENT_NAME[key] })),
    /**
     * Exercises in each routine that need something the person does not have there, keyed by routine.
     * While the person has other kit right now, an exercise with a stand-in the person can do is not flagged.
     */
    kit_flags: kitFlags(cfg.get("training", today), kitOn(cfg, today), await loadCustoms(db), kitNow(cfg, today)?.has ?? null),
    /** How many exercises in each routine are done as a stand-in while the person has other kit right now, keyed by routine. */
    kit_swaps: kitSwaps(cfg.get("training", today), await loadCustoms(db), kitNow(cfg, today)?.has ?? null),
    program,
    program_started: today >= program.start,
    phase: programPhase(today, program.start, program.maintenance_from),
    /** The band the person is holding, once maintaining; null while losing weight. */
    maintenance: maintenanceState(program, today, average, goal),
    /** Their 7-day average is at the goal weight, so maintenance can sensibly begin. */
    goal_reached: goalReached(program, today, average, weights.results.length, goal),
    /** What calories would be set to if maintenance began today. Null without a weigh-in this week. */
    maintenance_kcal_estimate: average == null ? null : maintenanceKcal(average),
    rules: cfg.get("rules", today),
    // A rule change waits for the next Monday, so a rule cannot be loosened on the day it would bite.
    rules_pending: pendingRules ? { from: pendingRules.from, rules: pendingRules.value } : null,
    rules_change_from: nextMonday(today),
  };
}

/** For each routine, the exercises that need equipment its place lacks. */
export function kitFlags(training: Training, kit: Kit, customs: Customs, now: Equipment[] | null = null): Record<string, { index: number; name: string; missing: string[] }[]> {
  const out: Record<string, { index: number; name: string; missing: string[] }[]> = {};
  for (const s of training.sessions) {
    const flags = s.exercises.flatMap((planned, index) => {
      const e = fitExercise(planned, now, customs);
      const missing = missingKit(exerciseById(resolveId(e.name, e.id, customs), customs), kit[s.place] ?? []);
      return missing.length ? [{ index, name: e.name, missing: missing.map((m) => EQUIPMENT_NAME[m]) }] : [];
    });
    if (flags.length) out[s.key] = flags;
  }
  return out;
}

/** For each routine, how many of its exercises are swapped for a stand-in with what the person has right now. */
export function kitSwaps(training: Training, customs: Customs, now: Equipment[] | null): Record<string, number> {
  const out: Record<string, number> = {};
  if (!now) return out;
  for (const s of training.sessions) {
    const n = s.exercises.filter((e) => fitExercise(e, now, customs) !== e).length;
    if (n) out[s.key] = n;
  }
  return out;
}

/** The supplement moment that follows training, which moves with it. */
const AFTER_TRAINING = "after_training";

/** What switching evening training on or off changes. Pure, so it is tested. */
export function eveningSwitch(on: boolean, today: string, evening: Evening, reminders: Reminders, supplements: Supplements): { evening: Evening; reminders: Reminders; supplements: Supplements } {
  const moveMoment = (to: { hour: number; minute: number } | null | undefined): Supplements =>
    to ? { ...supplements, moments: supplements.moments.map((m) => (m.key === AFTER_TRAINING ? { ...m, hour: to.hour, minute: to.minute } : m)) } : supplements;
  if (!on) {
    const b = evening.before;
    return {
      evening: { since: null, before: null },
      reminders: b ? { ...reminders, wake: b.wake, session: b.session, whey: b.whey } : { ...reminders, session: { ...reminders.session, enabled: false } },
      supplements: moveMoment(b?.after_training),
    };
  }
  const moment = supplements.moments.find((m) => m.key === AFTER_TRAINING);
  const at = (r: Reminder, t: { hour: number; minute: number }): Reminder => ({ ...r, hour: t.hour, minute: t.minute });
  const { wake, session, after } = EVENING_TIMES;
  // Someone already waking later than this is not woken earlier.
  const wakesLater = reminders.wake.hour * 60 + reminders.wake.minute > wake.hour * 60 + wake.minute;
  return {
    evening: {
      since: today,
      before: { wake: reminders.wake, session: reminders.session, whey: reminders.whey, after_training: moment ? { hour: moment.hour, minute: moment.minute } : null },
    },
    reminders: { ...reminders, wake: wakesLater ? reminders.wake : at(reminders.wake, wake), session: { enabled: true, ...session }, whey: at(reminders.whey, after) },
    supplements: moveMoment(moment ? after : null),
  };
}

/** Cleans a training plan as Settings would save it. Used by routes that save a routine from a workout. */
export const cleanTraining = (v: Training) => VALIDATE.training(v, "", v);

export function settingsRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/settings", async (c) => c.json(await snapshot(c.env.DB, deps.todayKey())));

  app.put("/settings/targets", async (c) => {
    const v = await c.req.json<{ kcal: number; protein_g: number; steps: number }>();
    if (!between(v?.kcal, 1500, 3500) || !between(v?.protein_g, 100, 220) || !between(v?.steps, 2000, 30000)) {
      return c.json({ error: "Calories must be 1,500 to 3,500, protein 100 to 220g and steps 2,000 to 30,000." }, 400);
    }
    const today = deps.todayKey();
    // Today's day is judged against today's targets; a change cannot lower the bar it is about to be measured by.
    await c.env.DB.prepare(
      `INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason, source) VALUES (?, ?, ?, ?, 'Set by hand in Settings', 'hand')
       ON CONFLICT (effective_from) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g, steps = excluded.steps, reason = excluded.reason, source = 'hand'`,
    )
      .bind(addDays(today, 1), Math.round(v.kcal), Math.round(v.protein_g), Math.round(v.steps))
      .run();
    // A target set by hand holds until the next Sunday review changes it, so rows already
    // dated later (the seeded start, or the coach's next Monday) take the same numbers.
    await c.env.DB.prepare(
      "UPDATE target_set SET kcal = ?, protein_g = ?, steps = ?, reason = 'Set by hand in Settings', source = 'hand' WHERE effective_from > ?",
    )
      .bind(Math.round(v.kcal), Math.round(v.protein_g), Math.round(v.steps), addDays(today, 1))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  // Removes a rule change that has been scheduled but has not started.
  app.delete("/settings/rules/pending", async (c) => {
    const today = deps.todayKey();
    await c.env.DB.prepare("DELETE FROM config WHERE key = 'rules' AND effective_from > ?").bind(today).run();
    return c.json(await snapshot(c.env.DB, today));
  });

  // Starts or ends maintenance, from today. Starting it records the weight to hold (today's
  // 7-day average) and sets calories to an estimate of maintenance, which the coach then tunes
  // each Sunday. Ending it puts back the calories that were in force when maintenance began.
  app.post("/settings/maintenance", async (c) => {
    const body = await c.req.json<{ on?: unknown }>().catch(() => null);
    if (typeof body?.on !== "boolean") return c.json({ error: "Say whether maintenance is on or off." }, 400);
    const today = deps.todayKey();
    const db = c.env.DB;
    const cfg = await Config.load(db);
    const program = cfg.get("program", today);
    if (today < program.start) return c.json({ error: "Maintenance can only begin once the program has started." }, 409);
    const active = programPhase(today, program.start, program.maintenance_from) === "maintenance";
    if (body.on === active) return c.json(await snapshot(db, today));

    const targetOn = (date: string) =>
      db
        .prepare("SELECT kcal, protein_g, steps FROM target_set WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1")
        .bind(date)
        .first<{ kcal: number; protein_g: number; steps: number }>();
    const tomorrow = addDays(today, 1);
    // Protein and steps are carried from what is already due tomorrow, which may have been set by hand today.
    const current = (await targetOn(tomorrow)) ?? { kcal: 2000, protein_g: 120, steps: 8000 };
    let kcal: number;
    let next: Program;
    if (body.on) {
      const weights = await db
        .prepare("SELECT weight_kg FROM day WHERE weight_kg IS NOT NULL AND date > date(?, '-7 days') AND date <= ?")
        .bind(today, today)
        .all<{ weight_kg: number }>();
      if (!weights.results.length) {
        return c.json({ error: "Weigh in first. Maintenance holds the weight you are at, so it needs a weigh-in from the last week." }, 409);
      }
      const average = Math.round((weights.results.reduce((sum, r) => sum + r.weight_kg, 0) / weights.results.length) * 10) / 10;
      kcal = maintenanceKcal(average);
      next = { ...program, maintenance_from: today, maintenance_hold_kg: average };
    } else {
      // The day maintenance began was still judged against the cutting target.
      kcal = (await targetOn(program.maintenance_from!))?.kcal ?? 2000;
      next = { ...program, maintenance_from: null, maintenance_hold_kg: null };
    }
    const reason = body.on ? "Maintenance began" : "Back to losing weight";
    await db.batch([
      db
        .prepare(
          "INSERT INTO config (key, effective_from, body) VALUES ('program', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
        )
        .bind(today, JSON.stringify(next)),
      // Calories change tomorrow, like any target set by hand: today is judged against today's.
      db
        .prepare(
          `INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason, source) VALUES (?, ?, ?, ?, ?, 'maintenance')
           ON CONFLICT (effective_from) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g, steps = excluded.steps, reason = excluded.reason, source = 'maintenance'`,
        )
        .bind(tomorrow, kcal, current.protein_g, current.steps, reason),
      db.prepare("UPDATE target_set SET kcal = ?, reason = ?, source = 'maintenance' WHERE effective_from > ?").bind(kcal, reason, tomorrow),
    ]);
    return c.json(await snapshot(db, today));
  });

  // Switches evening training on or off. On: up later, train after work, whey and
  // the after-training supplements after that, and a reminder at training time. Off: the times
  // it moved go back to what they were. Everything else the person has set stays as it is.
  app.post("/settings/evening", async (c) => {
    const body = await c.req.json<{ on?: unknown }>().catch(() => null);
    if (typeof body?.on !== "boolean") return c.json({ error: "Say whether evening training is on or off." }, 400);
    const today = deps.todayKey();
    const db = c.env.DB;
    const cfg = await Config.load(db);
    if (body.on === (cfg.get("evening", today).since != null)) return c.json(await snapshot(db, today));
    const next = eveningSwitch(body.on, today, cfg.get("evening", today), cfg.get("reminders", today), cfg.get("supplements", today));
    await db.batch(
      (["evening", "reminders", "supplements"] as const).map((key) =>
        db
          .prepare("INSERT INTO config (key, effective_from, body) VALUES (?, ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')")
          .bind(key, today, JSON.stringify(next[key])),
      ),
    );
    return c.json(await snapshot(db, today));
  });

  // Says what the person has to train with right now, or goes back to their usual kit.
  // While it is on, each day's session is fitted to it and the coach is told. Today's plan is
  // fitted at once if the person has not started or changed it.
  app.post("/settings/kit-now", async (c) => {
    const body = await c.req.json<{ on?: unknown; has?: unknown; until?: unknown }>().catch(() => null);
    if (typeof body?.on !== "boolean") return c.json({ error: "Say whether this is on or off." }, 400);
    const today = deps.todayKey();
    const db = c.env.DB;
    const cfg = await Config.load(db);
    let next: KitNow = { since: null, until: null, has: [] };
    if (body.on) {
      const has = body.has ?? [];
      if (!Array.isArray(has) || has.length > EQUIPMENT.length || !has.every((x) => EQUIPMENT.includes(x))) return c.json({ error: "Pick what you have from the list." }, 400);
      const until = body.until ?? null;
      if (until !== null && !(validDate(until) && until >= today && until <= addDays(today, 90))) {
        return c.json({ error: "The last day must be a real date from today to 90 days ahead, or left empty to run until you switch it off." }, 400);
      }
      // Changing what the person has or the last day while it is on keeps the day it began.
      next = { since: kitNow(cfg, today) ? cfg.get("kit_now", today).since : today, until, has: EQUIPMENT.filter((x) => has.includes(x)) };
    }
    const before = kitNow(cfg, today)?.has ?? null;
    await db
      .prepare("INSERT INTO config (key, effective_from, body) VALUES ('kit_now', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')")
      .bind(today, JSON.stringify(next))
      .run();
    await deps.refitPlan(db, today, before);
    return c.json(await snapshot(db, today));
  });

  // Starts counting again from a later date, once the program has started. Every day before
  // the new start becomes practice: its misses and what they cost no longer count. The
  // start can only move forward, to a date from today to two weeks ahead.
  app.post("/settings/restart", async (c) => {
    const body = await c.req.json<{ start?: unknown }>().catch(() => null);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const program = cfg.get("program", today);
    if (today < program.start) return c.json({ error: "Counting has not started yet; change the start date instead." }, 409);
    if (!validDate(body?.start) || body.start < today || body.start > addDays(today, 14)) {
      return c.json({ error: "The new start must be a date from today to two weeks ahead." }, 400);
    }
    if (program.maintenance_from) return c.json({ error: "Counting cannot be restarted during maintenance." }, 409);
    await c.env.DB.prepare(
      "INSERT INTO config (key, effective_from, body) VALUES ('program', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
    )
      .bind(today, JSON.stringify({ ...program, start: body.start }))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  app.put("/settings/:key", async (c) => {
    const key = c.req.param("key") as ConfigKey;
    if (!CONFIG_KEYS.includes(key)) return c.json({ error: "unknown setting" }, 404);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const cleaned = (VALIDATE[key] as (v: unknown, today: string, current: unknown) => unknown)(
      await c.req.json().catch(() => null),
      today,
      cfg.get(key, today),
    );
    if (typeof cleaned === "string") return c.json({ error: cleaned }, 400);
    // Rules start next Monday and the checklist tomorrow, because both decide whether a day
    // can be closed. Everything else applies from today.
    const from = key === "rules" ? nextMonday(today) : key === "checklist" ? addDays(today, 1) : today;
    await c.env.DB.prepare(
      "INSERT INTO config (key, effective_from, body) VALUES (?, ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
    )
      .bind(key, from, JSON.stringify(cleaned))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  return app;
}
