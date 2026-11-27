import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Day } from "./api";
import { toKey } from "./dates";
import { connectHealth, healthState, syncHealth, type HealthState } from "./health";
import { applyReminderSettings, setupNotifications, syncNotifications } from "./notifications";
import { refreshWidget } from "./widget/task-handler";

type Value = {
  date: string;
  setDate: (date: string) => void;
  isToday: boolean;
  /** The loaded day, or null while it loads. */
  day: Day | null;
  setDay: (day: Day) => void;
  error: string | null;
  setError: (message: string | null) => void;
  reload: () => Promise<void>;
  /**
   * Runs a change against the backend. With `guess`, the screen shows the expected result at
   * once and the backend's answer replaces it when it arrives; on failure the day is reloaded.
   */
  run: (action: () => Promise<Day>, guess?: (day: Day) => Day) => Promise<void>;
  health: HealthState;
  connectHealth: () => Promise<void>;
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
  const [health, setHealth] = useState<HealthState>("unsupported");
  const [remindersReady, setRemindersReady] = useState(0);
  const isToday = date === toKey(new Date());

  const load = useCallback(async (d: string) => {
    try {
      setDay(await api.day(d));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    setDay(null);
    load(date);
  }, [date, load]);

  const refreshReminders = useCallback(async () => {
    try {
      await applyReminderSettings((await api.settings()).reminders);
    } catch {
      // Offline or failing: the reminders already scheduled stay as they are.
    }
    setRemindersReady((n) => n + 1);
  }, []);

  useEffect(() => {
    setupNotifications().then(refreshReminders);
  }, [refreshReminders]);

  const pullHealth = useCallback(async (current: Day) => {
    const state = await healthState();
    setHealth(state);
    if (state !== "connected") return;
    const updated = await syncHealth(current).catch(() => null);
    if (updated) setDay(updated);
  }, []);

  // Pull sleep and steps from the watch once per loaded day; a sync that changes the day
  // must not start another.
  const loadedDate = day?.date;
  useEffect(() => {
    if (day && isToday) pullHealth(day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedDate, isToday]);

  // Keep the reminders and the home-screen widget in step with what is on screen.
  useEffect(() => {
    if (!day || remindersReady === 0) return;
    syncNotifications(day).catch(() => {});
    refreshWidget(day);
  }, [day, remindersReady]);

  // Counts changes in flight. An answer is only shown if no newer change has started since,
  // so a slow reply to an earlier tap can never undo a later one on screen.
  const latest = useRef(0);
  const run = useCallback(
    async (action: () => Promise<Day>, guess?: (day: Day) => Day) => {
      const mine = ++latest.current;
      if (guess) setDay((current) => (current ? guess(current) : current));
      try {
        const result = await action();
        if (mine === latest.current) setDay(result);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
        if (guess && mine === latest.current) load(date);
      }
    },
    [date, load],
  );

  return (
    <Ctx.Provider
      value={{
        date,
        setDate,
        isToday,
        day,
        setDay,
        error,
        setError,
        reload: () => load(date),
        run,
        health,
        connectHealth: async () => {
          if (day && (await connectHealth())) await pullHealth(day);
          else setHealth(await healthState());
        },
        refreshReminders,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
