import { useCallback, useReducer, useRef } from "react";
import { actionReducer, IDLE } from "./action";

/**
 * Runs one action at a time for a button and keeps its state as an `Action`. `onError` is
 * for buttons that report failure in a dialog; others read `error` and show it in place.
 */
export function useAction(onError?: (message: string) => void) {
  const [state, dispatch] = useReducer(actionReducer, IDLE);
  // Checked before the next render, so two presses in the same moment still start only one.
  const inFlight = useRef(false);
  const report = useRef(onError);
  report.current = onError;

  /** True if the work finished. False if it failed, or if another was already running. */
  const run = useCallback(async (work: () => Promise<unknown>, key = ""): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    dispatch({ type: "started", key });
    try {
      await work();
      dispatch({ type: "done" });
      return true;
    } catch (e) {
      const message = (e as Error).message;
      dispatch({ type: "failed", error: message });
      report.current?.(message);
      return false;
    } finally {
      inFlight.current = false;
    }
  }, []);

  return {
    state,
    busy: state.status === "running",
    /** Which button is running, when several share this action. */
    runningKey: state.status === "running" ? state.key : null,
    error: state.status === "failed" ? state.error : null,
    run,
    /** Shows a failure that happened somewhere else, in the same place. */
    fail: useCallback((error: string) => dispatch({ type: "failed", error }), []),
    clear: useCallback(() => dispatch({ type: "cleared" }), []),
  };
}
