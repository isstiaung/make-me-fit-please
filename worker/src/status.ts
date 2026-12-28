// The state machines of a day, in one place. Everything else (the API, the partner page,
// the Progress tab, the widget) reads these instead of working the rules out again.
// The diagrams are in docs/10-state-machines.md.
import type { Rules } from "./config";
import { addDays, KEPT_TYPES, type DayType, type KeptType } from "./streak";

// --- Program phase -------------------------------------------------------------------------

/**
 * practice     before the start date
 * active       from the start date: losing weight towards the goal
 * maintenance  from the day maintenance begins: holding weight. Day rules, streak and stake are unchanged.
 */
export type ProgramPhase = "practice" | "active" | "maintenance";

export function programPhase(today: string, programStart: string, maintenanceFrom: string | null = null): ProgramPhase {
  if (today < programStart) return "practice";
  return maintenanceFrom && today >= maintenanceFrom ? "maintenance" : "active";
}

// --- Day status ----------------------------------------------------------------------------

/**
 * future       after today (a day ahead already marked as a day off is `off`)
 * practice     before the program start; logged but never counted
 * open         today, not closed yet
 * late         yesterday, not closed; can still be closed until the end of today
 * kept         closed as full, light or floor
 * off          a day off: nothing expected, neither kept nor missed
 * miss         not closed and now locked
 */
export type DayStatus = "future" | "practice" | "open" | "late" | "kept" | "off" | "miss";

export type StatusContext = {
  today: string;
  /** Counting starts here, whether or not a day has ever been closed. */
  programStart: string;
};

export function dayStatus(date: string, type: DayType | null, ctx: StatusContext): DayStatus {
  if (date > ctx.today) return type === "off" && date >= ctx.programStart ? "off" : "future";
  if (date < ctx.programStart) return "practice";
  if (type === "off") return "off";
  if (type) return "kept";
  if (date === ctx.today) return "open";
  if (date === addDays(ctx.today, -1)) return "late";
  return "miss";
}

/** A real calendar date in YYYY-MM-DD form: 2026-02-31 and 2026-13-01 are refused. */
export function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** A day can be closed, changed or reopened until the end of the following day. */
export function isLocked(date: string, today: string): boolean {
  return date < addDays(today, -1);
}

// --- Closing a day -------------------------------------------------------------------------

// The thresholds are settings (see config.ts); the rules in force on the day's date apply.

export type CloseFacts = {
  date: string;
  today: string;
  weight_kg: number | null;
  protein_g: number;
  protein_target: number;
  checklist_ticks: number;
  /** Emergency floors already used this week, not counting this day. */
  floors_this_week: number;
  has_plan: boolean;
  sets_done: number;
  sets_planned: number;
};

export type CloseOption = {
  type: KeptType;
  allowed: boolean;
  /** Why it is not allowed yet, written for the person closing the day. Null when allowed. */
  blocked_by: string | null;
};

/** What shows that the person moved on a day. Steps are null when the watch has not synced. */
export type MoveFacts = { sets: number; watch_sessions: number; steps: number | null };

/** Whether anything recorded shows the person moved: a working set, a watch session, or enough steps. */
export const hasMoved = (f: MoveFacts, rules: Rules): boolean => f.sets > 0 || f.watch_sessions > 0 || (f.steps ?? 0) >= rules.auto_light_steps;

/**
 * The best type a day earns: full before light before an emergency floor. Null when it earns
 * none. A light day's exercises are on their word, which the person gives by closing it themselves; when
 * nobody is there to give it, `moved` false leaves light out.
 */
export function bestClose(options: CloseOption[], moved = true): KeptType | null {
  for (const type of ["full", "light", "floor"] as const) {
    if (type === "light" && !moved) continue;
    if (options.some((o) => o.type === type && o.allowed)) return type;
  }
  return null;
}

/**
 * What a day would close itself as if it were left now, and, when light is held back only
 * because nothing shows the person moved, a sentence saying so.
 */
export function autoClose(options: CloseOption[], moved: boolean, rules: Rules): { type: KeptType | null; held_back: string | null } {
  const type = bestClose(options, moved);
  const held = type !== "full" && !moved && options.some((o) => o.type === "light" && o.allowed);
  return {
    type,
    held_back: held
      ? `It will not close itself as a light day, because nothing shows you moved: no sets, no watch session and under ${rules.auto_light_steps.toLocaleString("en-IN")} steps. If you did the light-day list, close it yourself.`
      : null,
  };
}

export const setsNeededForFull = (planned: number, rules: Rules) => Math.ceil(planned * rules.set_share);
/** Protein a full or light day needs: a fixed amount when the rules set one, else a share of the target. */
export const proteinNeeded = (target: number, rules: Rules) => rules.protein_floor_g ?? Math.ceil(target * rules.protein_share);

/** The first thing standing between this day and being closed as `type`, or null. */
export function closeBlocker(type: KeptType, f: CloseFacts, rules: Rules): string | null {
  if (f.date > f.today) return "That day has not happened yet.";
  if (isLocked(f.date, f.today)) {
    return "That day is locked. A day can be closed or changed until the end of the next day.";
  }
  if (f.weight_kg == null) return "Weigh in first. Every kind of day includes the weigh-in.";
  if (type === "floor") {
    if (f.floors_this_week >= rules.max_floors_per_week) {
      return `You have used all ${rules.max_floors_per_week} emergency floors this week. Today needs a light day or more to count.`;
    }
    if (f.checklist_ticks < rules.floor_ticks) {
      return `An emergency floor needs ${rules.floor_ticks} protein checklist items ticked. You have ${f.checklist_ticks}.`;
    }
    return null;
  }
  const need = proteinNeeded(f.protein_target, rules);
  if (f.protein_g < need) {
    return `A ${type} day needs at least ${need}g protein logged. You have ${f.protein_g}g.`;
  }
  if (type === "full") {
    if (!f.has_plan) {
      return "There is no plan for this day, so it cannot be a full day. Close it as a light day.";
    }
    const sets = setsNeededForFull(f.sets_planned, rules);
    if (f.sets_done < sets) {
      return `A full day needs ${sets} of the ${f.sets_planned} planned sets ticked off. You have ${f.sets_done}.`;
    }
  }
  return null;
}

export function closeOptions(f: CloseFacts, rules: Rules): CloseOption[] {
  return KEPT_TYPES.map((type) => {
    const blocked_by = closeBlocker(type, f, rules);
    return { type, allowed: blocked_by === null, blocked_by };
  });
}

// --- A day off -----------------------------------------------------------------------------

export type DayOffFacts = {
  date: string;
  today: string;
  programStart: string;
  /** Days off already marked in this day's calendar month, not counting this day. */
  used_this_month: number;
};

/**
/** How far ahead a day off can be marked: a trip the person knows is coming. */
export const DAYS_OFF_AHEAD = 30;

/**
 * What stands between this day and being marked as a day off, or null. A day off needs
 * nothing logged, not even the weigh-in: it is for a day spent travelling or away. It can be
 * marked from yesterday (until that locks) to 30 days ahead, within the month's allowance.
 */
export function dayOffBlocker(f: DayOffFacts, rules: Rules): string | null {
  if (f.date > addDays(f.today, DAYS_OFF_AHEAD)) return `A day off can be marked up to ${DAYS_OFF_AHEAD} days ahead.`;
  if (isLocked(f.date, f.today)) return "That day is locked. A day can be closed or changed until the end of the next day.";
  if (f.date < f.programStart) return "Counting has not started, so this day needs no day off.";
  if (rules.max_days_off_per_month <= 0) return "Days off are switched off. Settings, Rules, has the number allowed each month.";
  if (f.used_this_month >= rules.max_days_off_per_month) {
    return `You have used all ${rules.max_days_off_per_month} days off this month.`;
  }
  return null;
}
