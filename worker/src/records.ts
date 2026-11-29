// Personal records: a set that beats the best the person has ever done for that exercise, across the
// imported history and what is logged here. Pure, so it is tested without a database.
import { bestSet, keyOf, type HistoryWorkout } from "./history";

type SetLike = { weight_kg: number | null; reps: number | null; seconds: number | null };
/** The longest effort that still counts as a hold. */
export const HOLD_SECONDS = 10 * 60;

export type RecordEvent = {
  exercise: string;
  date: string;
  workout_id: string;
  set: SetLike;
  /** The best before this one. */
  previous: SetLike;
};

/**
 * Whether `a` beats `b`. A loaded set wins on weight, then on reps at that weight. An unloaded
 * one wins on reps, and a hold of up to ten minutes on time. Sets of different kinds are never compared.
 */
/** What a set is measured by. load: weight and reps. reps: bodyweight. time: a hold. none: nothing recorded. */
export type SetKind = "load" | "reps" | "time" | "none";
export const setKind = (s: SetLike): SetKind => (s.weight_kg ? "load" : s.reps ? "reps" : s.seconds ? "time" : "none");

export function beats(a: SetLike, b: SetLike): boolean {
  const kind = setKind(a);
  if (kind !== setKind(b) || kind === "none") return false;
  if (kind === "load") return a.weight_kg! > b.weight_kg! || (a.weight_kg === b.weight_kg && (a.reps ?? 0) > (b.reps ?? 0));
  if (kind === "reps") return a.reps! > b.reps!;
  // A hold, like a plank or a hang. Anything longer is the length of a session (yoga, a run, a game), not a record.
  return a.seconds! <= HOLD_SECONDS && a.seconds! > b.seconds!;
}

/**
 * Every record in order, oldest first. The first time an exercise is done sets the mark and is
 * not itself a record; neither is a session that only matches it.
 */
export function recordEvents(workouts: HistoryWorkout[]): RecordEvent[] {
  const best = new Map<string, SetLike>();
  const events: RecordEvent[] = [];
  for (const w of workouts) {
    // A run or a game from the watch has no sets to beat.
    if (w.source === "watch") continue;
    // Sets of the same exercise entered twice in one workout are judged together.
    const byExercise = new Map<string, { name: string; sets: SetLike[] }>();
    for (const e of w.exercises) {
      const entry = byExercise.get(keyOf(e.name)) ?? { name: e.name, sets: [] };
      entry.sets.push(...e.sets.map((s) => ({ weight_kg: s.weight_kg, reps: s.reps, seconds: s.seconds })));
      byExercise.set(keyOf(e.name), entry);
    }
    for (const [key, { name, sets }] of byExercise) {
      const top = bestSet(sets);
      if (!top) continue;
      const before = best.get(key);
      if (!before) best.set(key, top);
      else if (beats(top, before)) {
        events.push({ exercise: name, date: w.date, workout_id: w.id, set: top, previous: before });
        best.set(key, top);
      }
    }
  }
  return events;
}
