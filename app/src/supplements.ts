// Supplement reminders are answered by ticking the matching daily habit. Pure, so it is tested
// without a phone. The habit keys are the defaults in worker/src/config.ts.
import type { Day } from "./api";

export const SUPPLEMENT_HABIT = { after_training: "supp_training", first_meal: "supp_meal", night: "supp_night" } as const;

/**
 * Whether a supplement reminder has been answered. A habit the person has removed in Settings counts
 * as answered, so a reminder can never be left with no way to stop it.
 */
export function supplementTaken(day: Day, habitKey: string): boolean {
  const habit = day.habits.find((h) => h.key === habitKey);
  return !habit || habit.done;
}

/** What to take, from the habit's own description, so editing it in Settings changes the reminder. */
export function supplementText(day: Day | null, habitKey: string, fallback: string): string {
  const detail = day?.habits.find((h) => h.key === habitKey)?.detail.trim();
  return `${detail || fallback}. Tick it on Home when taken.`;
}
