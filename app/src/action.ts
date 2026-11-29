// A one-off action behind a button: write the review, export, share, copy, start maintenance.
// One explicit machine used by every such button. Pure, so it
// can be tested without a phone.

/**
 * idle     nothing in flight
 * running  the action is in flight; `key` says which one when a list has several buttons
 * failed   the last attempt failed, with the reason
 */
export type Action = { status: "idle" } | { status: "running"; key: string } | { status: "failed"; error: string };

export type ActionEvent =
  | { type: "started"; key: string }
  | { type: "done" }
  | { type: "failed"; error: string }
  /** Dismisses a failure. */
  | { type: "cleared" };

export const IDLE: Action = { status: "idle" };

/** A second press while one is in flight does nothing, so nothing is ever sent twice. */
export const canStart = (state: Action): boolean => state.status !== "running";

export function actionReducer(state: Action, event: ActionEvent): Action {
  switch (event.type) {
    case "started":
      return canStart(state) ? { status: "running", key: event.key } : state;
    case "done":
      return state.status === "running" ? IDLE : state;
    case "failed":
      return { status: "failed", error: event.error };
    case "cleared":
      return state.status === "failed" ? IDLE : state;
  }
}
