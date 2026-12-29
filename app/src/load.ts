// Loading something from the backend, as one explicit machine used by every screen.
// Pure, so it can be tested without a phone.

/**
 * loading  nothing to show yet
 * ready    data on screen
 * failed   nothing to show and the last attempt failed
 * stale    data on screen, but the last attempt to refresh or change it failed
 */
export type Load<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "failed"; error: string }
  | { status: "stale"; data: T; error: string };

export type LoadEvent<T> =
  | { type: "started" }
  | { type: "loaded"; data: T }
  | { type: "failed"; error: string }
  /** Drops what is shown, for when the thing being loaded has changed. `data` is what was last seen of the new one. */
  | { type: "reset"; data?: T | null };

export const dataOf = <T>(state: Load<T>): T | null => ("data" in state ? state.data : null);
export const errorOf = <T>(state: Load<T>): string | null => ("error" in state ? state.error : null);

export function loadReducer<T>(state: Load<T>, event: LoadEvent<T>): Load<T> {
  switch (event.type) {
    case "reset":
      return event.data == null ? { status: "loading" } : { status: "ready", data: event.data };
    case "started":
      // What is on screen stays while a refresh runs; a failed first load goes back to loading.
      return "data" in state ? state : { status: "loading" };
    case "loaded":
      return { status: "ready", data: event.data };
    case "failed": {
      const data = dataOf(state);
      return data === null ? { status: "failed", error: event.error } : { status: "stale", data, error: event.error };
    }
  }
}
