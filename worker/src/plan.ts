// The training plan as a queue. Sessions come in a fixed order; each is planned on the next
// training day (Settings, Training) and stays first in line until it is done. Skipping a day
// moves everything back by one training day; training on a rest day pulls everything forward.
// Pure, so it is tested without a database.
import type { PlannedExercise, PlannedSession, Training } from "./config";
import { KINDS } from "./library";
import { addDays } from "./streak";
import { SET_TYPES } from "./workouts";

export const REST = "rest";

/** What one past day's plan was, and whether it was done. */
export type PlanRecord = { date: string; key: string | null; done: boolean };

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
/** With nothing in the order (someone building their own plan) no day is a training day. */
export const isTrainingDay = (training: Training, date: string) => training.order.length > 0 && training.days.includes(weekdayOf(date));

export function sessionByKey(training: Training, key: string): PlannedSession | null {
  return training.sessions.find((s) => s.key === key) ?? null;
}

/**
 * How far through the order the person is: the number of sessions from the order done, in turn, before
 * `date`. Only the session that was next counts; another routine done instead (even one from
 * the order) leaves the order where it was. Rest days and plans from before the queue (no key)
 * do not count.
 */
export function position(training: Training, records: PlanRecord[], date: string): number {
  // With no order there is nothing to be part of the way through, and a walk is not a session.
  if (!training.order.length) return 0;
  let n = 0;
  for (const r of [...records].sort((a, b) => a.date.localeCompare(b.date))) {
    if (r.date < date && r.done && r.key != null && r.key === atPosition(training, n)) n++;
  }
  return n;
}

/** The session at a position in the order; the order repeats. With nothing in it, always rest. */
export const atPosition = (training: Training, n: number): string => (training.order.length ? training.order[n % training.order.length] : REST);

/** Which block (one time through the order) a position is in, from 1. */
export const roundOf = (training: Training, n: number): number => (training.order.length ? Math.floor(n / training.order.length) + 1 : 1);

/** The plan a day gets when it is first opened: the next session on a training day, rest otherwise. */
export function firstPlan(training: Training, date: string, n: number): string {
  return isTrainingDay(training, date) ? atPosition(training, n) : REST;
}

/** A ramp's value for a block: entry 0 is block 1, and the last entry holds after that. */
const pick = <T>(steps: T[] | undefined, block: number): T | undefined => (steps?.length ? steps[Math.min(block, steps.length) - 1] : undefined);

/** An exercise as it is done in a block, with its ramp applied and removed. */
export function exerciseAt(e: PlannedExercise, block: number): Omit<PlannedExercise, "ramp"> {
  const { ramp, ...rest } = e;
  return { ...rest, sets: pick(ramp?.sets, block) ?? e.sets, target: pick(ramp?.target, block) ?? e.target };
}

/** A session as it is done in a block. */
export const sessionAt = (s: PlannedSession, block: number) => ({ ...s, exercises: s.exercises.map((e) => exerciseAt(e, block)) });

export type AheadDay = {
  date: string;
  key: string;
  title: string;
  place: PlannedSession["place"];
  minutes: number;
  /** The block it falls in; null on a rest day. */
  round: number | null;
  week: string | null;
  /** What it will be, with that block's ramp applied. */
  exercises: Omit<PlannedExercise, "ramp">[];
};

/**
 * The days after `date`, each with the session it will get if nothing changes. `todayKey` is
 * the plan already on `date`: when it is the next session in the order, the days after start
 * from the one after it, on the expectation that today's gets done.
 */
export function ahead(training: Training, date: string, n: number, todayKey: string | null, days = 14): AheadDay[] {
  let next = todayKey != null && todayKey === atPosition(training, n) ? n + 1 : n;
  const out: AheadDay[] = [];
  for (let i = 1; i <= days; i++) {
    const d = addDays(date, i);
    const training_day = isTrainingDay(training, d);
    const key = training_day ? atPosition(training, next) : REST;
    const session = sessionByKey(training, key);
    const block = roundOf(training, next);
    out.push({
      date: d,
      key,
      title: session?.title ?? key,
      place: session?.place ?? "anywhere",
      minutes: session?.minutes ?? 0,
      round: training_day ? block : null,
      week: training_day ? (session?.week ?? null) : null,
      exercises: session ? sessionAt(session, block).exercises : [],
    });
    if (training_day) next++;
  }
  return out;
}

/**
 * What a day's plan can be changed to: the next session in the order (when the day has
 * something else), rest (when it has a session), and each optional session.
 */
export function choices(training: Training, n: number, current: string | null): string[] {
  const next = atPosition(training, n);
  return [next, REST, ...training.optional].filter((key, i, all) => key !== current && all.indexOf(key) === i && sessionByKey(training, key));
}

/** Checks a plan saved in Settings; returns a sentence saying what is wrong, or null. */
/** Routines the plan can hold: the plan's own, the person's own, and those copied from Hevy. */
export const MAX_ROUTINES = 80;
const MAX_ORDER = 60;

export function trainingProblem(t: Training): string | null {
  if (!Array.isArray(t?.days) || (!t.days.length && t.order?.length) || t.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return "Pick at least one training day.";
  if (!Array.isArray(t.sessions) || !t.sessions.length || t.sessions.length > MAX_ROUTINES) return `The plan needs 1 to ${MAX_ROUTINES} routines.`;
  const keys = new Set(t.sessions.map((s) => s?.key));
  if (keys.size !== t.sessions.length) return "Every session needs its own key.";
  if (!keys.has(REST)) return "The plan needs a rest-day session.";
  if (!Array.isArray(t.order) || t.order.length > MAX_ORDER || t.order.some((k) => !keys.has(k) || k === REST)) return "The order must list sessions from the plan, and not the rest day.";
  if (!Array.isArray(t.optional) || t.optional.some((k) => !keys.has(k) || k === REST)) return "Optional sessions must come from the plan.";
  for (const s of t.sessions) {
    if (typeof s.title !== "string" || !s.title.trim() || s.title.length > 60) return "Every session needs a name up to 60 characters.";
    if (!["gym", "home", "park", "anywhere"].includes(s.place)) return `${s.title}: the place must be gym, home, park or anywhere.`;
    if (s.week != null && (typeof s.week !== "string" || s.week.length > 10)) return `${s.title}: the week must be a short label.`;
    if (!Number.isInteger(s.minutes) || s.minutes < 5 || s.minutes > 180) return `${s.title}: minutes must be 5 to 180.`;
    if (!Array.isArray(s.exercises) || !s.exercises.length || s.exercises.length > 20) return `${s.title}: needs 1 to 20 exercises.`;
    for (const e of s.exercises) {
      const ok =
        typeof e?.name === "string" && e.name.trim() && e.name.length <= 60 &&
        Number.isInteger(e.sets) && e.sets >= 1 && e.sets <= 15 &&
        (e.id == null || (typeof e.id === "string" && e.id.length <= 80)) &&
        (e.kind == null || KINDS.includes(e.kind)) &&
        (e.types == null || (Array.isArray(e.types) && e.types.length <= 15 && e.types.every((x) => SET_TYPES.includes(x)))) &&
        typeof e.target === "string" && e.target.length <= 60 &&
        typeof e.note === "string" && e.note.length <= 200 &&
        Number.isInteger(e.rest_seconds) && e.rest_seconds >= 0 && e.rest_seconds <= 600 &&
        (e.add_kg == null || (typeof e.add_kg === "number" && e.add_kg > 0 && e.add_kg <= 20)) &&
        (e.ramp == null ||
          (typeof e.ramp === "object" &&
            (e.ramp.sets == null || (Array.isArray(e.ramp.sets) && e.ramp.sets.length <= 12 && e.ramp.sets.every((n) => Number.isInteger(n) && n >= 1 && n <= 15))) &&
            (e.ramp.target == null || (Array.isArray(e.ramp.target) && e.ramp.target.length <= 12 && e.ramp.target.every((t) => typeof t === "string" && t.length <= 60)))));
      if (!ok) return `${s.title}: every exercise needs a name, 1 to 15 sets, a target and a rest of up to 10 minutes.`;
    }
  }
  return null;
}
