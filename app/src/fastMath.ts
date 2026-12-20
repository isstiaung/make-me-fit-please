// Pure sums for the fasting timer, kept apart so they are tested without a phone.
import type { Fast } from "./api";

/** "3:07:45" for hours, minutes and seconds. */
export function hms(totalSeconds: number): string {
  const t = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Where a running fast is: how long so far, how long to the goal, and the share of the goal done. */
export function fastProgress(fast: Pick<Fast, "started_at" | "goal_hours">, now: number) {
  const elapsed = Math.max(0, (now - Date.parse(fast.started_at)) / 1000);
  const goal = fast.goal_hours * 3600;
  return { elapsed, left: Math.max(0, goal - elapsed), over: Math.max(0, elapsed - goal), share: Math.min(1, elapsed / goal), reached: elapsed >= goal };
}
