import { AppState } from "react-native";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Day } from "./api";
import { todayKey } from "./dates";
import { certainUpTo, dayReducer, knownDay, startDay, toRecheck } from "./day";
import { dataOf, errorOf } from "./load";
import { useMachine } from "./useMachine";
import { applySupplementSettings, setupSupplementReminders, syncReminders, whenSupplementsChange } from "./supplementReminders";
import type { Focus } from "./links";
import { watchLink, type WatchLink } from "./watchLink";
import { activityState, connectActivities, connectHealth, healthState, syncActivities, syncHealth, type HealthState } from "./health";
import {
  applyReminderSettings,
  reminderState, setupNotifications,
  useSavedReminderSettings,
  type ReminderState,
} from "./notifications";
import { flush, onWorkoutDay } from "./workoutSync";
import { refreshWidget } from "./widget/task-handler";
import { say } from "./text";

type Value = {
  date: string;
  setDate: (date: string) => void;
  isToday: boolean;
  /** The loaded day, or null while it loads. */
  day: Day | null;
  setDay: (day: Day) => void;
  /** Why the day could not be read. With `day` set, what is on screen is the last version read. */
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
  if (!value) throw new Error(say.dayContext.usedayMustBeUsedInside);
  return value;
}

/** Holds the selected day for every tab, and keeps reminders, the widget and watch data in step with it. */
export function DayProvider({ children }: { children: ReactNode }) {
  // What is on screen, what is stored and what is still being saved: see day.ts.
  const { state, send, now } = useMachine(dayReducer, () => startDay(todayKey()));
  const { date } = state;
  const day = dataOf(state.view);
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
  const isToday = date === todayKey();

  /** A day the backend sent, from wherever it came: a card's own request, the watch, a workout. */
  const show = useCallback((fromBackend: Day) => void send({ type: "loaded", day: fromBackend, upTo: certainUpTo(now()) }), [send, now]);

  // Workout changes left from last time are sent on launch, and each reply updates the day.
  useEffect(() => {
    const stop = onWorkoutDay(show);
    flush();
    return stop;
  }, [show]);

  /** Reads a day. `quiet`: nothing is said if it fails, because something else already has. */
  const load = useCallback(
    async (d: string, quiet = false) => {
      const upTo = certainUpTo(send({ type: "asked", date: d }));
      try {
        send({ type: "loaded", day: await api.day(d), upTo });
      } catch (e) {
        if (!quiet) send({ type: "loadFailed", date: d, error: (e as Error).message });
      }
    },
    [send],
  );

  useEffect(() => {
    load(date);
  }, [date, load]);

  // A tap that failed, or two that crossed on the way, leave some doubt about what is stored.
  useEffect(() => {
    for (const d of toRecheck(state)) {
      send({ type: "rechecking", date: d });
      load(d, true);
    }
  }, [state, send, load]);

  // Follows the calendar when today is no longer the day it was: midnight has passed, or the
  // server has just said which time zone the person lives in. True if it had moved on.
  const today = useRef(todayKey());
  const followToday = useCallback(() => {
    const calendarDay = todayKey();
    if (calendarDay === today.current) return false;
    const wasOnToday = now().date === today.current;
    today.current = calendarDay;
    if (wasOnToday) send({ type: "opened", date: calendarDay });
    return true;
  }, [now, send]);

  const refreshReminders = useCallback(async () => {
    let known = false;
    try {
      const settings = await api.settings();
      followToday();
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
  }, [followToday]);

  useEffect(() => {
    setupNotifications().then(async (state) => {
      setReminders(state);
      await setupSupplementReminders().catch(() => {});
      refreshReminders();
    });
  }, [refreshReminders]);

  // "Taken" pressed on a reminder while the app is open: show it.
  useEffect(() => {
    whenSupplementsChange(() => load(now().date, true));
    return () => whenSupplementsChange(null);
  }, [load, now]);

  // Asked at once, not after the day has loaded: whether to offer a connection is then known
  // before the first screen is drawn, and nothing on it changes places a moment later.
  useEffect(() => {
    healthState().then(setHealth).catch(() => {});
    activityState().then(setWatchWorkouts).catch(() => {});
  }, []);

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
    if (changed) await load(current.date, true);
  }, [show, load]);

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
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // They may be back from allowing notifications in Android's settings.
      reminderState().then(setReminders).catch(() => {});
      if (followToday()) return;
      const calendarDay = todayKey();
      // Whatever a workout still has waiting goes first, so the day read back includes it.
      flush().then(() => load(now().date, true)).then(() => {
        const stored = knownDay(now(), calendarDay);
        if (now().date === calendarDay && stored) pullHealth(stored);
      });
    });
    return () => subscription.remove();
  }, [load, pullHealth, now, followToday]);

  // Keep the reminders and the home-screen widget in step with today, whichever day is on screen.
  useEffect(() => {
    if (!day || remindersReady === 0 || day.date !== todayKey()) return;
    syncReminders(day).catch(() => {});
    refreshWidget(day);
  }, [day, remindersReady]);
  useEffect(() => {
    const calendarDay = todayKey();
    if (remindersReady === 0 || !loadedDate || loadedDate === calendarDay) return;
    // Looking at another day: reminders are still scheduled from today's data, read only if it is not known yet.
    const stored = knownDay(now(), calendarDay);
    (stored ? Promise.resolve(stored) : api.day(calendarDay)).then((todayData) => syncReminders(todayData)).catch(() => {});
  }, [loadedDate, remindersReady, now]);

  const run = useCallback(
    async (action: () => Promise<Day>, guess?: (day: Day) => Day) => {
      const seq = send({ type: "changed", date: now().date, guess }).latest;
      try {
        send({ type: "saved", seq, day: await action() });
      } catch (e) {
        send({ type: "notSaved", seq, error: (e as Error).message });
      }
    },
    [send, now],
  );

  // A day ahead can show in the week strip (a day off marked ahead) but has nothing to open.
  const setDate = useCallback((next: string) => void (next <= todayKey() && send({ type: "opened", date: next })), [send]);
  const setError = useCallback((message: string | null) => void send(message ? { type: "reported", error: message } : { type: "dismissed" }), [send]);
  const dismissSaveError = useCallback(() => void send({ type: "dismissed" }), [send]);
  // Pull to refresh also re-reads the watch.
  const reload = useCallback(async () => {
    const d = now().date;
    await load(d);
    const stored = knownDay(now(), d);
    if (d === todayKey() && stored) pullHealth(stored);
  }, [load, now, pullHealth]);
  const connectWatch = useCallback(async () => {
    const stored = knownDay(now(), now().date);
    if (stored && (await connectHealth())) await pullHealth(stored);
    else setHealth(await healthState());
  }, [now, pullHealth]);
  const connectWatchWorkouts = useCallback(async () => {
    const ok = await connectActivities();
    setWatchWorkouts(ok ? "connected" : await activityState());
    const stored = knownDay(now(), now().date);
    if (ok && stored) await pullHealth(stored);
  }, [now, pullHealth]);

  const error = errorOf(state.view);
  const saveError = state.problem;
  const value = useMemo<Value>(
    () => ({
      date,
      setDate,
      isToday,
      day,
      setDay: show,
      error,
      saveError,
      setError,
      dismissSaveError,
      reload,
      run,
      reminders,
      focus,
      focusOn,
      focusDone,
      health,
      connectHealth: connectWatch,
      watch: watchLink(health, watchWorkouts),
      connectWatchWorkouts,
      refreshReminders,
    }),
    [date, setDate, isToday, day, show, error, saveError, setError, dismissSaveError, reload, run, reminders, focus, focusOn, focusDone, health, connectWatch, watchWorkouts, connectWatchWorkouts, refreshReminders],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
