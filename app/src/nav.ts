// Where the user is in the app, as one value.

export type Tab = "home" | "train" | "eat" | "progress" | "you";

/** Settings opens over a tab and returns to it. */
export type Screen = { name: "tabs"; tab: Tab } | { name: "settings"; from: Tab };

export const START: Screen = { name: "tabs", tab: "home" };

export const openTab = (tab: Tab): Screen => ({ name: "tabs", tab });
export const openSettings = (screen: Screen): Screen =>
  screen.name === "tabs" ? { name: "settings", from: screen.tab } : screen;
export const closeSettings = (screen: Screen): Screen =>
  screen.name === "settings" ? { name: "tabs", tab: screen.from } : screen;

/**
 * Android's back button: Settings closes, any other tab returns to Home, and Home hands the
 * press back to Android (null), which leaves the app.
 */
export function back(screen: Screen): Screen | null {
  if (screen.name === "settings") return closeSettings(screen);
  if (screen.tab !== "home") return START;
  return null;
}
