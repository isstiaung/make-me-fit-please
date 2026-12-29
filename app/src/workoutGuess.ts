// What a workout will look like after a change, shown at once while the change is saved. The
// backend's applyOp (worker/src/workouts.ts) decides; its answer replaces this guess.
import type { ExerciseKind, LibraryExercise, LiveWorkout, LoggedSet, WorkoutExercise, WorkoutOp } from "./api";
import { say } from "./text";

export function defaultsFor(kind: ExerciseKind) {
  if (kind === "cardio") return { sets: 1, target: say.workoutGuess.n20Min, rest_seconds: 0 };
  if (kind === "duration") return { sets: 3, target: say.workoutGuess.n30Sec, rest_seconds: 45 };
  return { sets: 3, target: say.workoutGuess.n812Reps, rest_seconds: 90 };
}

/** A library exercise as a new exercise in a workout. */
export function fromLibrary(e: LibraryExercise): WorkoutExercise {
  return {
    name: e.name,
    id: e.id,
    kind: e.kind,
    note: "",
    ...defaultsFor(e.kind),
    info: { id: e.id, primary: e.primary, secondary: e.secondary, equipment: e.equipment, picture: e.picture, images: e.images, shown: e.shown },
  };
}

const remap = (sets: LoggedSet[], to: (i: number) => number | null) =>
  sets.flatMap((s) => {
    const i = to(s.exercise_idx);
    return i == null ? [] : [{ ...s, exercise_idx: i }];
  });
const moveArr = <T,>(list: T[], to: (i: number) => number | null): T[] => {
  const out: T[] = [];
  list.forEach((x, i) => {
    const j = to(i);
    if (j != null) out[j] = x;
  });
  return out;
};

/** `picked` is the library exercise behind an add or a swap. */
export function guessOp(w: LiveWorkout, op: WorkoutOp, picked?: LibraryExercise): LiveWorkout {
  const ex = w.exercises;
  const withEx = (i: number, change: (e: WorkoutExercise) => WorkoutExercise) => ex.map((e, j) => (j === i ? change(e) : e));
  switch (op.op) {
    case "set": {
      const e = ex[op.exercise];
      const others = w.sets.filter((s) => !(s.exercise_idx === op.exercise && s.set_idx === op.set));
      // The full-day count moves only when a working set is ticked or unticked, not when a ticked one is edited.
      const was = w.sets.find((s) => s.exercise_idx === op.exercise && s.set_idx === op.set);
      const wasCounted = !!was && was.set_type !== "warmup";
      const bump = (by: number) => (w.is_plan && w.progress && by ? { ...w.progress, done: Math.max(0, w.progress.done + by) } : w.progress);
      if (!op.done || !e) return { ...w, sets: others, progress: bump(wasCounted ? -1 : 0) };
      const row: LoggedSet = {
        exercise_idx: op.exercise,
        set_idx: op.set,
        exercise_name: e.name,
        exercise_id: e.id,
        set_type: e.types?.[op.set] ?? "normal",
        reps: op.reps ?? null,
        weight_kg: op.weight_kg ?? null,
        seconds: op.seconds ?? null,
        distance_m: op.distance_m ?? null,
        took_seconds: op.took_seconds ?? null,
      };
      const counts = row.set_type !== "warmup";
      return { ...w, sets: [...others, row], progress: bump((counts ? 1 : 0) - (wasCounted ? 1 : 0)) };
    }
    case "add_set":
      return { ...w, exercises: withEx(op.exercise, (e) => ({ ...e, sets: e.sets + 1, ...(e.types ? { types: [...e.types, "normal" as const] } : {}) })) };
    case "remove_set":
      return {
        ...w,
        exercises: withEx(op.exercise, (e) => ({ ...e, sets: Math.max(1, e.sets - 1), ...(e.types ? { types: e.types.filter((_, i) => i !== op.set) } : {}) })),
        sets: w.sets
          .filter((s) => !(s.exercise_idx === op.exercise && s.set_idx === op.set))
          .map((s) => (s.exercise_idx === op.exercise && s.set_idx > op.set ? { ...s, set_idx: s.set_idx - 1 } : s)),
      };
    case "set_type":
      return {
        ...w,
        exercises: withEx(op.exercise, (e) => ({ ...e, types: Array.from({ length: e.sets }, (_, i) => (i === op.set ? op.type : (e.types?.[i] ?? "normal"))) })),
        sets: w.sets.map((s) => (s.exercise_idx === op.exercise && s.set_idx === op.set ? { ...s, set_type: op.type } : s)),
      };
    case "add_exercise": {
      if (!picked) return w;
      const at = op.at ?? ex.length;
      const shift = (i: number) => (i >= at ? i + 1 : i);
      return {
        ...w,
        exercises: [...ex.slice(0, at), fromLibrary(picked), ...ex.slice(at)],
        sets: remap(w.sets, shift),
        previous: [...w.previous.slice(0, at), null, ...w.previous.slice(at)],
        aims: [...w.aims.slice(0, at), null, ...w.aims.slice(at)],
      };
    }
    case "remove_exercise": {
      const to = (i: number) => (i === op.exercise ? null : i > op.exercise ? i - 1 : i);
      return { ...w, exercises: moveArr(ex, to), sets: remap(w.sets, to), previous: moveArr(w.previous, to), aims: moveArr(w.aims, to) };
    }
    case "replace_exercise": {
      if (!picked) return w;
      const old = ex[op.exercise];
      const fresh = fromLibrary(picked);
      const sameWay = /rep/i.test(old.target) === (fresh.kind === "weight_reps" || fresh.kind === "reps");
      return {
        ...w,
        exercises: withEx(op.exercise, () => ({ ...fresh, sets: old.sets, target: sameWay ? old.target : fresh.target, rest_seconds: sameWay ? old.rest_seconds : fresh.rest_seconds, types: old.types })),
        sets: w.sets.filter((s) => s.exercise_idx !== op.exercise),
        previous: w.previous.map((p, i) => (i === op.exercise ? null : p)),
        aims: w.aims.map((a, i) => (i === op.exercise ? null : a)),
      };
    }
    case "move_exercise": {
      const order = ex.map((_, i) => i);
      order.splice(op.exercise, 1);
      order.splice(op.to, 0, op.exercise);
      const newIndex = new Map(order.map((old, i) => [old, i]));
      const to = (i: number) => newIndex.get(i) ?? null;
      return { ...w, exercises: moveArr(ex, to), sets: remap(w.sets, to), previous: moveArr(w.previous, to), aims: moveArr(w.aims, to) };
    }
    case "rest":
      return { ...w, exercises: withEx(op.exercise, (e) => ({ ...e, rest_seconds: op.seconds })) };
    case "note":
      return { ...w, exercises: withEx(op.exercise, (e) => ({ ...e, note: op.note })) };
  }
}
