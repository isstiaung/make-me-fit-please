// What the workout picture says, kept apart so it is tested without a phone.
import type { Workout } from "./api";

type PastSet = Workout["exercises"][number]["sets"][number];

const score = (s: PastSet) => (s.weight_kg ?? 0) * 1000 + (s.reps ?? 0) + (s.seconds ?? 0) / 1000 + (s.distance_m ?? 0) / 100;
/** The set worth showing for an exercise: the heaviest, else the most reps, else the longest. */
export function bestSet(sets: PastSet[]): PastSet | null {
  return sets.reduce<PastSet | null>((best, s) => (!best || score(s) > score(best) ? s : best), null);
}

const clock = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes} min`);
const lifted = (kg: number) => (kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${Math.round(kg).toLocaleString()} kg`);

/** The facts across the bottom of the picture, only those the workout has. */
export function shareFacts(w: Pick<Workout, "sets" | "volume_kg" | "minutes" | "exercises">, elapsedMinutes?: number | null) {
  const out: { value: string; label: string }[] = [];
  const minutes = elapsedMinutes ?? w.minutes ?? null;
  if (minutes && minutes > 0) out.push({ value: clock(Math.round(minutes)), label: "time" });
  out.push({ value: String(w.sets), label: w.sets === 1 ? "set" : "sets" });
  if (w.volume_kg > 0) out.push({ value: lifted(w.volume_kg), label: "lifted" });
  else out.push({ value: String(w.exercises.length), label: w.exercises.length === 1 ? "exercise" : "exercises" });
  return out;
}
