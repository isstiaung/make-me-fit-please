import type { Day } from "./api";

/**
 * Where the morning brief is in its life.
 *
 * hidden          a past day that never had a brief
 * needs_weigh_in  today, no weight yet: the brief waits for the scale
 * needs_place     weighed in: asking gym, home or park
 * writing         the coach is writing the first brief
 * ready           brief shown, session can be ticked off or swapped
 * swapping        the coach is rewriting the session
 * final           brief shown read-only: a past day, or today once it is closed
 */
export type BriefPhase =
  | "hidden"
  | "needs_weigh_in"
  | "needs_place"
  | "writing"
  | "ready"
  | "swapping"
  | "final";

export function briefPhase(day: Day, isToday: boolean, busy: boolean): BriefPhase {
  if (!day.brief) {
    if (!isToday) return "hidden";
    if (busy) return "writing";
    return day.weight_kg == null ? "needs_weigh_in" : "needs_place";
  }
  if (busy) return "swapping";
  return isToday && !day.day_type ? "ready" : "final";
}
