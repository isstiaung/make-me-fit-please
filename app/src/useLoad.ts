import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { dataOf, errorOf, loadReducer, type Load } from "./load";

/**
 * Loads `fetcher()` when `key` changes and keeps the result as a `Load`. Every screen that
 * shows backend data goes through this, so loading, failure and retry behave the same everywhere.
 */
export function useLoad<T>(fetcher: () => Promise<T>, key: string = "") {
  const [state, dispatch] = useReducer(loadReducer<T>, { status: "loading" } as Load<T>);
  const [refreshing, setRefreshing] = useState(false);
  // Answers for an earlier key are ignored, so a slow reply can never overwrite a newer screen.
  const current = useRef(key);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(async () => {
    const mine = current.current;
    dispatch({ type: "started" });
    try {
      const data = await fetcherRef.current();
      if (mine === current.current) dispatch({ type: "loaded", data });
    } catch (e) {
      if (mine === current.current) dispatch({ type: "failed", error: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    current.current = key;
    dispatch({ type: "reset" });
    reload();
  }, [key, reload]);

  /** Runs a change that returns the new data. True if it was saved. */
  const run = useCallback(async (action: () => Promise<T>): Promise<boolean> => {
    try {
      dispatch({ type: "loaded", data: await action() });
      return true;
    } catch (e) {
      dispatch({ type: "failed", error: (e as Error).message });
      return false;
    }
  }, []);

  /** For pull to refresh. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  return { state, data: dataOf(state), error: errorOf(state), reload, run, refresh, refreshing };
}
