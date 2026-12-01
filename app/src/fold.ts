// Which cards on Home are folded away, and when. The aim is a short page in the morning that
// grows only as things become relevant. Pure, so it is tested without a phone.
import type { Day } from "./api";

/** From this hour the day is winding down: closing it and the minimum day come forward. */
export const EVENING_HOUR = 18;

/**
 * Whether the close-the-day card shows its three options. Folded on a fresh morning, when none
 * of them can be picked yet; open as soon as there is something to do or to see there.
 */
export function closeCardOpen(day: Day, isToday: boolean, hour: number): boolean {
  if (!isToday || day.day_type || day.locked || day.reopened_note) return true;
  if (hour >= EVENING_HOUR) return true;
  return day.close_options.some((o) => o.allowed);
}

/**
 * Whether the minimum-day card is offered. It is the way out of a day that is going badly, so
 * it appears in the evening, or all day after a miss, and stays out of the way otherwise.
 */
export function minimumTime(day: Day, hour: number): boolean {
  return hour >= EVENING_HOUR || day.standing.misses_before_today > 0;
}
