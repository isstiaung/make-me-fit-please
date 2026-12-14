import type { Day } from "./api";

/**
 * Where a day's plan card is in its life.
 *
 * hidden    a past day that never had a plan
 * loading   today, before its plan has arrived (the backend gives today its plan when it is opened)
 * ready     today's plan, which can be ticked off or changed
 * changing  today's plan is being changed (skipped, swapped for the gym, trained on a rest day)
 * final     read-only: a past day, or today once it is closed
 *
 * The session never waits for the weigh-in. The coach's note does, and fills in by itself.
 */
export type BriefPhase = "hidden" | "loading" | "ready" | "changing" | "final";

export function briefPhase(day: Day, isToday: boolean, busy: boolean): BriefPhase {
  if (!day.brief) return isToday ? "loading" : "hidden";
  if (!isToday || day.day_type || day.locked) return "final";
  return busy ? "changing" : "ready";
}
