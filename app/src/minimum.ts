// The smallest day that still counts: an emergency floor. Pure, so it is tested without a phone.
import type { Day } from "./api";
import { minimumTime } from "./fold";
import { say } from "./text";

/** How long the floor circuit runs. */
export const CIRCUIT_SECONDS = 10 * 60;
/** One round; repeat until the time is up. */
export const CIRCUIT = [say.minimum.n10PushUps, say.minimum.n15Squats, say.minimum.n20SecondPlank, say.minimum.n15CalfRaises, say.minimum.n10SitUps];

export type Minimum = {
  /** Whether to offer it at all: today's open day with a floor left, in the evening or after a miss. */
  offered: boolean;
  weighed: boolean;
  ticks: number;
  ticksNeeded: number;
  floorsLeft: number;
  /** The backend's verdict on closing as a floor, and its reason when it says no. */
  canClose: boolean;
  blockedBy: string | null;
};

/**
 * Emergency floors left in this day's week. The backend counts the week's other days, so a day closed
 * as a floor takes one off here. A practice day, before the program starts, uses none.
 */
export function floorsLeft(day: Day): number {
  const own = day.day_type === "floor" && day.standing.started ? 1 : 0;
  return Math.max(0, day.max_floors_per_week - day.standing.floors_this_week - own);
}

export function minimum(day: Day, isToday: boolean, hour = 24): Minimum {
  const floor = day.close_options.find((o) => o.type === "floor");
  const left = floorsLeft(day);
  return {
    offered: isToday && !day.day_type && !day.locked && left > 0 && minimumTime(day, hour),
    weighed: day.weight_kg != null,
    ticks: day.checklist.filter((i) => i.done).length,
    ticksNeeded: day.floor_ticks,
    floorsLeft: left,
    canClose: !!floor?.allowed,
    blockedBy: floor?.blocked_by ?? null,
  };
}

/** idle: not started. running: counting down. done: the ten minutes are up. */
export type CircuitState = "idle" | "running" | "done";
export const circuitState = (startedAt: number | null, now: number): CircuitState =>
  startedAt == null ? "idle" : circuitLeft(startedAt, now) > 0 ? "running" : "done";

/**
 * Where the minimum day stands, in the order it is done:
 * hidden     not offered (not today, already closed, locked, or no floors left this week)
 * weigh_in   no weigh-in yet
 * protein    weighed in, fewer protein items ticked than a floor needs
 * circuit    the circuit has not been finished
 * blocked    all three done but the backend still refuses a floor, with its reason
 * ready      can be closed as a floor
 */
export type MinimumStage = "hidden" | "weigh_in" | "protein" | "circuit" | "blocked" | "ready";

export function minimumStage(m: Minimum, circuit: CircuitState): MinimumStage {
  if (!m.offered) return "hidden";
  if (!m.weighed) return "weigh_in";
  if (m.ticks < m.ticksNeeded) return "protein";
  if (circuit !== "done") return "circuit";
  return m.canClose ? "ready" : "blocked";
}

/** Seconds left on the circuit, never below zero. */
export const circuitLeft = (startedAt: number | null, now: number): number =>
  startedAt == null ? CIRCUIT_SECONDS : Math.max(0, CIRCUIT_SECONDS - Math.floor((now - startedAt) / 1000));
