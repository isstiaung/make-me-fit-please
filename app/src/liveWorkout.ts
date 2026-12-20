// The workout being done: loaded from the backend, changed at once on screen, and saved one
// change at a time in the order they were made, so quick taps never overtake each other.
// Also the two small stores that outlive the workout screen: which workout is running (for the
// bar shown on the tabs) and the timer of the set in progress.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type LibraryExercise, type LiveWorkout, type WorkoutOp, type WorkoutReply } from "./api";
import { useDay } from "./DayContext";
import { guessOp } from "./workoutGuess";

function makeStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      listeners.forEach((l) => l());
    },
    use: () =>
      useSyncExternalStore(
        (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      ),
  };
}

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
  const { date: dayDate, setDay } = useDay();
  const [workout, setWorkout] = useState<LiveWorkout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  // Set when a change fails: changes queued behind it were worked out from a screen the backend
  // never had, so they are dropped until the workout has been loaded again.
  const broken = useRef(false);
  const latest = useRef<LiveWorkout | null>(null);
  const show = useCallback((w: LiveWorkout | null) => {
    latest.current = w;
    setWorkout(w);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const w = await api.liveWorkout(date, wid);
      show(w);
      noteRunning(w);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [date, wid, show]);
  useEffect(() => {
    reload();
  }, [reload]);

  /** A reply from the backend: the day for the rest of the app, and the workout unless more changes are on their way. */
  const take = useCallback(
    (reply: WorkoutReply) => {
      if (reply.day.date === dayDate) setDay(reply.day);
      if (pending.current === 0) {
        show(reply.workout);
        noteRunning(reply.workout ?? (latest.current ? { ...latest.current, status: "finished" } : null));
      }
    },
    [dayDate, setDay, show],
  );

  const enqueue = useCallback(
    (call: () => Promise<WorkoutReply>) => {
      pending.current++;
      const step = queue.current.then(async () => {
        if (broken.current) {
          pending.current--;
          if (pending.current === 0) await reload().finally(() => (broken.current = false));
          return null;
        }
        try {
          const reply = await call();
          pending.current--;
          take(reply);
          setError(null);
          return reply;
        } catch (e) {
          pending.current--;
          setError((e as Error).message);
          // What is on screen may now be wrong; the backend's version is put back, and anything
          // queued behind this is dropped rather than applied to the wrong exercise.
          broken.current = true;
          if (pending.current === 0) await reload().finally(() => (broken.current = false));
          return null;
        }
      });
      queue.current = step;
      return step;
    },
    [take, reload],
  );

  /** One change: shown now, saved in turn. */
  const change = useCallback(
    (op: WorkoutOp, picked?: LibraryExercise) => {
      if (latest.current) show(guessOp(latest.current, op, picked));
      return enqueue(() => api.workoutOp(date, wid, op));
    },
    [date, wid, enqueue, show],
  );

  const act = useCallback(
    (action: "start" | "finish") => {
      if (latest.current) {
        const now = new Date().toISOString();
        show({ ...latest.current, status: action === "start" ? "active" : "finished", ...(action === "start" && !latest.current.started_at ? { started_at: now } : {}) });
      }
      return enqueue(() => api.workoutAction(date, wid, action));
    },
    [date, wid, enqueue, show],
  );

  const discard = useCallback(() => enqueue(() => api.discardWorkout(date, wid)), [date, wid, enqueue]);

  return { workout, error, loading, reload, change, act, discard, clearError: () => setError(null) };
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
