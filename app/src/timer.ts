// The one timer a workout has: a set being done or the rest after it, never both. Pure, so it is
// tested without a phone. rest.ts keeps it running, buzzes, and puts up the notification.

/**
 * idle  nothing is being timed
 * set   a set is under way; `key` says which one
 * rest  counting down to the next set; `label` is what comes next
 */
export type Timer =
  | { kind: "idle" }
  | { kind: "set"; key: string; startedAt: number }
  | { kind: "rest"; endsAt: number; total: number; label: string };

export type TimerEvent =
  | { type: "setStarted"; key: string; now: number }
  /** The set was logged, cancelled, or is no longer where it was. A rest is left alone. */
  | { type: "setEnded" }
  /** With no seconds there is no rest: whatever was being timed is over. */
  | { type: "restStarted"; seconds: number; label: string; now: number }
  | { type: "restAdjusted"; by: number; now: number }
  | { type: "restRelabelled"; label: string }
  /** The rest ran out or was skipped. A set under way is left alone. */
  | { type: "restEnded" }
  | { type: "stopped" };

export const IDLE_TIMER: Timer = { kind: "idle" };

export function timerReducer(state: Timer, event: TimerEvent): Timer {
  switch (event.type) {
    case "setStarted":
      return { kind: "set", key: event.key, startedAt: event.now };
    case "setEnded":
      return state.kind === "set" ? IDLE_TIMER : state;
    case "restStarted":
      return event.seconds > 0 ? { kind: "rest", endsAt: event.now + event.seconds * 1000, total: event.seconds, label: event.label } : IDLE_TIMER;
    case "restAdjusted":
      if (state.kind !== "rest") return state;
      return { ...state, endsAt: Math.max(event.now + 1000, state.endsAt + event.by * 1000), total: Math.max(state.total + event.by, 1) };
    case "restRelabelled":
      return state.kind === "rest" && state.label !== event.label ? { ...state, label: event.label } : state;
    case "restEnded":
      return state.kind === "rest" ? IDLE_TIMER : state;
    case "stopped":
      return state.kind === "idle" ? state : IDLE_TIMER;
  }
}
