// Clocks on screen. Only the text showing the time redraws, once a second, as the second turns.
import { useEffect, useState } from "react";

/** "4:05", or "1:04:05" from an hour up. */
export const clock = (total: number) => {
  const s = Math.max(0, Math.round(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};

/** "45 min", or "12 h 34 min" from an hour up. */
export const duration = (minutes: number) => {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

/** Redraws whoever uses it each time a whole second has passed since `from`, while `on`. */
function useEverySecond(from: number | null, on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (from == null || !on) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const past = (((Date.now() - from) % 1000) + 1000) % 1000;
      // A few milliseconds after the turn, so the new second is always the one that is drawn.
      timer = setTimeout(() => {
        tick((n) => n + 1);
        wait();
      }, 1000 - past + 5);
    };
    wait();
    return () => clearTimeout(timer);
  }, [from, on]);
}

/** Whole seconds since a moment on the phone's clock. */
export function useSecondsSince(from: number | null, on = true): number {
  useEverySecond(from, on);
  return from == null ? 0 : Math.max(0, Math.floor((Date.now() - from) / 1000));
}

/** Whole seconds until a moment on the phone's clock. */
export function useSecondsUntil(until: number | null): number {
  useEverySecond(until, true);
  return until == null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000));
}
