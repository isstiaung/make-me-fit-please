// When reminders ring. One cadence for every reminder: at its time, then every 30 minutes
// until the thing is done, stopping at 23:00. Pure, so it is tested without a phone.
//

/** Minutes between rings of any reminder that is still unanswered. */
export const EVERY_MINUTES = 30;
/** Nothing rings after this hour. */
export const QUIET_HOUR = 23;
/**
 * Android allows an app about 500 scheduled alarms. The full every-30-minutes schedule is laid
 * down for today and tomorrow; the days after get one ring per reminder, and opening the app
 * moves the full schedule forward. Two days away from the app, reminders are still there but
 * no longer repeat.
 */
export const FULL_DAYS = 2;
export const DAYS_AHEAD = 7;
/** Beyond that, one wake-up and one close-the-day reminder a day, so a long gap is never silent. */
export const SPARSE_DAYS = 14;
/** The most supplement reminders kept scheduled at once, out of the 500. */
export const SUPPLEMENT_BUDGET = 130;

/**
 * How long the wake-up sounds on the alarm volume, which rings through silent mode: the four
 * hours after its set time. After that it carries on as an ordinary notification, so a skipped
 * weigh-in does not sound an alarm through the working day.
 */
export const LOUD_MINUTES = 4 * 60;
/** Whether a wake-up ring at `at` (minutes after midnight) is one of the loud ones. */
export const isLoud = (wakeHour: number, wakeMinute: number, at: number): boolean => at - (wakeHour * 60 + wakeMinute) <= LOUD_MINUTES;

/** full: every 30 minutes until 23:00. once: at its time only. */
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

/** How a day `n` days from today is scheduled: fully, or one ring each. */
export const ringOn = (daysFromToday: number): Ring => (daysFromToday < FULL_DAYS ? "full" : "once");

/**
 * How many days of supplement reminders to lay down, and how many of those in full, so the
 * total stays inside the budget however many moments there are. Today is always in full,
 * with at most `rings` rings per moment.
 */
export function supplementDays(moments: { hour: number; minute: number }[]): { full: number; total: number; rings: number } {
  const perLightDay = moments.length;
  // With very many early moments even one full day would not fit; each moment then rings fewer times.
  const uncapped = moments.reduce((n, m) => n + ringTimes(m.hour, m.minute, "full").length, 0);
  const rings = uncapped <= SUPPLEMENT_BUDGET ? Infinity : Math.max(1, Math.floor(SUPPLEMENT_BUDGET / Math.max(1, perLightDay)));
  const perFullDay = moments.reduce((n, m) => n + Math.min(rings, ringTimes(m.hour, m.minute, "full").length), 0);
  const full = FULL_DAYS * perFullDay <= SUPPLEMENT_BUDGET ? FULL_DAYS : 1;
  let total = full;
  while (total < DAYS_AHEAD && full * perFullDay + (total + 1 - full) * perLightDay <= SUPPLEMENT_BUDGET) total++;
  return { full, total, rings };
}

/** The date part of a reminder's id, which always starts with the day it is for. */
export const dayOf = (id: string): string => id.slice(0, 10);
