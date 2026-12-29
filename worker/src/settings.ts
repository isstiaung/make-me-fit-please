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
  type Person,
  type KitNow,
  type Training,
  USUAL_VOICE,
  VOICE_MAX,
  type Voice,
} from "./config";
import { EQUIPMENT, EQUIPMENT_NAME, exerciseById, loadCustoms, missingKit, resolveId, type Customs, type Equipment } from "./library";
import { fitExercise } from "./swaps";
import { minutesOf, setZone, todayKey as clockToday, validZone } from "./clock";
import { server } from "./server";
import { imperial, isUnits, roundKg, setUnits, weight, weightRange } from "./units";
import { FALLBACK_TARGETS, GOAL_TOO_LOW, goalTooLow, kcalFloor, mostWeeklyLoss, PACES, proteinRange, propose, targetsProblem, type Pace } from "./targets";
import { trainingProblem } from "./plan";
import { isStarter, STARTERS, starterPlan, switchPlan } from "./starters";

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

/** Checks who the app is for. `set_up` is kept as it is: only setup writes it. */
function cleanPerson(v: Partial<Person> | null, today: string, current: Person): Person | string {
  if (!v || typeof v !== "object") return "Send the details to save.";
  const year = Number(today.slice(0, 4));
  const next = { ...current, ...v, set_up: current.set_up };
  if (!text(next.name, 40) || !text(next.partner, 40) || !text(next.paid_to, 40)) return "Names can be up to 40 characters.";
  if (next.height_cm != null && !between(next.height_cm, 100, 230)) return imperial() ? "Height must be 3 ft 4 in to 7 ft 6 in." : "Height must be 100 to 230 cm.";
  if (next.birth_year != null && !between(next.birth_year, 1900, year)) return "Enter the year you were born.";
  if (next.birth_year != null && year - next.birth_year < 18) return "This app is for adults only.";
  if (next.sex != null && next.sex !== "male" && next.sex !== "female") return "Pick male, female, or leave it unset.";
  if (!validZone(next.time_zone)) return "That time zone is not one the server knows. Use a name such as Europe/London.";
  if (typeof next.currency !== "string" || !/^[A-Z]{3}$/.test(next.currency)) return "The currency is a three-letter code, such as USD or INR.";
  if (!isUnits(next.units)) return "Pick kilograms or pounds.";
  return {
    name: next.name.trim(),
    height_cm: next.height_cm == null ? null : Math.round(next.height_cm * 10) / 10,
    birth_year: next.birth_year == null ? null : Math.round(next.birth_year),
    sex: next.sex ?? null,
    time_zone: next.time_zone,
    currency: next.currency,
    units: next.units,
    partner: next.partner.trim(),
    paid_to: next.paid_to.trim(),
    set_up: current.set_up,
  };
}

/** Each returns a cleaned value, or a sentence saying what is wrong. */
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
    (v?.weight_kg == null || between(v.weight_kg, 35, 250)) &&
    (v?.body_fat_pct == null || between(v.body_fat_pct, 5, 50)) &&
    between(v?.weekly_loss_kg, 0, 1) &&
    (v?.date == null || (validDate(v.date) && v.date > today))
      ? { weight_kg: v.weight_kg ?? null, body_fat_pct: v.body_fat_pct ?? null, date: v.date ?? null, weekly_loss_kg: v.weekly_loss_kg }
      : `Goal weight must be ${weightRange(35, 250)}, body fat 5 to 50%, weekly loss 0 to ${weight(1)}, and the date in the future. Any but the weekly loss can be left empty.`,
  person: (v: Person, today, current) => cleanPerson(v, today, current),
  profile: (v: Profile) =>
    text(v?.about, 600) && text(v?.equipment, 800) && text(v?.diet, 600) && text(v?.schedule, 600) && text(v?.notes, 600)
      ? { about: v.about, equipment: v.equipment, diet: v.diet, schedule: v.schedule, notes: v.notes }
      : "Each section can be up to about 600 characters.",
  voice: (v: Voice) => (text(v?.text, VOICE_MAX) ? { text: v.text.trim() === USUAL_VOICE ? "" : v.text.trim() } : `Describe the voice in up to ${VOICE_MAX} characters.`),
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

/** What they weigh for the limits: the last weigh-in, however long ago. Null before the first. */
const lastWeight = async (db: D1Database, today: string): Promise<number | null> =>
  (await db.prepare("SELECT weight_kg FROM day WHERE weight_kg IS NOT NULL AND date <= ? ORDER BY date DESC LIMIT 1").bind(today).first<{ weight_kg: number }>())?.weight_kg ?? null;

/** The same weight the page's own limits go by: the 7-day average, or the last weigh-in without one. */
async function settingsWeight(db: D1Database, today: string): Promise<number | null> {
  const row = await db.prepare("SELECT AVG(weight_kg) AS kg FROM day WHERE weight_kg IS NOT NULL AND date > date(?, '-7 days') AND date <= ?").bind(today, today).first<{ kg: number | null }>();
  return row?.kg == null ? lastWeight(db, today) : roundKg(row.kg);
}

const personRow = (db: D1Database, person: Person, date: string) =>
  db
    .prepare("INSERT INTO config (key, effective_from, body) VALUES ('person', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')")
    .bind(date, JSON.stringify(person));

/**
 * Moves the settings that started on `from` back to `to`, when a new time zone makes it that day
 * again. What decides whether a day can be closed (the rules, the foods, the targets) stays where
 * it is, because `to` has already been judged by its own; unless everything was only set up that day.
 */
function bringBack(db: D1Database, from: string, to: string, firstDay: boolean): D1PreparedStatement[] {
  const which = firstDay ? "" : "AND key NOT IN ('rules', 'checklist')";
  return [
    db.prepare(`DELETE FROM config WHERE effective_from = ?1 AND key IN (SELECT key FROM config WHERE effective_from = ?2 ${which})`).bind(to, from),
    db.prepare(`UPDATE config SET effective_from = ?1 WHERE effective_from = ?2 ${which}`).bind(to, from),
    ...(firstDay
      ? [
          db.prepare("UPDATE config SET body = json_set(body, '$.start', ?1) WHERE key = 'program' AND json_extract(body, '$.start') = ?2").bind(to, from),
          db.prepare("DELETE FROM target_set WHERE effective_from = ?1 AND EXISTS (SELECT 1 FROM target_set WHERE effective_from = ?2)").bind(to, from),
          db.prepare("UPDATE target_set SET effective_from = ?1 WHERE effective_from = ?2").bind(to, from),
        ]
      : []),
  ];
}

async function snapshot(db: D1Database, today: string) {
  const cfg = await Config.load(db);
  const targets = await db
    .prepare("SELECT effective_from, kcal, protein_g, steps, reason FROM target_set WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1")
    .bind(today)
    .first<{ effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null }>();
  const now = targets ?? { effective_from: today, ...FALLBACK_TARGETS, reason: null };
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
    ? roundKg(weights.results.reduce((sum, r) => sum + r.weight_kg, 0) / weights.results.length)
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
    person: cfg.get("person", today),
    /** Whether an AI key is set on this server. */
    coach: server.coach,
    /** The limits no target goes past, for this person. */
    limits: { kcal_floor: kcalFloor(cfg.get("person", today).sex), protein: proteinRange(await settingsWeight(db, today)) },
    profile: cfg.get("profile", today),
    /** How they asked the coach to talk, empty for the usual voice; and the usual voice, to start from or go back to. */
    voice: { ...cfg.get("voice", today), usual: USUAL_VOICE, max: VOICE_MAX },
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
    const today = deps.todayKey();
    const now = await snapshot(c.env.DB, today);
    const weight = (await settingsWeight(c.env.DB, today));
    const problem = targetsProblem(v, now.person.sex, weight, now.targets_pending ? [now.targets, now.targets_pending] : [now.targets]);
    if (problem) return c.json({ error: problem }, 400);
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
    const current = (await targetOn(tomorrow)) ?? FALLBACK_TARGETS;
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
      const average = roundKg(weights.results.reduce((sum, r) => sum + r.weight_kg, 0) / weights.results.length);
      // Holding is never fewer calories than losing.
      kcal = Math.max(maintenanceKcal(average), current.kcal);
      next = { ...program, maintenance_from: today, maintenance_hold_kg: average };
    } else {
      // The day maintenance began was still judged against the cutting target.
      kcal = (await targetOn(program.maintenance_from!))?.kcal ?? FALLBACK_TARGETS.kcal;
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

  // First-time setup. `propose` works out starting targets and shows the sum behind each;
  // `setup` stores everything at once and starts counting. It runs once per server: after that
  // each part is changed in its own place in Settings.
  app.post("/setup/propose", async (c) => {
    const body = await c.req.json<{ weight_kg?: unknown; pace?: unknown; person?: Partial<Person> }>().catch(() => null);
    // The sums are explained in the units just picked, which are not saved yet.
    if (body?.person?.units !== undefined) setUnits(body.person.units);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const person = cleanPerson(body?.person ?? {}, today, cfg.get("person", today));
    if (typeof person === "string") return c.json({ error: person }, 400);
    if (!between(body?.weight_kg, 35, 250)) return c.json({ error: `Enter your weight, ${weightRange(35, 250)}.` }, 400);
    if (body?.pace != null && !(typeof body.pace === "string" && body.pace in PACES)) return c.json({ error: "Pick a pace." }, 400);
    return c.json(propose(body!.weight_kg as number, person, (body?.pace as Pace | null) ?? null, Number(today.slice(0, 4))));
  });

  app.post("/setup", async (c) => {
    const db = c.env.DB;
    const before = await Config.load(db);
    if (before.get("person", "9999-12-31").set_up) return c.json({ error: "This server is already set up. Change things in Settings." }, 409);
    const b = await c.req
      .json<{ person?: Partial<Person>; weight_kg?: unknown; goal_kg?: unknown; pace?: unknown; equipment?: unknown; plan?: unknown; days?: unknown; foods?: unknown; wake?: { hour?: unknown; minute?: unknown }; evening?: unknown; targets?: { kcal?: unknown; protein_g?: unknown; steps?: unknown } }>()
      .catch(() => null);
    if (!b) return c.json({ error: "Send the setup answers." }, 400);
    // The new time zone decides what today is, so it is taken first.
    if (b.person?.time_zone !== undefined && !validZone(b.person.time_zone)) return c.json({ error: "That time zone is not one the server knows." }, 400);
    if (b.person?.time_zone) setZone(b.person.time_zone);
    if (b.person?.units !== undefined) setUnits(b.person.units);
    const today = clockToday();
    const person = cleanPerson(b.person ?? {}, today, before.get("person", today));
    if (typeof person === "string") return c.json({ error: person }, 400);
    const weighs = b.weight_kg;
    if (!between(weighs, 35, 250)) return c.json({ error: `Enter your weight, ${weightRange(35, 250)}.` }, 400);
    const losing = b.pace != null;
    if (losing && !(typeof b.pace === "string" && b.pace in PACES)) return c.json({ error: "Pick a pace." }, 400);
    if (losing && !(between(b.goal_kg, 35, 250) && b.goal_kg < weighs)) return c.json({ error: "Your goal weight should be below your weight now. To hold your weight, pick that instead." }, 400);
    if (losing && goalTooLow(b.goal_kg as number, person.height_cm)) return c.json({ error: GOAL_TOO_LOW }, 400);
    const has = Array.isArray(b.equipment) ? EQUIPMENT.filter((x) => (b.equipment as unknown[]).includes(x)) : [];
    // An app from before there was a choice does not send a plan.
    const plan = b.plan ?? "home";
    if (!isStarter(plan)) return c.json({ error: "Pick a plan to start from." }, 400);
    const days = Array.isArray(b.days) ? [...new Set(b.days)].sort() : undefined;
    const foods = VALIDATE.checklist(b.foods, today, before.get("checklist", today));
    if (typeof foods === "string") return c.json({ error: foods }, 400);
    if (foods.length < 3) return c.json({ error: "Pick at least three protein foods: a bad day still counts when three are ticked." }, 400);
    const year = Number(today.slice(0, 4));
    const proposal = propose(weighs, person, losing ? (b.pace as Pace) : null, year);
    const t = b.targets ?? proposal.targets;
    const wrong = targetsProblem(t, person.sex, weighs);
    if (wrong) return c.json({ error: wrong }, 400);
    const wake = { hour: b.wake?.hour ?? 7, minute: b.wake?.minute ?? 0 };
    if (!between(wake.hour, 0, 23) || !between(wake.minute, 0, 59)) return c.json({ error: "Enter a wake-up time." }, 400);
    const training = starterPlan(plan, has, days as number[]);
    const problem = trainingProblem(training);
    if (problem) return c.json({ error: problem }, 400);
    const reminders = before.get("reminders", today);
    const next: Partial<typeof DEFAULTS> = {
      person: { ...person, set_up: today },
      // After midday a day is mostly gone, so counting starts tomorrow and today is practice.
      program: { start: minutesOf(new Date()) < 12 * 60 ? today : addDays(today, 1), maintenance_from: losing ? null : today, maintenance_hold_kg: losing ? null : weighs },
      goal: { weight_kg: losing ? (b.goal_kg as number) : weighs, body_fat_pct: null, date: null, weekly_loss_kg: proposal.weekly_loss_kg },
      kit: { home: has, gym: ["barbell", "dumbbell", "bench", "band"], park: [], anywhere: [] },
      training,
      checklist: foods,
      reminders: { ...reminders, whey: { ...reminders.whey, enabled: foods.some((x) => /whey|protein powder/i.test(x.label)) }, wake: { enabled: true, hour: wake.hour, minute: wake.minute }, session: b.evening === true ? { enabled: true, hour: 19, minute: 0 } : { ...reminders.session, enabled: false } },
    };
    await db.batch([
      ...Object.entries(next).map(([key, value]) =>
        db.prepare("INSERT INTO config (key, effective_from, body) VALUES (?, ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')").bind(key, today, JSON.stringify(value)),
      ),
      db.prepare("INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason, source) VALUES (?, ?, ?, ?, 'From setup', 'hand') ON CONFLICT (effective_from) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g, steps = excluded.steps, reason = excluded.reason, source = 'hand'").bind(today, Math.round(t.kcal as number), Math.round(t.protein_g as number), Math.round(t.steps as number)),
      db.prepare("INSERT INTO day (date, weight_kg) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET weight_kg = excluded.weight_kg").bind(today, weighs),
      // A plan handed out before setup was not theirs.
      db.prepare("DELETE FROM brief WHERE date = ?").bind(today),
    ]);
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

  // The starter plans as this person would get them, to read before choosing one.
  app.get("/starters", async (c) => {
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const now = cfg.get("training", today);
    return c.json({
      starters: STARTERS.map((id) => {
        const training = switchPlan(now, id, cfg.get("kit", today).home);
        const inPlan = new Set([...training.order, ...training.optional]);
        // The routines that stay whatever is chosen are not part of what is being offered.
        return { id, days: training.days, order: training.order, sessions: training.sessions.filter((s) => inPlan.has(s.key)), current: JSON.stringify(training.order) === JSON.stringify(now.order) };
      }),
    });
  });

  // Moves to another starter plan. Every routine stays, and today keeps the session it already has.
  app.post("/settings/starter", async (c) => {
    const body = await c.req.json<{ plan?: unknown }>().catch(() => null);
    if (!isStarter(body?.plan)) return c.json({ error: "Pick a plan to start from." }, 400);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const training = switchPlan(cfg.get("training", today), body.plan, cfg.get("kit", today).home);
    const problem = trainingProblem(training);
    if (problem) return c.json({ error: problem }, 400);
    await c.env.DB.prepare("INSERT INTO config (key, effective_from, body) VALUES ('training', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')")
      .bind(today, JSON.stringify(training))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  app.put("/settings/:key", async (c) => {
    const key = c.req.param("key") as ConfigKey;
    if (!CONFIG_KEYS.includes(key)) return c.json({ error: "unknown setting" }, 404);
    let today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const cleaned = (VALIDATE[key] as (v: unknown, today: string, current: unknown) => unknown)(
      await c.req.json().catch(() => null),
      today,
      cfg.get(key, today),
    );
    if (typeof cleaned === "string") return c.json({ error: cleaned }, 400);
    if (key === "goal") {
      const goal = cleaned as Goal;
      const before = cfg.get("goal", today);
      if (goal.weight_kg != null && goal.weight_kg !== before.weight_kg && goalTooLow(goal.weight_kg, cfg.get("person", today).height_cm)) return c.json({ error: GOAL_TOO_LOW }, 400);
      const most = mostWeeklyLoss(await settingsWeight(c.env.DB, today));
      if (goal.weekly_loss_kg > most && goal.weekly_loss_kg !== before.weekly_loss_kg) return c.json({ error: `For your weight, aim to lose at most ${weight(most)} a week.` }, 400);
    }
    if (key === "person") {
      // The new time zone decides what today is.
      const person = cleaned as Person;
      const zone = cfg.get("person", today).time_zone;
      const before = today;
      setZone(person.time_zone);
      setUnits(person.units);
      today = deps.todayKey();
      // Going west it can be yesterday again, and settings left with the later date would drop out
      // of force until it comes round, and then win over anything changed in between.
      if (today < before) {
        const firstDay = person.set_up === before;
        if (firstDay) person.set_up = today;
        try {
          await c.env.DB.batch([...bringBack(c.env.DB, before, today, firstDay), personRow(c.env.DB, person, today)]);
        } catch (error) {
          setZone(zone);
          throw error;
        }
        return c.json(await snapshot(c.env.DB, today));
      }
    }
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
