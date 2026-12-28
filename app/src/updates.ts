// Whether a newer version has been released. The app asks GitHub at most once a day, sends
// nothing about anyone, downloads nothing, and only shows a line in Settings.
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import config from "../app.json";
import { isNewer } from "./version";

export const VERSION = config.expo.version;
export const RELEASES = "https://github.com/isstiaung/make-me-fit-please/releases/latest";
const API = "https://api.github.com/repos/isstiaung/make-me-fit-please/releases/latest";
const STORED = "update_check";
const DAY_MS = 86_400_000;

type Stored = { on: boolean; at: number; latest: string | null };
function read(): Stored {
  try {
    return { on: true, at: 0, latest: null, ...(JSON.parse(SecureStore.getItem(STORED) ?? "{}") as Partial<Stored>) };
  } catch {
    return { on: true, at: 0, latest: null };
  }
}

/** `available` is the newer version, or null. */
export function useUpdates(): { available: string | null; on: boolean; setOn: (on: boolean) => void } {
  const [state, setState] = useState(read);
  const save = (next: Stored) => {
    SecureStore.setItem(STORED, JSON.stringify(next));
    setState(next);
  };
  useEffect(() => {
    if (!state.on || Date.now() - state.at < DAY_MS) return;
    let gone = false;
    fetch(API, { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((r: { tag_name?: string } | null) => !gone && r?.tag_name && save({ on: true, at: Date.now(), latest: r.tag_name }))
      // No signal, or GitHub is busy: asked again next time.
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [state.on, state.at]);
  return { available: state.on && state.latest && isNewer(state.latest, VERSION) ? state.latest : null, on: state.on, setOn: (on) => save({ ...state, on, at: 0 }) };
}
