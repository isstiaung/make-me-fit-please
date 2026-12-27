import { AppState } from "react-native";
import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { api, type Day } from "./api";
import { toKey } from "./dates";
import { applySupplementSettings, setupSupplementReminders, syncReminders, whenSupplementsChange } from "./supplementReminders";
import type { Focus } from "./links";
import { watchLink, type WatchLink } from "./watchLink";
import { activityState, connectActivities, connectHealth, healthState, syncActivities, syncHealth, type HealthState } from "./health";
import {
  applyReminderSettings,
  setupNotifications,
  useSavedReminderSettings,
  type ReminderState,
} from "./notifications";
import { syncReducer, type Sync } from "./sync";
import { flush, onWorkoutDay } from "./workoutSync";
import { refreshWidget } from "./widget/task-handler";

type Value = {
  date: string;
  setDate: (date: string) => void;
  isToday: boolean;
  /** The loaded day, or null while it loads. */
  day: Day | null;
  setDay: (day: Day) => void;
  /** Why the day could not be loaded. */
  error: string | null;
  /** Why the last change was not saved. Stays until dismissed, even though the day is reloaded. */
  saveError: string | null;
  /** Reports a failed action from a card. */
  setError: (message: string | null) => void;
  dismissSaveError: () => void;
  reload: () => Promise<void>;
  /**
   * Runs a change against the backend. With `guess`, the screen shows the expected result at
   * once and the backend's answer replaces it when it arrives; on failure the day is reloaded.
   */
  run: (action: () => Promise<Day>, guess?: (day: Day) => Day) => Promise<void>;
  /** Whether what is on screen has been saved. */
  sync: Sync;
  /** Whether reminders can fire at all. */
  reminders: ReminderState;
  /** The card a screen should scroll to, and a count so asking for the same card twice still scrolls. */
  focus: { target: Focus; n: number } | null;
  focusOn: (target: Focus) => void;
  /** Called by the screen that scrolled to it, so the same request is not acted on again later. */
  focusDone: (n: number) => void;
  health: HealthState;
  connectHealth: () => Promise<void>;
  /** Where the link to the watch stands as a whole: basics, then workouts. */
  watch: WatchLink;
  connectWatchWorkouts: () => Promise<void>;
  /** Re-reads reminder settings and reschedules; called after Settings changes them. */
  refreshReminders: () => Promise<void>;
};

const Ctx = createContext<Value | null>(null);

export function useDay(): Value {
  const value = useContext(Ctx);
  if (!value) throw new Error("useDay must be used inside DayProvider");
  return value;
}

/** Holds the selected day for every tab, and keeps reminders, the widget and watch data in step with it. */
export function DayProvider({ children }: { children: ReactNode }) {
  const [date, setDate] = useState(() => toKey(new Date()));
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ target: Focus; n: number } | null>(null);
  const focusCount = useRef(0);
  const focusOn = useCallback((target: Focus) => setFocus({ target, n: ++focusCount.current }), []);
  const focusDone = useCallback((n: number) => setFocus((now) => (now?.n === n ? null : now)), []);
  // A request nobody could act on (the card is not on screen today) is dropped, not kept waiting.
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => focusDone(focus.n), 20_000);
    return () => clearTimeout(timer);
  }, [focus, focusDone]);
  const [health, setHealth] = useState<HealthState>("unsupported");
  const [watchWorkouts, setWatchWorkouts] = useState<HealthState>("unsupported");
  const [remindersReady, setRemindersReady] = useState(0);
  const [reminders, setReminders] = useState<ReminderState>("unsupported");
  const [syncState, dispatchSync] = useReducer(syncReducer, { sync: "saved", pending: 0 });
  const isToday = date === toKey(new Date());

  // The last day the backend actually sent. A guess is shown on top of it and, if the change
  // fails, the screen returns to this at once, with or without a connection.
  const confirmed = useRef<Day | null>(null);
  // The day being viewed, readable from replies that arrive later. A reply about another day
  // (a slow load, or a food log finished after the person moved on) is never put on screen.
  const viewing = useRef(date);
  viewing.current = date;
  const show = useCallback((fromBackend: Day) => {
    if (fromBackend.date !== viewing.current) return;
    confirmed.current = fromBackend;
    setDay(fromBackend);
    // Whatever brought it, the day has now loaded, so an earlier "no connection" is out of date.
    setError(null);
  }, []);

  // Workout changes left from last time are sent on launch, and each reply updates the day.
  useEffect(() => {
    const stop = onWorkoutDay(show);
    flush();
    return stop;
  }, [show]);

  const load = useCallback(async (d: string, quiet = false) => {
    try {
      show(await api.day(d));
    } catch (e) {
      // A quiet reload is the recovery after a failed save, which has already said what went wrong.
      if (!quiet) setError((e as Error).message);
    }
  }, [show]);

  useEffect(() => {
    confirmed.current = null;
    setDay(null);
    load(date);
  }, [date, load]);

  const refreshReminders = useCallback(async () => {
    let known = false;
    try {
      const settings = await api.settings();
      await applyReminderSettings(settings.reminders);
      await applySupplementSettings(settings.supplements);
      known = true;
    } catch {
      // Offline or failing: fall back to the settings last saved on this phone.
      known = await useSavedReminderSettings();
    }
    // With no settings at all, nothing is rescheduled: what is already scheduled stays, and
    // reminders the person switched off are not brought back at their default times.
    if (known) setRemindersReady((n) => n + 1);
  }, []);

  useEffect(() => {
    setupNotifications().then(async (state) => {
      setReminders(state);
      await setupSupplementReminders().catch(() => {});
      refreshReminders();
    });
  }, [refreshReminders]);

  // "Taken" pressed on a reminder while the app is open: show it.
  useEffect(() => {
    whenSupplementsChange(() => load(viewing.current, true));
    return () => whenSupplementsChange(null);
  }, [load]);

  const pullHealth = useCallback(async (current: Day) => {
    const state = await healthState();
    setHealth(state);
    if (state !== "connected") return;
    const updated = await syncHealth(current).catch(() => null);
    if (updated) show(updated);
    // Workouts from the watch are a separate permission. A new one may tick an item in the
    // plan on the backend, so the day is read again to show it.
    const watch = await activityState();
    setWatchWorkouts(watch);
    if (watch !== "connected") return;
    const changed = await syncActivities().catch(() => false);
    if (changed && viewing.current === current.date) {
      const fresh = await api.day(current.date).catch(() => null);
      if (fresh && viewing.current === fresh.date) show(fresh);
    }
  }, [show]);

  // Pull sleep and steps from the watch once per loaded day; a sync that changes the day
  // must not start another.
  const loadedDate = day?.date;
  useEffect(() => {
    if (day && isToday) pullHealth(day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedDate, isToday]);

  // Coming back to the app: if the calendar day has changed while it sat in memory, follow it
  // (so a morning weigh-in can never land on yesterday); otherwise refresh the day and the
  // watch data, which may both have moved on.
  const today = useRef(toKey(new Date()));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const now = toKey(new Date());
      if (now !== today.current) {
        const wasOnToday = viewing.current === today.current;
        today.current = now;
        if (wasOnToday) setDate(now);
        return;
      }
      // Whatever a workout still has waiting goes first, so the day read back includes it.
      flush().then(() => load(viewing.current, true)).then(() => {
        if (viewing.current === now && confirmed.current) pullHealth(confirmed.current);
      });
    });
    return () => subscription.remove();
  }, [load, pullHealth]);

  // Keep the reminders and the home-screen widget in step with today, whichever day is on screen.
  useEffect(() => {
    if (!day || remindersReady === 0 || day.date !== toKey(new Date())) return;
    syncReminders(day).catch(() => {});
    refreshWidget(day);
  }, [day, remindersReady]);
  useEffect(() => {
    const now = toKey(new Date());
    if (remindersReady === 0 || !loadedDate || loadedDate === now) return;
    // Looking at another day: reminders are still scheduled from today's data.
    api
      .day(now)
      .then((todayData) => syncReminders(todayData))
      .catch(() => {});
  }, [loadedDate, remindersReady]);

  // Counts changes in flight. An answer is only shown if no newer change has started since,
  // so a slow reply to an earlier tap can never undo a later one on screen.
  const latest = useRef(0);
  const run = useCallback(
    async (action: () => Promise<Day>, guess?: (day: Day) => Day) => {
      const mine = ++latest.current;
      if (guess) setDay((current) => (current ? guess(current) : current));
      dispatchSync("started");
      try {
        const result = await action();
        if (mine === latest.current) show(result);
        // The person may have moved to another day since; that day's confirmed copy is not this one.
        else if (result.date === viewing.current) confirmed.current = result;
        dispatchSync("succeeded");
      } catch (e) {
        // The reason stays on screen while the day returns to what is actually stored: first
        // from the last confirmed copy, then from the backend if it can be reached.
        setSaveError((e as Error).message);
        dispatchSync("failed");
        if (mine === latest.current) {
          if (guess && confirmed.current) setDay(confirmed.current);
          load(date, true);
        }
      }
    },
    [date, load, show],
  );

  return (
    <Ctx.Provider
      value={{
        date,
        // A day ahead can show in the week strip (a day off marked ahead) but has nothing to open.
        setDate: (next: string) => {
          if (next <= toKey(new Date())) setDate(next);
        },
        isToday,
        day,
        setDay: show,
        error,
        saveError,
        setError: (message) => {
          setSaveError(message);
          if (message) dispatchSync("reported");
        },
        dismissSaveError: () => {
          setSaveError(null);
          dispatchSync("acknowledged");
        },
        // Pull to refresh also re-reads the watch.
        reload: async () => {
          await load(date);
          if (date === toKey(new Date()) && confirmed.current) pullHealth(confirmed.current);
        },
        run,
        sync: syncState.sync,
        reminders,
        focus,
        focusOn,
        focusDone,
        health,
        connectHealth: async () => {
          if (day && (await connectHealth())) await pullHealth(day);
          else setHealth(await healthState());
        },
        watch: watchLink(health, watchWorkouts),
        connectWatchWorkouts: async () => {
          const ok = await connectActivities();
          setWatchWorkouts(ok ? "connected" : await activityState());
          if (ok && confirmed.current) await pullHealth(confirmed.current);
        },
        refreshReminders,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
