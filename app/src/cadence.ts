import { say } from "./text";
// When reminders ring. Each reminder rings once at its own time. After that, everything still
// open is gathered into one nudge every two hours, until it is all done or 23:00 comes. A
// nudge makes a sound only when something new has joined its list; one that repeats the last
// list arrives silently. Pure, so it is tested without a phone.
//

/** Minutes between the wake-up alarm's rings during its loud hours, and how long "Later" waits. */
export const EVERY_MINUTES = 30;
/** Minutes between "still to do" nudges. Every 30 minutes was too often. */
export const NUDGE_EVERY_MINUTES = 120;
/** Nothing rings after this hour. */
export const QUIET_HOUR = 23;
/**
 * Android allows an app about 500 scheduled alarms. A full day (first rings, the loud wake-up
 * and the nudges) is about 50, so the full schedule is laid down five days ahead; the two days
 * after get first rings only. Opening the app moves the full schedule forward.
 */
export const FULL_DAYS = 5;
export const DAYS_AHEAD = 7;
/** Beyond that, one wake-up and one close-the-day reminder a day, so a long gap is never silent. */
export const SPARSE_DAYS = 14;
/** The most supplement reminders kept scheduled at once, out of the 500. */
export const SUPPLEMENT_BUDGET = 60;

/**
 * How long the wake-up sounds on the alarm volume, which rings through silent mode: the four
 * hours after its set time. After that it carries on as an ordinary notification, so a skipped
 * weigh-in does not sound an alarm through the working day.
 */
export const LOUD_MINUTES = 4 * 60;
/** Whether a wake-up ring at `at` (minutes after midnight) is one of the loud ones. */
export const isLoud = (wakeHour: number, wakeMinute: number, at: number): boolean => at - (wakeHour * 60 + wakeMinute) <= LOUD_MINUTES;

/**
 * full: at its time and every 30 minutes until 23:00. Only the wake-up alarm rings this way on
 * its own, and only for its loud hours. once: at its time only.
 */
export type Ring = "full" | "once";

/**
 * The times of day a reminder rings, as minutes after midnight. A reminder set later than
 * 23:00 still rings once, at its own time.
 */
export function ringTimes(hour: number, minute: number, ring: Ring): number[] {
  const start = hour * 60 + minute;
  if (ring === "once") return [start];
  const out = [start];
  for (let t = start + EVERY_MINUTES; t <= QUIET_HOUR * 60; t += EVERY_MINUTES) out.push(t);
  return out;
}

/** Whether a day `n` days from today gets the full schedule (loud wake-up and nudges) or first rings only. */
export const ringOn = (daysFromToday: number): Ring => (daysFromToday < FULL_DAYS ? "full" : "once");

/**
 * How many days of supplement reminders to lay down. Each moment rings once a day on its own
 * (the nudge carries it after that), so a week fits unless there are very many moments.
 */
export const supplementDays = (moments: number): number => Math.max(2, Math.min(DAYS_AHEAD, Math.floor(SUPPLEMENT_BUDGET / Math.max(1, moments))));

/**
 * Whether a daily reminder is on. One missing from settings saved by an older version is on,
 * except the reminder to train, which is only for training at a set time (evening training).
 */
export const reminderOn = (id: string, saved: Partial<Record<string, { enabled: boolean }>> | null): boolean =>
  id === "session" ? saved?.session?.enabled === true : saved?.[id]?.enabled !== false;

/** The date part of a reminder's id, which always starts with the day it is for. */
export const dayOf = (id: string): string => id.slice(0, 10);

/**
 * A day off rings nothing: every reminder and nudge for that day counts as answered, so
 * marking one quiets the phone for the rest of it. Undoing it brings back what is still to come.
 */
export const quietDay = (day: { day_type: string | null } | null | undefined): boolean => day?.day_type === "off";

/** The days ahead already marked as days off. Nothing is scheduled on them. */
export const quietAhead = (day: { date: string; away?: { days_off: string[] } | null }): string[] => (day.away?.days_off ?? []).filter((d) => d > day.date).sort();

/** Something a reminder is about, as the nudge sees it. */
export type OpenItem = {
  /** A few words for the list, such as "Weigh in". */
  label: string;
  /** When its own reminder first rings, in minutes after midnight. It joins the nudge after that. */
  from: number;
  /** Already done: left out. */
  done: boolean;
  /** Kept out of the nudge until this time, because until then it is ringing on its own (the wake-up alarm). */
  ownUntil?: number;
  /** Where a tap leads when this is the first thing on the list. */
  link: unknown;
};

/**
 * One "still to do" nudge: when it rings, what it lists, and where a tap on it leads. `quiet`
 * when everything on it was already on the nudge before, which is still in the shade unless
 * it was swiped away: it then arrives without sound or a pop-up.
 */
export type Nudge = { at: number; labels: string[]; link: unknown; quiet: boolean };

/**
 * The nudges for a day: one every two hours on the even hour, up to 23:00, at which something
 * whose own reminder has already rung is still open. Items are listed in the order given, and
 * a tap leads to the first. An empty day gives none.
 */
export function nudges(items: OpenItem[]): Nudge[] {
  const out: Nudge[] = [];
  for (let at = 0; at <= QUIET_HOUR * 60; at += NUDGE_EVERY_MINUTES) {
    const open = items.filter((i) => !i.done && i.from < at && (i.ownUntil == null || at > i.ownUntil));
    if (!open.length) continue;
    const before = out.at(-1)?.labels ?? [];
    const labels = open.map((i) => i.label);
    out.push({ at, labels, link: open[0].link, quiet: labels.every((l) => before.includes(l)) });
  }
  return out;
}

/** The things a nudge lists, read back from its text. */
export const nudgeLabels = (body: string): string[] => (body ? body.split(", ") : []);

/** When a nudge rings, in minutes after midnight, read from its id. Null for anything that is not a nudge. */
export function nudgeAt(id: string): number | null {
  const m = id.match(/:open:(\d{2})(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function nudgeText(labels: string[]): { title: string; body: string } {
  return { title: labels.length === 1 ? say.cadence.stillToDo : say.cadence.thingsStillToDo(labels.length), body: labels.join(", ") };
}

/** Every nudge's id has this in it, so they can be told from the reminders themselves. */
export const NUDGE = ":open:";
export const nudgeId = (dateKey: string, at: number) => `${dateKey}${NUDGE}${String(Math.floor(at / 60)).padStart(2, "0")}${String(at % 60).padStart(2, "0")}`;

/**
 * A daily reminder or nudge: its id starts with its date. Supplement reminders have their own
 * schedule, and the timers (the rest between sets, a fast's goal) are not reminders at all, so
 * rebuilding the daily reminders never touches them.
 */
export const isDaily = (id: string) => /^\d{4}-\d{2}-\d{2}:/.test(id) && !id.includes(":supp:");
