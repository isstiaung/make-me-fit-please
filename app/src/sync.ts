// Whether what is on screen has reached the backend.

/**
 * saved   everything shown is stored
 * saving  a change is on screen and on its way
 * failed  a change did not save; the screen shows what is stored, and this stays until the person has seen it
 */
export type Sync = "saved" | "saving" | "failed";

/** "reported" is a failure that was not counted as in flight, such as a food log that could not be estimated. */
export type SyncEvent = "started" | "succeeded" | "failed" | "reported" | "acknowledged";

/** `pending` counts changes still in flight, so one reply cannot mark a later change as saved. */
export function syncReducer(state: { sync: Sync; pending: number }, event: SyncEvent): { sync: Sync; pending: number } {
  switch (event) {
    case "started":
      // A failure the person has not yet seen is not hidden by the next tap.
      return { sync: state.sync === "failed" ? "failed" : "saving", pending: state.pending + 1 };
    case "succeeded": {
      const pending = Math.max(0, state.pending - 1);
      return { sync: state.sync === "failed" ? "failed" : pending ? "saving" : "saved", pending };
    }
    case "failed":
      return { sync: "failed", pending: Math.max(0, state.pending - 1) };
    case "reported":
      return { sync: "failed", pending: state.pending };
    case "acknowledged":
      return { sync: state.pending ? "saving" : "saved", pending: state.pending };
  }
}
