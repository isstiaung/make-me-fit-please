// Personal records: a set that beats the best the person has ever done for that exercise, across the
// imported history and what is logged here. Pure, so it is tested without a database.
import { bestSet, identityOf, working, type HistoryWorkout } from "./history";
import type { Customs } from "./library";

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

const KINDS: SetKind[] = ["load", "reps", "time"];
/** Moves timed for their own sake, not for a best: a warm-up or cool-down of five minutes is not a record. */
const NOT_RECORDS = /warm[- ]?up|cool[- ]?down|stretch|mobility/i;
/** A timed set counts toward records only as a hold; longer is a session length. */
const counts = (s: SetLike, kind: SetKind) => setKind(s) === kind && (kind !== "time" || s.seconds! <= HOLD_SECONDS);

/**
 * Every record in order, oldest first. An exercise keeps a separate best for each kind of set
 * (loaded, bodyweight reps, a hold), so pull-ups first logged at bodyweight can still set
 * records once weight is added. The first set of a kind sets its mark and is not itself a
 * record; neither is a session that only matches the mark.
 */
export function recordEvents(workouts: HistoryWorkout[], customs?: Customs): RecordEvent[] {
  const best = new Map<string, SetLike>();
  const events: RecordEvent[] = [];
  for (const w of workouts) {
    // A run or a game from the watch has no sets to beat.
    if (w.source === "watch") continue;
    // Sets of the same exercise entered twice in one workout are judged together, and the same
    // exercise under another name (Hevy's "Push Up", "Push-ups" here) is one exercise. Warm-up
    // sets never count.
    const byExercise = new Map<string, { name: string; sets: SetLike[] }>();
    for (const e of w.exercises) {
      if (NOT_RECORDS.test(e.name)) continue;
      const key = identityOf(e, customs);
      const entry = byExercise.get(key) ?? { name: e.name, sets: [] };
      entry.sets.push(...working(e.sets).map((s) => ({ weight_kg: s.weight_kg, reps: s.reps, seconds: s.seconds })));
      byExercise.set(key, entry);
    }
    for (const [key, { name, sets }] of byExercise) {
      for (const kind of KINDS) {
        const top = bestSet(sets.filter((s) => counts(s, kind)));
        if (!top) continue;
        const mark = `${key}|${kind}`;
        const before = best.get(mark);
        if (!before) best.set(mark, top);
        else if (beats(top, before)) {
          events.push({ exercise: name, date: w.date, workout_id: w.id, set: top, previous: before });
          best.set(mark, top);
        }
      }
    }
  }
  return events;
}
