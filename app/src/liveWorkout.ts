// The workout being done: what the backend last said about it, with changes shown at once and
// sent one at a time in the order they were made (workoutSync.ts).
// Also the two small stores that outlive the workout screen: which workout is running (for the
// bar shown on the tabs) and the timer of the set in progress.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { LibraryExercise, LiveWorkout, WorkoutOp } from "./api";
import { entriesFor, overlay, workoutKey } from "./outbox";
import { makeStore } from "./store";
import { discardWorkout, loadWorkout, outbox, queueChange } from "./workoutSync";

/** The workout running now, for the bar over the tabs. `startedAt` is on the phone's clock. */
export type Running = { date: string; wid: string; title: string; startedAt: number };
export const running = makeStore<Running | null>(null);

/** Keeps the bar in step with a workout as the backend last described it. */
export function noteRunning(w: LiveWorkout | null, at = Date.now()) {
  const current = running.get();
  if (w && w.status === "active") {
    running.set({ date: w.date, wid: w.id, title: w.title, startedAt: at - w.elapsed_seconds * 1000 });
  } else if (w && current && current.date === w.date && current.wid === w.id) {
    running.set(null);
  }
}

/** The set being timed: which one, and when it began. Kept here so minimising the workout keeps it running. */
export type SetClock = { key: string; startedAt: number };
export const setClock = makeStore<SetClock | null>(null);
export const setKey = (w: { date: string; id: string }, exercise: number, set: number) => `${w.date}|${w.id}|${exercise}|${set}`;

export function useLiveWorkout(date: string, wid: string) {
  const state = outbox.use();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seen = state.seen[workoutKey({ date, wid })];
  const waiting = useMemo(() => entriesFor(state.entries, date, wid), [state.entries, date, wid]);
  // What the backend last said, with the changes still on their way shown on top.
  const workout = useMemo(() => (seen?.workout ? overlay(seen.workout, seen.at, waiting, Date.now()) : null), [seen, waiting]);
  useEffect(() => noteRunning(workout), [workout]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      await loadWorkout(date, wid);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [date, wid]);
  useEffect(() => {
    reload();
  }, [reload]);

  /** One change: shown now, kept on the phone, and sent in turn. */
  const change = useCallback((op: WorkoutOp, picked?: LibraryExercise) => queueChange(date, wid, { kind: "op", op, picked }), [date, wid]);
  const act = useCallback((action: "start" | "finish") => queueChange(date, wid, { kind: action }), [date, wid]);
  /** False, with the reason in `error`, when it could not be deleted. */
  const discard = useCallback(async () => {
    try {
      await discardWorkout(date, wid);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }, [date, wid]);

  return { workout, error, loading, reload, change, act, discard, clearError: () => setError(null), waiting: waiting.length };
}

/** Seconds since a moment on the phone's clock, ticking every quarter second while `on`. */
export function useSince(startedAt: number | null, on = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (startedAt == null || !on) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [startedAt, on]);
  return startedAt == null ? 0 : Math.max(0, (now - startedAt) / 1000);
}
