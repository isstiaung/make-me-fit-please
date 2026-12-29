// Where the user is in the app, as one value.

export type Tab = "home" | "train" | "eat" | "progress" | "you";

/**
 * tabs       one of the five tabs
 * settings   opens over a tab and returns to it. With no `section` it is the list of
 *            sections; with one it is that section's page, which returns to the list,
 *            or straight to the tab when it was opened from there (`direct`, as Away is from Home)
 * workouts   every past workout; opens over a tab
 * exercises  every exercise on record; opens over a tab
 * workout    one workout, set by set; returns to whatever opened it
 * exercise   one exercise: pictures, muscles, how to, and its history; returns to whatever opened it
 * player     the workout being done, full screen; closing it minimises it to a bar over the tabs
 * routine    one routine to edit, or a new one (key null); returns to whatever opened it
 * analytics  sets per muscle and weekly training; opens over a tab
 */
export type Screen =
  | { name: "tabs"; tab: Tab }
  | { name: "settings"; from: Tab; section?: SettingsSection; direct?: boolean }
  | { name: "workouts"; from: Tab }
  | { name: "exercises"; from: Tab }
  | { name: "workout"; id: string; back: Screen }
  | { name: "exercise"; exercise: string; id?: string | null; back: Screen }
  | { name: "player"; date: string; wid: string; back: Screen }
  | { name: "routine"; key: string | null; back: Screen }
  | { name: "analytics"; from: Tab };

export type SettingsSection = "away" | "targets" | "goal" | "program" | "training" | "checklist" | "habits" | "supplements" | "reminders" | "coach" | "rules" | "backup" | "person" | "server";

export const START: Screen = { name: "tabs", tab: "home" };

/** What a page is showing, as text: opening another workout or exercise is another page, and starts at the top. */
export function pageKey(screen: Screen): string {
  switch (screen.name) {
    case "workout":
      return `workout:${screen.id}`;
    case "exercise":
      return `exercise:${screen.id ?? ""}:${screen.exercise}`;
    case "player":
      return `player:${screen.date}:${screen.wid}`;
    case "routine":
      return `routine:${screen.key ?? ""}`;
    default:
      return screen.name;
  }
}

/** The tab underneath whatever is open. */
export function tabOf(screen: Screen): Tab {
  if (screen.name === "tabs") return screen.tab;
  if (screen.name === "workout" || screen.name === "exercise" || screen.name === "player" || screen.name === "routine") return tabOf(screen.back);
  return screen.from;
}

export const openTab = (tab: Tab): Screen => ({ name: "tabs", tab });
export const openSettings = (screen: Screen): Screen =>
  screen.name === "tabs" ? { name: "settings", from: screen.tab } : screen;
export const closeSettings = (screen: Screen): Screen =>
  screen.name === "settings" ? { name: "tabs", tab: screen.from } : screen;
export const openSettingsSection = (screen: Screen, section: SettingsSection): Screen =>
  screen.name === "settings" ? { name: "settings", from: screen.from, section } : screen;

/** Being away: days off and what the person has to train with, in one page. Opened from Home, it returns there. */
export const openAway = (screen: Screen): Screen => ({ name: "settings", from: tabOf(screen), section: "away", direct: true });

export const openWorkouts = (screen: Screen): Screen => ({ name: "workouts", from: tabOf(screen) });
export const openExercises = (screen: Screen): Screen => ({ name: "exercises", from: tabOf(screen) });
/** A workout and an exercise link to each other, so each remembers where it was opened from. */
export const openWorkout = (screen: Screen, id: string): Screen => ({ name: "workout", id, back: screen });
export const openExercise = (screen: Screen, exercise: string, id: string | null = null): Screen => ({ name: "exercise", exercise, id, back: screen });
/** The workout screen. Opening it again from itself (a second tap) changes nothing. */
export const openPlayer = (screen: Screen, date: string, wid: string): Screen =>
  screen.name === "player" ? screen : { name: "player", date, wid, back: screen };
export const openRoutine = (screen: Screen, key: string | null): Screen => ({ name: "routine", key, back: screen });
export const openAnalytics = (screen: Screen): Screen => ({ name: "analytics", from: tabOf(screen) });

/**
 * Android's back button, and every on-screen back arrow: a workout or exercise returns to what
 * opened it, a Settings section returns to the Settings list, anything else open over a tab closes, any other tab returns to Home, and Home
 * hands the press back to Android (null), which leaves the app.
 */
export function back(screen: Screen): Screen | null {
  if (screen.name === "workout" || screen.name === "exercise" || screen.name === "player" || screen.name === "routine") return screen.back;
  if (screen.name === "settings" && screen.section && !screen.direct) return { name: "settings", from: screen.from };
  if (screen.name !== "tabs") return { name: "tabs", tab: screen.from };
  if (screen.tab !== "home") return START;
  return null;
}
