import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { connection } from "./connection";
import { dataOf, errorOf, loadReducer, type Load } from "./load";

/** The last version seen of each page that asked for it, for as long as the app is open. */
const seen = new Map<string, unknown>();
const SEEN_KEPT = 40;
const seenKey = (key: string) => `${connection()?.url}|${key}`;
function remember(key: string, data: unknown) {
  seen.delete(seenKey(key));
  seen.set(seenKey(key), data);
  if (seen.size > SEEN_KEPT) seen.delete(seen.keys().next().value!);
}

/**
 * Loads `fetcher()` when `key` changes and keeps the result as a `Load`. Every screen that
 * shows backend data goes through this, so loading, failure and retry behave the same everywhere.
 *
 * With `keep`, a page opened again shows what it last showed at once and refreshes behind it.
 * Only for pages that are read, with a key no other page uses. Never for a form: it would start
 * from old values and save them over newer ones.
 */
export function useLoad<T>(fetcher: () => Promise<T>, key: string = "", { keep = false }: { keep?: boolean } = {}) {
  const last = () => (keep ? ((seen.get(seenKey(key)) as T | undefined) ?? null) : null);
  const [state, dispatch] = useReducer(loadReducer<T>, null, (): Load<T> => loadReducer<T>({ status: "loading" }, { type: "reset", data: last() }));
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
      if (keep) remember(mine, data);
      if (mine === current.current) dispatch({ type: "loaded", data });
    } catch (e) {
      if (mine === current.current) dispatch({ type: "failed", error: (e as Error).message });
    }
  }, [keep]);

  useEffect(() => {
    // Also runs when a sleeping tab is shown again: the same thing is refreshed, not started over.
    if (current.current !== key) {
      current.current = key;
      dispatch({ type: "reset", data: last() });
    }
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  /** Runs a change that returns the new data. True if it was saved. */
  const run = useCallback(async (action: () => Promise<T>): Promise<boolean> => {
    const mine = current.current;
    try {
      const data = await action();
      if (keep) remember(mine, data);
      if (mine === current.current) dispatch({ type: "loaded", data });
      return true;
    } catch (e) {
      if (mine === current.current) dispatch({ type: "failed", error: (e as Error).message });
      return false;
    }
  }, [keep]);

  /** For pull to refresh. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  return { state, data: dataOf(state), error: errorOf(state), reload, run, refresh, refreshing };
}
