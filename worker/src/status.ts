// The state machines of a day, in one place. Everything else (the API, the partner page,
// the Progress tab, the widget) reads these instead of working the rules out again.
// The diagrams are in docs/10-state-machines.md.
import { addDays, DAY_TYPES, MAX_FLOORS_PER_WEEK, type DayType } from "./streak";

// --- Program phase -------------------------------------------------------------------------

/** practice: before the start date. active: the start date onwards. */
export type ProgramPhase = "practice" | "active";

export function programPhase(today: string, programStart: string): ProgramPhase {
  return today < programStart ? "practice" : "active";
}

// --- Day status ----------------------------------------------------------------------------

/**
 * future       after today
 * practice     before the program start; logged but never counted
 * not_started  on or after the start, but before the first day the person ever kept
 * open         today, not closed yet
 * late         yesterday, not closed; can still be closed until the end of today
 * kept         closed as full, light or floor
 * miss         not closed and now locked
 */
export type DayStatus = "future" | "practice" | "not_started" | "open" | "late" | "kept" | "miss";

export type StatusContext = {
  today: string;
  programStart: string;
  /** First counted day the person closed, if any. Counting starts there. */
  firstKept: string | undefined;
};

export function dayStatus(date: string, type: DayType | null, ctx: StatusContext): DayStatus {
  if (date > ctx.today) return "future";
  if (date < ctx.programStart) return "practice";
  if (type) return "kept";
  if (date === ctx.today) return "open";
  if (ctx.firstKept === undefined || date < ctx.firstKept) return "not_started";
  if (date === addDays(ctx.today, -1)) return "late";
  return "miss";
}

/** A day can be closed, changed or reopened until the end of the following day. */
export function isLocked(date: string, today: string): boolean {
  return date < addDays(today, -1);
}

// --- Closing a day -------------------------------------------------------------------------

/** A full day needs this share of the planned sets ticked off. */
export const FULL_DAY_SET_SHARE = 0.8;
/** Full and light days need this share of the protein target logged. */
export const PROTEIN_SHARE = 0.8;
/** An emergency floor needs this many protein checklist items ticked. */
export const FLOOR_CHECKLIST_TICKS = 3;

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
  type: DayType;
  allowed: boolean;
  /** Why it is not allowed yet, written for the person closing the day. Null when allowed. */
  blocked_by: string | null;
};

export const setsNeededForFull = (planned: number) => Math.ceil(planned * FULL_DAY_SET_SHARE);
export const proteinNeeded = (target: number) => Math.ceil(target * PROTEIN_SHARE);

/** The first thing standing between this day and being closed as `type`, or null. */
export function closeBlocker(type: DayType, f: CloseFacts): string | null {
  if (isLocked(f.date, f.today)) {
    return "That day is locked. A day can be closed or changed until the end of the next day.";
  }
  if (f.weight_kg == null) return "Weigh in first. Every kind of day includes the weigh-in.";
  if (type === "floor") {
    if (f.floors_this_week >= MAX_FLOORS_PER_WEEK) {
      return "You have used both emergency floors this week. Today needs a light day or more to count.";
    }
    if (f.checklist_ticks < FLOOR_CHECKLIST_TICKS) {
      return `An emergency floor needs ${FLOOR_CHECKLIST_TICKS} protein checklist items ticked. You have ${f.checklist_ticks}.`;
    }
    return null;
  }
  const need = proteinNeeded(f.protein_target);
  if (f.protein_g < need) {
    return `A ${type} day needs at least ${need}g protein logged. You have ${f.protein_g}g.`;
  }
  if (type === "full") {
    if (!f.has_plan) {
      return "There is no plan for this day, so it cannot be a full day. Close it as a light day.";
    }
    const sets = setsNeededForFull(f.sets_planned);
    if (f.sets_done < sets) {
      return `A full day needs ${sets} of the ${f.sets_planned} planned sets ticked off. You have ${f.sets_done}.`;
    }
  }
  return null;
}

export function closeOptions(f: CloseFacts): CloseOption[] {
  return DAY_TYPES.map((type) => {
    const blocked_by = closeBlocker(type, f);
    return { type, allowed: blocked_by === null, blocked_by };
  });
}
