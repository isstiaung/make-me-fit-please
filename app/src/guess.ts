// What the day will look like once a tap has been saved, shown immediately while the
// backend catches up. The backend's answer always replaces the guess.
import type { Day } from "./api";

export const guessWeight = (day: Day, kg: number): Day => ({ ...day, weight_kg: kg });

export function guessChecklist(day: Day, key: string): Day {
  const item = day.checklist.find((i) => i.key === key);
  if (!item) return day;
  const sign = item.done ? -1 : 1;
  return {
    ...day,
    checklist: day.checklist.map((i) => (i.key === key ? { ...i, done: !i.done } : i)),
    totals: { kcal: day.totals.kcal + sign * item.kcal, protein_g: day.totals.protein_g + sign * item.protein_g },
  };
}

export function guessHabit(day: Day, key: string): Day {
  // Ticking, or unticking, replaces a skip.
  return {
    ...day,
    habits: day.habits.map((h) => (h.key === key ? { ...h, done: !h.done, skipped: false } : h)),
    skipped: day.skipped.filter((t) => t !== `habit:${key}`),
  };
}

/** Something marked as not being done today, or that taken back. `thing` is a reminder's job or "habit:<key>". */
export function guessSkip(day: Day, thing: string, skipped: boolean): Day {
  const things = day.skipped.filter((t) => t !== thing);
  return {
    ...day,
    skipped: skipped ? [...things, thing] : things,
    habits: day.habits.map((h) => (`habit:${h.key}` === thing ? { ...h, skipped: skipped && !h.done } : h)),
  };
}

export function guessSet(
  day: Day,
  input: { exercise: number; set: number; done: boolean; reps?: number | null; weight_kg?: number | null },
): Day {
  const others = day.session_sets.filter((r) => !(r.exercise_idx === input.exercise && r.set_idx === input.set));
  const session_sets = input.done
    ? [...others, { exercise_idx: input.exercise, set_idx: input.set, reps: input.reps ?? null, weight_kg: input.weight_kg ?? null }]
    : others;
  return { ...day, session_sets, session_progress: { ...day.session_progress, done: session_sets.length } };
}
